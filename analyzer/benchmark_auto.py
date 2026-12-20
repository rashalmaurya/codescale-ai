"""Friendly benchmarking: find timeable functions, build test data, summarise.

Any function can be timed. For each required input we guess what kind of data
it expects (from type hints, names and how the code uses it), build repeatable
test data that grows with the size, and retry with other kinds of data when the
first guess is rejected. The timing itself is done by analyzer.benchmark in a
separate process. All numbers are measured on the local machine and vary
between runs.
"""

import ast
import math
import random
import subprocess
from pathlib import Path

from analyzer.benchmark import benchmark_function
from analyzer.benchmark_insight import explain

SIZES = (100, 1000, 10000)

# Kinds whose value grows with the test size, and kinds that stay fixed.
SCALING_KINDS = ("list", "number", "text", "words", "dict", "matrix")
FIXED_KINDS = ("bool", "divisor", "small")
ALL_KINDS = SCALING_KINDS + FIXED_KINDS

_DESCRIPTIONS = {
    "list": "a list of numbers",
    "number": "a number",
    "text": "some text",
    "words": "a list of words",
    "dict": "a dictionary",
    "matrix": "a grid of numbers",
    "bool": "a yes/no value",
    "divisor": "a number",
    "small": "a number",
}
_UNITS = {
    "list": "items",
    "number": "n",
    "text": "characters",
    "words": "words",
    "dict": "entries",
    "matrix": "cells",
}

_NUMBER_NAMES = {
    "n", "num", "number", "count", "size", "k", "limit", "age", "year",
    "length", "total", "amount", "steps", "depth", "x", "y", "a", "b",
    "base", "exp", "power", "exponent", "value", "price", "rate", "index",
}
_LOW_NAMES = {"start", "begin", "low", "lo", "left", "first", "minimum", "lower"}
_TEXT_NAMES = {
    "s", "text", "string", "word", "sentence", "line", "message", "content",
    "name", "title", "path", "query", "pattern", "prefix", "suffix",
}
_WORD_LIST_NAMES = {
    "words", "names", "tokens", "strings", "lines", "sentences", "titles",
    "labels", "keywords",
}
_DICT_NAMES = {"d", "dict", "mapping", "table", "counts", "lookup", "config"}
_MATRIX_NAMES = {"matrix", "grid", "board", "image", "table2d"}
_BOOL_NAMES = {
    "flag", "reverse", "verbose", "debug", "enabled", "strict", "ascending",
    "descending", "inplace",
}
_STRING_METHODS = {
    "split", "lower", "upper", "strip", "replace", "startswith", "endswith",
    "join", "find", "isdigit", "isalpha", "splitlines", "title", "encode",
    "isalnum", "capitalize", "casefold", "lstrip", "rstrip",
}
_DICT_METHODS = {"items", "keys", "values", "get", "setdefault", "update"}
_NUMERIC_OPERATORS = (ast.Div, ast.FloorDiv, ast.Mod, ast.Pow)

# Retryable errors: the data we guessed was probably the wrong kind.
_DATA_ERRORS = {"TypeError", "AttributeError", "ValueError", "KeyError", "IndexError"}


def _annotation_kind(annotation):
    text = ast.unparse(annotation).lower().replace(" ", "")

    if text.startswith("bool"):
        return "bool"
    if text.startswith(("int", "float")):
        return "number"
    if text.startswith("str"):
        return "text"
    if text.startswith(("dict", "mapping", "defaultdict", "counter")):
        return "dict"
    if text.startswith(("list[list", "sequence[sequence", "list[sequence")):
        return "matrix"
    if any(
        text.startswith(prefix + "[str")
        for prefix in ("list", "sequence", "iterable", "set", "tuple")
    ):
        return "words"
    if text.startswith(("list", "sequence", "iterable", "tuple", "set")):
        return "list"

    return None


def _uses(function, name):
    """Collect simple facts about how a parameter is used in the body."""
    facts = {"range": False, "string": False, "dict": False, "number": False,
             "divisor": False}

    for node in ast.walk(function):
        if isinstance(node, ast.Call):
            func = node.func

            if (
                isinstance(func, ast.Name)
                and func.id == "range"
                and any(isinstance(a, ast.Name) and a.id == name for a in node.args)
            ):
                facts["range"] = True

            if (
                isinstance(func, ast.Attribute)
                and isinstance(func.value, ast.Name)
                and func.value.id == name
            ):
                if func.attr in _STRING_METHODS:
                    facts["string"] = True
                if func.attr in _DICT_METHODS:
                    facts["dict"] = True

        if (
            isinstance(node, ast.Subscript)
            and isinstance(node.value, ast.Name)
            and node.value.id == name
            and isinstance(node.slice, ast.Constant)
            and isinstance(node.slice.value, str)
        ):
            facts["dict"] = True

        if isinstance(node, ast.BinOp):
            left_is = isinstance(node.left, ast.Name) and node.left.id == name
            right_is = isinstance(node.right, ast.Name) and node.right.id == name

            if (left_is or right_is) and isinstance(node.op, _NUMERIC_OPERATORS):
                facts["number"] = True

            if right_is and isinstance(node.op, (ast.Div, ast.FloorDiv, ast.Mod)):
                facts["divisor"] = True

            other = node.right if left_is else node.left if right_is else None

            if (
                other is not None
                and isinstance(other, ast.Constant)
                and isinstance(other.value, (int, float))
                and not isinstance(other.value, bool)
                and isinstance(node.op, (ast.Sub, ast.Mult))
            ):
                facts["number"] = True

        if isinstance(node, ast.Compare):
            operands = [node.left, *node.comparators]
            names = [o for o in operands if isinstance(o, ast.Name) and o.id == name]
            numbers = [
                o for o in operands
                if isinstance(o, ast.Constant)
                and isinstance(o.value, (int, float))
                and not isinstance(o.value, bool)
            ]

            if names and numbers:
                facts["number"] = True

    return facts


def _guess_kind(argument, function):
    """Guess what kind of data one parameter expects."""
    name = argument.arg
    lowered = name.lower()

    if argument.annotation is not None:
        kind = _annotation_kind(argument.annotation)

        if kind:
            return kind

    facts = _uses(function, name)

    if facts["divisor"]:
        return "divisor"
    if facts["range"]:
        return "number"
    if facts["string"]:
        return "text"
    if facts["dict"]:
        return "dict"
    if lowered in _LOW_NAMES:
        return "small"
    if lowered in _BOOL_NAMES:
        return "bool"
    if lowered in _MATRIX_NAMES:
        return "matrix"
    if lowered in _WORD_LIST_NAMES:
        return "words"
    if lowered in _DICT_NAMES:
        return "dict"
    if facts["number"] or lowered in _NUMBER_NAMES:
        return "number"
    if lowered in _TEXT_NAMES:
        return "text"

    return "list"


def _has_yield(function):
    return any(
        isinstance(node, (ast.Yield, ast.YieldFrom))
        for node in ast.walk(function)
    )


def _decorator_names(node):
    names = set()

    for decorator in node.decorator_list:
        target = decorator.func if isinstance(decorator, ast.Call) else decorator
        names.add(ast.unparse(target).split(".")[-1])

    return names


def _required_params(node, skip_first):
    positional = list(node.args.posonlyargs) + list(node.args.args)

    if skip_first and positional:
        positional = positional[1:]

    defaults = len(node.args.defaults)
    required = positional[: max(0, len(positional) - defaults)]
    keyword = [
        arg
        for arg, default in zip(
            node.args.kwonlyargs, node.args.kw_defaults, strict=True
        )
        if default is None
    ]

    return positional, required, keyword


def describe_kinds(kinds):
    """Plain-English description of the test data, such as 'a list and a number'."""
    if not kinds:
        return "no input"

    parts = [_DESCRIPTIONS[kind] for kind in kinds]

    if len(parts) == 1:
        return parts[0]

    return ", ".join(parts[:-1]) + " and " + parts[-1]


def _entry(node, qualname, skip_first):
    positional, required, keyword = _required_params(node, skip_first)
    chosen = [*required, *keyword]
    kinds = [_guess_kind(arg, node) for arg in chosen]
    scales = any(kind in SCALING_KINDS for kind in kinds)
    shown = ", ".join(arg.arg for arg in positional)
    primary = next((kind for kind in kinds if kind in SCALING_KINDS), "none")

    if not chosen:
        note = "Takes no input, so it is timed as it is"
    else:
        note = "Test data: " + describe_kinds(kinds)

    return {
        "name": qualname,
        "line": node.lineno,
        "params": [arg.arg for arg in positional],
        "signature": f"{qualname}({shown})",
        "ok": True,
        "note": note,
        "kind": primary,
        "kinds": kinds,
        "arguments": [arg.arg for arg in chosen],
        "keyword_only": [arg.arg for arg in keyword],
        "scales": scales,
    }


def _class_is_simple(node):
    """Classes are timed through their methods when they can be built with no input."""
    for item in node.body:
        if isinstance(item, ast.FunctionDef) and item.name == "__init__":
            _, required, keyword = _required_params(item, True)

            if required or keyword:
                return False

    if any("dataclass" in name for name in _decorator_names(node)):
        return not any(
            isinstance(item, ast.AnnAssign) and item.value is None
            for item in node.body
        )

    return True


def list_functions(source):
    """List every function that can be timed, with the test data we would use."""
    tree = ast.parse(source)
    functions = []

    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            functions.append(_entry(node, node.name, False))

        elif isinstance(node, ast.ClassDef) and _class_is_simple(node):
            for item in node.body:
                if not isinstance(item, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    continue

                if item.name.startswith("__") or "property" in _decorator_names(item):
                    continue

                skip = "staticmethod" not in _decorator_names(item)
                functions.append(_entry(item, f"{node.name}.{item.name}", skip))

    return {"status": "success", "functions": functions}


def build_value(kind, size):
    """Create repeatable test data of a given kind and size."""
    rng = random.Random(size)

    if kind == "number":
        return size
    if kind == "divisor":
        return 7
    if kind == "small":
        return 1
    if kind == "bool":
        return True
    if kind == "text":
        return "".join(rng.choice("abcdefghij ") for _ in range(size))
    if kind == "words":
        return ["".join(rng.choices("abcdefghij", k=3)) for _ in range(size)]
    if kind == "dict":
        return {str(index): index for index in range(size)}
    if kind == "matrix":
        side = max(1, math.isqrt(size))
        return [[rng.randrange(size * 2) for _ in range(side)] for _ in range(side)]

    return [rng.randrange(size * 2) for _ in range(size)]


build_input = build_value


def size_label(kind, size):
    if kind == "none":
        return "One run"
    if kind == "number":
        return f"n = {size:,}"
    if kind == "matrix":
        side = max(1, math.isqrt(size))
        return f"{side * side:,} cells"

    return f"{size:,} {_UNITS.get(kind, 'items')}"


def _plan(file_path, function_name, input_kind, kinds):
    """Work out which parameters to fill and with what kind of data."""
    entry = None

    try:
        listing = list_functions(Path(file_path).read_text(encoding="utf-8"))
        entry = next(
            (item for item in listing["functions"] if item["name"] == function_name),
            None,
        )
    except (OSError, UnicodeError, SyntaxError):
        pass

    if entry is None:
        # Unknown function: let the child report it. Assume one list input.
        return ["x"], [], list(kinds) if kinds else ["list"]

    names = entry["arguments"]

    if kinds and len(kinds) == len(names):
        chosen = list(kinds)
    elif input_kind in SCALING_KINDS:
        chosen = [
            input_kind if kind in SCALING_KINDS else kind for kind in entry["kinds"]
        ]
    else:
        chosen = list(entry["kinds"])

    return names, entry["keyword_only"], chosen


def _build_call(names, keyword_names, kinds, size):
    positional = []
    keyword = {}

    for name, kind in zip(names, kinds, strict=True):
        value = build_value(kind, size)

        if name in keyword_names:
            keyword[name] = value
        else:
            positional.append(value)

    return positional, keyword


def _primary(kinds):
    return next((kind for kind in kinds if kind in SCALING_KINDS), "none")


def _friendly_error(technical, kinds, function_name):
    lines = [line for line in technical.strip().splitlines() if line.strip()]
    last = lines[-1] if lines else ""
    error_type = last.split(":", 1)[0].strip()
    data_name = describe_kinds(kinds) if kinds else "test data"

    if error_type == "AttributeError" and "codescale_target" in last:
        message = (
            "We could not find that function in the file. "
            "Save the file and try again."
        )
    elif error_type in {"TypeError", "AttributeError"}:
        message = (
            f"The function did not accept the test data we made ({data_name}). "
            "It may need a specific kind of input we cannot guess."
        )
    elif error_type == "RecursionError":
        message = "The function called itself too many times at this size."
    elif error_type == "MemoryError":
        message = "The function ran out of memory at this size."
    elif error_type in {
        "SyntaxError", "IndentationError", "ImportError",
        "ModuleNotFoundError", "NameError",
    }:
        message = (
            f"Python could not load your file ({error_type}). "
            "Fix the error in the file first."
        )
    elif error_type:
        message = (
            f"The function stopped with a {error_type} on the test data we made "
            f"({data_name}). It may expect a specific kind of input."
        )
    else:
        message = "The function could not be timed."

    return message


def _error_type(technical):
    lines = [line for line in technical.strip().splitlines() if line.strip()]
    return lines[-1].split(":", 1)[0].strip() if lines else ""


def _run(
    file_path, function_name, names, keyword_names, kinds, size, *, quick=False
):
    positional, keyword = _build_call(names, keyword_names, kinds, size)

    return benchmark_function(
        file_path=file_path,
        function_name=function_name,
        args=positional,
        kwargs=keyword,
        warmups=0 if quick else 1,
        repeats=1 if quick else (5 if size <= 1000 else 3),
        timeout_seconds=10 if quick else 25,
    )


def _alternatives(kinds):
    """Other kinds of data to try, changing one input at a time."""
    for index, current in enumerate(kinds):
        for kind in SCALING_KINDS:
            if kind != current:
                yield [*kinds[:index], kind, *kinds[index + 1:]]


def _find_working_kinds(file_path, function_name, names, keyword_names, kinds):
    """The first guess failed with a data error: try other kinds of data."""
    for attempt, candidate in enumerate(_alternatives(kinds)):
        if attempt >= 16:
            break

        try:
            _run(file_path, function_name, names, keyword_names, candidate, 100,
                 quick=True)
        except subprocess.TimeoutExpired:
            continue
        except (RuntimeError, ValueError, OSError):
            continue

        return candidate

    return None


def benchmark_size(file_path, function_name, size, input_kind="auto", kinds=None):
    """Time one function at one input size. Never raises for user-code errors."""
    names, keyword_names, chosen = _plan(file_path, function_name, input_kind, kinds)
    can_retry = not kinds and input_kind not in SCALING_KINDS and bool(chosen)

    def base_for(current):
        return {
            "status": "success",
            "size": size,
            "input_kind": _primary(current),
            "kinds": current,
        }

    try:
        result = _run(file_path, function_name, names, keyword_names, chosen, size)
    except subprocess.TimeoutExpired:
        label = size_label(_primary(chosen), size)
        return {
            **base_for(chosen),
            "failed": True,
            "reason": "too_slow",
            "friendly": f"It took longer than 25 seconds at {label}.",
            "technical": "Benchmark timed out.",
        }
    except (RuntimeError, ValueError, OSError) as error:
        technical = str(error)

        if can_retry and _error_type(technical) in _DATA_ERRORS:
            better = _find_working_kinds(
                file_path, function_name, names, keyword_names, chosen
            )

            if better:
                return benchmark_size(
                    file_path, function_name, size, input_kind, kinds=better
                )

        return {
            **base_for(chosen),
            "failed": True,
            "reason": "error",
            "friendly": _friendly_error(technical, chosen, function_name),
            "technical": technical[-1500:],
        }

    return {
        **base_for(chosen),
        "failed": False,
        "label": size_label(_primary(chosen), size),
        "median_seconds": result["median_seconds"],
        "minimum_seconds": result["minimum_seconds"],
        "maximum_seconds": result["maximum_seconds"],
        "peak_memory_bytes": result["peak_memory_bytes"],
        "repeats": result["repeats"],
        "evidence_type": "measured",
    }


_WORDS = ("Fast", "Good", "Slow", "Very slow")


def _level_from_exponent(exponent):
    if exponent <= 0.25:
        return 0
    if exponent <= 1.35:
        return 1
    if exponent <= 2.4:
        return 2
    return 3


def _level_from_seconds(seconds):
    """For functions with no input to scale, judge by the time of one run."""
    if seconds < 0.001:
        return 0
    if seconds < 0.1:
        return 1
    if seconds < 1:
        return 2
    return 3


def summarize(function_name, input_kind, measurements, failure=None):
    """Turn measured sizes into one verdict a beginner can read."""
    good = sorted(
        (item for item in measurements if not item.get("failed")),
        key=lambda item: item["size"],
    )

    if not good:
        failure = failure or {}
        return {
            "status": "success",
            "failed": True,
            "function": function_name,
            "friendly": failure.get(
                "friendly", "The function could not be timed."
            ),
            "technical": failure.get("technical", ""),
        }

    largest = good[-1]
    ratio = None
    factor = None
    level = None

    if input_kind == "none":
        level = _level_from_seconds(largest["median_seconds"])
    else:
        if len(good) >= 2:
            previous = good[-2]
            factor = largest["size"] / previous["size"]

            if previous["median_seconds"] > 0 and factor > 1:
                ratio = largest["median_seconds"] / previous["median_seconds"]

        if largest["median_seconds"] < 0.001:
            level = 0
        elif ratio is not None and factor and ratio > 0:
            level = _level_from_exponent(math.log(ratio) / math.log(factor))

    stopped = None

    if failure:
        stopped = {
            "size": failure.get("size"),
            "reason": failure.get("reason"),
            "message": failure.get("friendly"),
        }

    return {
        "status": "success",
        "failed": False,
        "function": function_name,
        "input_kind": input_kind,
        "unit": _UNITS.get(input_kind, "items"),
        "measurements": good,
        "largest": largest,
        "size_factor": factor,
        "growth_ratio": ratio,
        "level": level,
        "word": _WORDS[level] if level is not None else "Unclear",
        "peak_memory_bytes": max(item["peak_memory_bytes"] for item in good),
        "stopped": stopped,
        "evidence_type": "measured",
        "limitation": (
            "Measured on this computer with generated test data. Results "
            "change a little from run to run. This is not a security sandbox."
        ),
    }


def add_insight(summary, file_path):
    """Attach a specific, code-based explanation to a finished verdict."""
    if summary.get("failed"):
        return summary

    try:
        source = Path(file_path).read_text(encoding="utf-8")
        summary["insight"] = explain(
            source, summary["function"], summary.get("level")
        )
    except (OSError, UnicodeError):
        summary["insight"] = None

    return summary