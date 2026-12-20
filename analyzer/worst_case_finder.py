"""Find inputs that make a function crash, run slowly or use a lot of memory.

How it works, in plain steps:

1. Read the file with Python's `ast` and list its functions.
2. Skip the ones that are not safe or sensible to run (they write files, use
   the network, wait for the keyboard, and so on) and say why.
3. For each remaining function, work out an ordinary input that runs without
   error. This is the starting point.
4. Try a small set of tricky inputs that fit the function: empty or one-item
   lists, zero, empty text, a missing value, and bigger lists in different
   orders (sorted, reversed, all equal, zigzag...).
5. Run every input in a separate Python process with a time limit, so a bad
   input can never freeze the editor.
6. Report only what was really observed: a crash, a slowdown, or high memory.

Nothing here is guessed or estimated. A finding always comes from an input
that was actually run, and "worst" always means "worst of the inputs tried".

Strings meant for display use **double asterisks** around values. The webview
turns those into bold text without treating anything as HTML.
"""

import ast
import itertools
import json
import os
import queue
import signal
import subprocess
import sys
import threading
import time
from collections import Counter
from pathlib import Path

PER_INPUT_TIMEOUT = 5
MEMORY_TIMEOUT = 10
LOAD_TIMEOUT = 20
TOTAL_BUDGET = 240
SMALL_N = 300
BIG_N = 2000
MEMORY_N = 20000
SLOW_SECONDS = 0.05
VERY_SLOW_SECONDS = 0.5
SLOW_RATIO = 3
MEMORY_LIMIT_BYTES = 32 * 1024 * 1024
MAX_FINDINGS = 6

LIST_FUNCS = {
    "len", "sorted", "sum", "max", "min", "reversed", "enumerate", "zip", "list",
    "set", "tuple", "any", "all", "iter", "next", "map", "filter", "frozenset",
}
LIST_ATTRS = {"append", "extend", "sort", "insert", "remove", "reverse", "pop"}
TEXT_ATTRS = {
    "split", "strip", "lower", "upper", "startswith", "endswith", "replace", "find",
    "isdigit", "isalpha", "isalnum", "format", "splitlines", "title", "capitalize",
    "lstrip", "rstrip", "encode", "join", "casefold",
}
DICT_ATTRS = {"items", "keys", "values", "get", "setdefault", "update", "popitem"}
SEARCH_ATTRS = {"index", "count", "remove"}
FILE_NAMES = {
    "open", "remove", "unlink", "rename", "rmdir", "makedirs", "mkdir", "listdir", "scandir",
    "walk", "rmtree", "copyfile", "copytree", "move", "write_text", "write_bytes", "read_text",
    "read_bytes", "to_csv", "read_csv", "to_excel", "read_excel", "to_json", "read_json",
    "to_parquet", "read_parquet", "to_sql", "read_sql", "dump", "load", "savetxt", "loadtxt",
}
NETWORK_ROOTS = {
    "requests", "urllib", "urllib3", "http", "socket", "httpx", "aiohttp", "smtplib",
    "ftplib", "websocket", "websockets", "telnetlib",
}
PROCESS_NAMES = {"system", "popen", "Popen", "run", "check_output", "check_call", "call", "execv", "spawn"}
EXIT_NAMES = {"exit", "quit", "_exit"}
PATH_PARAM_NAMES = {"path", "filename", "filepath", "file", "fname", "url", "uri", "dirpath", "directory", "folder"}
NAME_HINTS = {
    "text": {"text", "string", "word", "sentence", "line", "message", "msg", "name", "s", "content",
             "title", "label", "prefix", "suffix", "word_text", "phrase", "sentence_text"},
    "number": {"n", "count", "k", "size", "num", "number", "limit", "index", "length", "amount", "age", "total"},
    "list": {"nums", "numbers", "items", "values", "data", "array", "arr", "lst", "elements", "seq", "xs", "lines", "words"},
    "dict": {"mapping", "table", "dictionary", "config", "counts", "lookup_table"},
}
ORDER = [
    "an empty list", "empty text", "an empty dictionary", "0", "a list with one item",
    "text that is only a space", "a negative number", "a value that is not in the list",
]


# --------------------------------------------------------------------------
# Reading the file
# --------------------------------------------------------------------------


class Func:
    def __init__(self, node, owner, source_lines, is_async):
        self.node = node
        self.owner = owner
        self.name = node.name
        self.line = node.lineno
        self.is_async = is_async
        self.lines = source_lines
        self.params = []
        self.skip = None
        self.facts = {}

        args = node.args
        positional = list(args.posonlyargs) + list(args.args)
        defaults = [None] * (len(positional) - len(args.defaults)) + list(args.defaults)
        decorators = {_dec_name(d) for d in node.decorator_list}
        drop_first = owner is not None and "staticmethod" not in decorators and bool(positional)

        for index, (arg, default) in enumerate(zip(positional, defaults)):
            if drop_first and index == 0:
                continue

            self.params.append({
                "name": arg.arg,
                "annotation": arg.annotation,
                "default": default,
                "has_default": default is not None,
                "positional_only": index < len(args.posonlyargs),
            })

        for arg, default in zip(args.kwonlyargs, args.kw_defaults):
            self.params.append({
                "name": arg.arg, "annotation": arg.annotation, "default": default,
                "has_default": default is not None, "positional_only": False,
            })

        self.decorators = decorators
        self.varargs = bool(args.vararg or args.kwarg)

    @property
    def qualname(self):
        return f"{self.owner.name}.{self.name}" if self.owner else self.name

    def call_name(self):
        return f"{self.owner.name}().{self.name}" if self.owner and "staticmethod" not in self.decorators \
            and "classmethod" not in self.decorators else self.qualname


def _dec_name(node):
    if isinstance(node, ast.Call):
        node = node.func

    if isinstance(node, ast.Attribute):
        return node.attr

    return node.id if isinstance(node, ast.Name) else ""


def collect_functions(tree, source_lines, in_test_file=False):
    found = []

    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            found.append(Func(node, None, source_lines, isinstance(node, ast.AsyncFunctionDef)))
        elif isinstance(node, ast.ClassDef):
            init = next((item for item in node.body if isinstance(item, ast.FunctionDef) and item.name == "__init__"), None)
            needs_args = False

            if init is not None:
                required = len(init.args.args) - 1 - len(init.args.defaults)
                needs_args = required > 0 or any(d is None for d in init.args.kw_defaults)

            for item in node.body:
                if isinstance(item, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    func = Func(item, node, source_lines, isinstance(item, ast.AsyncFunctionDef))
                    func.owner_needs_args = needs_args
                    found.append(func)

    kept = []

    for func in found:
        if func.name.startswith("_"):
            continue

        if in_test_file and func.name.startswith("test"):
            continue

        if "property" in func.decorators or any(d.endswith("setter") for d in func.decorators):
            continue

        kept.append(func)

    return kept


def _attr_chain(node):
    parts = []

    while isinstance(node, ast.Attribute):
        parts.append(node.attr)
        node = node.value

    if isinstance(node, ast.Name):
        parts.append(node.id)

    return list(reversed(parts))


def skip_reason(func):
    """Why this function should not be run, or None if it is fine."""
    if func.is_async:
        return "it is an async function"

    if getattr(func, "owner_needs_args", False):
        return "it belongs to a class that needs setup we cannot create"

    if func.varargs and not func.params:
        return "it takes any number of arguments, so we cannot tell what to give it"

    for node in ast.walk(func.node):
        if not isinstance(node, ast.Call):
            continue

        chain = _attr_chain(node.func) if isinstance(node.func, ast.Attribute) else (
            [node.func.id] if isinstance(node.func, ast.Name) else []
        )

        if not chain:
            continue

        last, first = chain[-1], chain[0]

        if first in NETWORK_ROOTS or last == "urlopen":
            return "it uses the network"

        if first == "subprocess" or (first == "os" and last in PROCESS_NAMES) or last in ("system", "popen", "Popen"):
            return "it runs other programs"

        if last in EXIT_NAMES and first in ("sys", "os", last):
            return "it would stop the program"

        if last in ("input", "getpass") or chain[:2] == ["sys", "stdin"]:
            return "it waits for keyboard input"

        if first in ("os", "shutil", "pathlib", "glob", "tempfile") and last in FILE_NAMES | {"glob", "mkstemp", "mktemp"}:
            return "it reads or writes files on your computer"

        if last in FILE_NAMES and (len(chain) == 1 or last in (
                "write_text", "write_bytes", "read_text", "read_bytes", "to_csv", "read_csv", "to_excel",
                "read_excel", "to_json", "read_json", "to_parquet", "read_parquet", "to_sql", "read_sql",
                "savetxt", "loadtxt", "unlink", "rmtree")):
            if last in ("dump", "load") and len(chain) == 1:
                continue

            return "it reads or writes files on your computer"

        if first == "sqlite3" and last == "connect":
            return "it uses a database"

    for param in func.params:
        if param["name"].lower() in PATH_PARAM_NAMES and not param["has_default"]:
            return "it needs a file path or a web address"

    return None


# --------------------------------------------------------------------------
# Reading what the function does (static facts)
# --------------------------------------------------------------------------


def _is_name(node, name):
    return isinstance(node, ast.Name) and node.id == name


def _ann_kind(ann):
    """(kind, element) from a type hint, or None."""
    if ann is None:
        return None

    if isinstance(ann, ast.Constant) and isinstance(ann.value, str):
        try:
            ann = ast.parse(ann.value, mode="eval").body
        except SyntaxError:
            return None

    if isinstance(ann, ast.BinOp) and isinstance(ann.op, ast.BitOr):
        for side in (ann.left, ann.right):
            if not (isinstance(side, ast.Constant) and side.value is None):
                return _ann_kind(side)

    if isinstance(ann, ast.Subscript):
        outer = ann.value.id if isinstance(ann.value, ast.Name) else (
            ann.value.attr if isinstance(ann.value, ast.Attribute) else "")

        if outer in ("Optional", "Union"):
            inner = ann.slice.elts[0] if isinstance(ann.slice, ast.Tuple) and ann.slice.elts else ann.slice
            return _ann_kind(inner)

        kind = _ann_kind(ast.Name(id=outer, ctx=ast.Load()))
        element = None

        if kind and kind[0] == "list":
            inner = ann.slice.elts[0] if isinstance(ann.slice, ast.Tuple) and ann.slice.elts else ann.slice
            sub = _ann_kind(inner)
            element = sub[1] if sub and sub[0] in ("number", "text") else None
            element = {"number": "int"}.get(element, element) if element else None
            element = "str" if sub and sub[0] == "text" else (sub[1] if sub and sub[0] == "number" else None)

        return (kind[0], element or kind[1]) if kind else None

    name = ann.id if isinstance(ann, ast.Name) else (ann.attr if isinstance(ann, ast.Attribute) else "")
    table = {
        "int": ("number", "int"), "float": ("number", "float"), "complex": ("number", "float"),
        "Number": ("number", "int"), "str": ("text", None), "bytes": ("text", None), "bool": ("bool", None),
        "list": ("list", "int"), "List": ("list", "int"), "Sequence": ("list", "int"),
        "Iterable": ("list", "int"), "Collection": ("list", "int"), "tuple": ("list", "int"),
        "Tuple": ("list", "int"), "set": ("list", "int"), "Set": ("list", "int"),
        "deque": ("list", "int"), "MutableSequence": ("list", "int"), "Iterator": ("list", "int"),
        "dict": ("dict", None), "Dict": ("dict", None), "Mapping": ("dict", None),
        "MutableMapping": ("dict", None), "Counter": ("dict", None),
    }

    return table.get(name)


def _default_kind(default):
    if default is None:
        return None

    if isinstance(default, ast.Constant):
        value = default.value

        if isinstance(value, bool):
            return ("bool", None)

        if isinstance(value, (int, float)):
            return ("number", "int" if isinstance(value, int) else "float")

        if isinstance(value, str):
            return ("text", None)

    if isinstance(default, (ast.List, ast.Tuple, ast.Set)):
        return ("list", "int")

    if isinstance(default, ast.Dict):
        return ("dict", None)

    return None


def _votes(func, name):
    votes = Counter()
    joined_as_text = False

    for node in ast.walk(func.node):
        if isinstance(node, ast.Subscript) and _is_name(node.value, name):
            if isinstance(node.slice, ast.Constant) and isinstance(node.slice.value, str):
                votes["dict"] += 3
            else:
                votes["list"] += 2

        elif isinstance(node, ast.Call):
            f = node.func

            if isinstance(f, ast.Name):
                names_arg = any(_is_name(a, name) for a in node.args)

                if f.id in LIST_FUNCS and names_arg:
                    votes["list"] += 2
                elif f.id == "range" and names_arg:
                    votes["number"] += 3
                elif f.id in ("int", "float", "abs", "round") and names_arg:
                    votes["number"] += 1
            elif isinstance(f, ast.Attribute):
                if _is_name(f.value, name):
                    if f.attr in LIST_ATTRS:
                        votes["list"] += 3
                    elif f.attr in TEXT_ATTRS:
                        votes["text"] += 3
                    elif f.attr in DICT_ATTRS:
                        votes["dict"] += 3
                    elif f.attr in SEARCH_ATTRS:
                        votes["list"] += 1
                elif f.attr == "join" and any(_is_name(a, name) for a in node.args):
                    votes["list"] += 2
                    joined_as_text = True

        elif isinstance(node, (ast.For, ast.AsyncFor)) and _is_name(node.iter, name):
            votes["list"] += 2
        elif isinstance(node, ast.comprehension) and _is_name(node.iter, name):
            votes["list"] += 2
        elif isinstance(node, ast.Compare):
            operands = [node.left, *node.comparators]

            for index, op in enumerate(node.ops):
                left, right = operands[index], operands[index + 1]

                if isinstance(op, (ast.In, ast.NotIn)):
                    if _is_name(right, name):
                        votes["list"] += 1
                    if _is_name(left, name):
                        votes["number"] += 1
                else:
                    other = right if _is_name(left, name) else left if _is_name(right, name) else None

                    if other is not None and isinstance(other, ast.Constant):
                        if isinstance(other.value, (int, float)) and not isinstance(other.value, bool):
                            votes["number"] += 1
                        elif isinstance(other.value, str):
                            votes["text"] += 1
        elif isinstance(node, ast.BinOp):
            if _is_name(node.left, name) or _is_name(node.right, name):
                other = node.right if _is_name(node.left, name) else node.left

                if isinstance(other, ast.Constant) and isinstance(other.value, str):
                    votes["text"] += 2
                elif isinstance(node.op, (ast.Div, ast.FloorDiv, ast.Mod, ast.Pow, ast.Sub)):
                    votes["number"] += 2
                else:
                    votes["number"] += 1

    lowered = name.lower()

    for kind, words in NAME_HINTS.items():
        if lowered in words:
            votes[kind] += 3

    return votes, joined_as_text


def infer_types(func, param):
    """Ordered guesses (kind, element) for what this parameter is."""
    guesses = []
    name = param["name"]
    votes, joined_as_text = _votes(func, name)

    annotated = _ann_kind(param["annotation"])
    default = _default_kind(param["default"])

    for hint in (annotated, default):
        if hint and hint not in guesses:
            guesses.append(hint)

    for kind, _ in votes.most_common():
        element = "str" if kind == "list" and joined_as_text else ("int" if kind in ("list", "number") else None)

        if (kind, element) not in guesses:
            guesses.append((kind, element))

    fallback = [("number", "int"), ("list", "int"), ("text", None), ("dict", None), ("list", "str")]

    for item in fallback:
        if item not in guesses:
            guesses.append(item)

    expanded = []

    for kind, element in guesses:
        expanded.append((kind, element))

        if kind == "list" and element == "int" and ("list", "str") not in guesses:
            expanded.append(("list", "str"))

        if kind == "number" and element == "int" and ("number", "float") not in guesses:
            expanded.append(("number", "float"))

    seen = []

    for item in expanded:
        if item not in seen:
            seen.append(item)

    return seen[:5]


class Facts:
    """What the function does, read from its code."""

    def __init__(self, func):
        self.loop_lines = []
        self.sort_in_loop = None
        self.search_in_loop = None
        self.nested = None
        self.recursion = False
        self.memory_line = None
        self.memory_what = None
        self.has_work = False
        self.has_search = False

        names = {func.name}
        set_names = set()

        for node in ast.walk(func.node):
            if isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name):
                value = node.value

                if isinstance(value, (ast.Set, ast.Dict, ast.SetComp, ast.DictComp)) or (
                        isinstance(value, ast.Call) and isinstance(value.func, ast.Name)
                        and value.func.id in ("set", "dict", "frozenset", "defaultdict", "Counter", "OrderedDict")):
                    set_names.add(node.targets[0].id)

            if isinstance(node, ast.Call):
                target = node.func

                if isinstance(target, ast.Name) and target.id in names:
                    self.recursion = True
                elif isinstance(target, ast.Attribute) and target.attr in names and _is_name(target.value, "self"):
                    self.recursion = True

                if isinstance(target, ast.Attribute) and target.attr in SEARCH_ATTRS or (
                        isinstance(target, ast.Attribute) and target.attr == "sort") or (
                        isinstance(target, ast.Name) and target.id in ("sorted", "min", "max", "sum")):
                    self.has_work = True

                if isinstance(target, ast.Attribute) and target.attr in SEARCH_ATTRS:
                    self.has_search = True

                call_name = target.attr if isinstance(target, ast.Attribute) else (target.id if isinstance(target, ast.Name) else "")

                if call_name in ("combinations", "permutations", "product", "combinations_with_replacement") \
                        and self.memory_line is None:
                    self.memory_line = node.lineno
                    self.memory_what = "builds every combination of the items"

            if isinstance(node, ast.Compare) and any(isinstance(op, (ast.In, ast.NotIn)) for op in node.ops):
                self.has_search = True

        def visit(node, depth, loop_stack):
            for child in ast.iter_child_nodes(node):
                is_loop = isinstance(child, (ast.For, ast.While, ast.AsyncFor))
                is_comp = isinstance(child, (ast.ListComp, ast.SetComp, ast.DictComp, ast.GeneratorExp))
                new_depth = depth + (1 if is_loop else 0)
                new_stack = loop_stack + [child] if is_loop else loop_stack

                if is_loop:
                    self.has_work = True
                    self.loop_lines.append(child.lineno)

                    if depth >= 1 and self.nested is None:
                        self.nested = (loop_stack[-1].lineno, child.lineno)

                if is_comp:
                    self.has_work = True

                    if len(child.generators) >= 2 and self.nested is None:
                        self.nested = (child.lineno, child.lineno)

                    if depth >= 1 and isinstance(child, ast.ListComp) and self.memory_line is None:
                        self.memory_line = child.lineno
                        self.memory_what = "builds a new list for every pass of a loop"

                if depth >= 1 and isinstance(child, ast.Call):
                    f = child.func

                    if (isinstance(f, ast.Name) and f.id == "sorted") or (isinstance(f, ast.Attribute) and f.attr == "sort"):
                        self.sort_in_loop = self.sort_in_loop or child.lineno

                    if isinstance(f, ast.Attribute) and f.attr in SEARCH_ATTRS and not (
                            isinstance(f.value, ast.Name) and f.value.id in set_names):
                        self.search_in_loop = self.search_in_loop or child.lineno

                    if depth >= 2 and isinstance(f, ast.Attribute) and f.attr == "append" and self.memory_line is None:
                        self.memory_line = child.lineno
                        self.memory_what = "keeps adding to a list inside loops within loops"

                if depth >= 1 and isinstance(child, ast.Compare):
                    for index, op in enumerate(child.ops):
                        right = child.comparators[index]

                        if isinstance(op, (ast.In, ast.NotIn)) and isinstance(right, ast.Name) and right.id not in set_names:
                            self.search_in_loop = self.search_in_loop or child.lineno

                visit(child, new_depth, new_stack)

        visit(func.node, 0, [])

    def slow_reason(self):
        """(why, fix) for a slowdown, from the code, or generic if nothing stands out."""
        if self.sort_in_loop:
            return (
                f"Line {self.sort_in_loop} sorts inside a loop, so the same sorting work is repeated.",
                "Sort once, before the loop starts.",
            )

        if self.search_in_loop:
            return (
                f"Line {self.search_in_loop} searches through a list inside a loop, so the work "
                "grows quickly as the list gets longer.",
                "Use a set or a dictionary for the lookup instead of searching a list each time.",
            )

        if self.nested:
            where = (f"Lines {self.nested[0]} and {self.nested[1]} are loops inside loops"
                     if self.nested[0] != self.nested[1] else f"Line {self.nested[0]} loops inside a loop")

            return (
                f"{where}, so the work grows much faster than the input.",
                "Look for a way to go through the data only once, for example by remembering "
                "what you have seen in a set or a dictionary.",
            )

        if self.recursion:
            return (
                "The function calls itself, which can repeat the same work many times.",
                "Remember results you have already worked out, for example with functools.lru_cache.",
            )

        return (
            "We measured this, but could not point to one line that causes it.",
            "Look at the loops in this function for work that can be done once instead of repeatedly.",
        )


# --------------------------------------------------------------------------
# Building inputs
# --------------------------------------------------------------------------


def typical_value(kind, element, name, has_list):
    if kind == "number":
        if element == "float":
            return 2.5

        return 2 if name.lower() in ("k", "n_items", "count") and has_list else 5

    if kind == "list":
        return ["b", "a", "c", "e", "d", "f"] if element == "str" else [3, 1, 2, 5, 4, 6]

    if kind == "text":
        return "hello world"

    if kind == "dict":
        return {"a": 1, "b": 2}

    if kind == "bool":
        return True

    return 5


def _lit(value):
    return {"lit": value}


def _gen(kind, element, n, pattern):
    return {"gen": kind, "element": element, "n": n, "pattern": pattern}


def _short(value, limit=40):
    text = repr(value)

    return text if len(text) <= limit else text[: limit - 1] + "…"


def describe_spec(spec):
    if "lit" in spec:
        return _short(spec["lit"])

    return f"{spec['pattern']}_{spec['n']}"


def call_text(func, args):
    parts = []

    for param in func.params:
        if param["name"] in args:
            parts.append(describe_spec(args[param["name"]]))

    return f"{func.call_name()}({', '.join(parts)})"


PATTERN_WORDS = {
    ("list", "random"): "random numbers",
    ("list", "sorted"): "a list already in order",
    ("list", "reverse"): "a list in reverse order",
    ("list", "all_equal"): "a list where every item is the same",
    ("list", "zigzag"): "numbers going up and down",
    ("list", "few_unique"): "a list with many repeated values",
    ("text", "random"): "random letters",
    ("text", "same"): "the same letter repeated",
    ("text", "repeat"): "a short pattern repeated",
    ("dict", "random"): "random entries",
}
UNIT_WORDS = {"list": "items", "text": "characters", "dict": "entries"}


def patterns_for(kind, element):
    if kind == "list":
        base = ["random", "sorted", "reverse", "all_equal", "few_unique"]

        if element != "str":
            base.insert(4, "zigzag")

        return base

    if kind == "text":
        return ["random", "same", "repeat"]

    return ["random"]


# --------------------------------------------------------------------------
# Running inputs safely in a separate process
# --------------------------------------------------------------------------


def _kill(process):
    try:
        if os.name == "posix":
            os.killpg(os.getpgid(process.pid), signal.SIGKILL)
        else:
            process.kill()
    except (OSError, ProcessLookupError):
        pass


def _spawn(request):
    process = subprocess.Popen(
        [sys.executable or "python", "-I", str(Path(__file__).resolve()), "--child"],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        text=True, encoding="utf-8", errors="replace",
        start_new_session=(os.name == "posix"),
    )

    try:
        process.stdin.write(json.dumps(request) + "\n")
        process.stdin.flush()
        process.stdin.close()
    except OSError:
        pass

    lines = queue.Queue()

    def reader():
        try:
            for line in process.stdout:
                lines.put(line)
        finally:
            lines.put(None)

    threading.Thread(target=reader, daemon=True).start()

    return process, lines


def run_batch(file_path, func, candidates, deadline, stop_after_ok=False, on_result=None, stop_on_timeout=False):
    """Run candidates in order. Returns ({index: result}, load_error)."""
    results = {}
    position = 0
    load_error = None

    while position < len(candidates) and time.monotonic() < deadline and load_error is None:
        pending = candidates[position:]
        process, lines = _spawn({
            "file": str(file_path),
            "owner": func.owner.name if func.owner else None,
            "name": func.name,
            "candidates": pending,
            "stop_after_ok": stop_after_ok,
        })
        spawned = time.monotonic()
        loaded = False
        current = None
        started = None
        limit = PER_INPUT_TIMEOUT
        advanced = False
        stop = False

        while True:
            now = time.monotonic()

            if now > deadline:
                _kill(process)
                break

            if not loaded and now - spawned > LOAD_TIMEOUT:
                _kill(process)
                load_error = "The file took too long to load. Something at the top of the file may run for a long time."
                break

            if current is not None and now - started > limit:
                _kill(process)
                result = {"i": current["i"], "ok": False, "timeout": True}
                results[current["i"]] = result

                if on_result:
                    on_result(current["i"], result)

                position = candidates.index(current) + 1
                advanced = True
                stop = stop_on_timeout
                break

            try:
                line = lines.get(timeout=0.1)
            except queue.Empty:
                continue

            if line is None:
                break

            try:
                event = json.loads(line)
            except ValueError:
                continue

            kind = event.get("event")

            if kind == "loaded":
                loaded = True
            elif kind == "load_error":
                load_error = event.get("message") or "The file could not be loaded."
                _kill(process)
                break
            elif kind == "start":
                current = next((c for c in pending if c["i"] == event["i"]), None)
                started = time.monotonic()
                limit = (current or {}).get("timeout", PER_INPUT_TIMEOUT)
            elif kind == "result":
                results[event["i"]] = event
                position = max(position, next((k for k, c in enumerate(candidates) if c["i"] == event["i"]), position) + 1)
                advanced = True
                current = None

                if on_result:
                    on_result(event["i"], event)

                if stop_after_ok and event.get("ok"):
                    stop = True
                    _kill(process)
                    break

        try:
            process.wait(timeout=3)
        except subprocess.TimeoutExpired:
            _kill(process)

        if stop or load_error:
            break

        if current is not None and current["i"] not in results and not advanced:
            # The process died on this input (for example it ran out of memory).
            results[current["i"]] = {"i": current["i"], "ok": False, "died": True}

            if on_result:
                on_result(current["i"], results[current["i"]])

            position = candidates.index(current) + 1
            advanced = True

        if not advanced:
            if not loaded:
                load_error = load_error or "The file could not be loaded."

            break

    return results, load_error


# --------------------------------------------------------------------------
# The finder
# --------------------------------------------------------------------------


def _plain_error(exc, message):
    friendly = {
        "ZeroDivisionError": "division by zero",
        "IndexError": "an item position that does not exist",
        "KeyError": "a key that is not there",
        "RecursionError": "too many calls inside calls",
        "MemoryError": "it ran out of memory",
        "StopIteration": "it ran out of items",
    }.get(exc)

    return friendly or (message or exc)


def _fmt_time(seconds):
    if seconds >= 1:
        return f"{seconds:.2f} s"

    ms = seconds * 1000

    return f"{round(ms)} ms" if ms >= 10 else (f"{ms:.1f} ms" if ms >= 0.1 else "under 0.1 ms")


def _count(n):
    return f"{n:,}"


def _line_source(func, line):
    if line and 1 <= line <= len(func.lines):
        return func.lines[line - 1].strip()

    return ""


def _deliberate_lines(func):
    lines = set()

    for node in ast.walk(func.node):
        if isinstance(node, (ast.Raise, ast.Assert)):
            lines.update(range(node.lineno, (getattr(node, "end_lineno", node.lineno) or node.lineno) + 1))

    return lines


def find_worst_cases(file_path, on_event=None):
    emit = on_event or (lambda event: None)
    path = Path(file_path).resolve()
    source = path.read_text(encoding="utf-8", errors="replace")
    started = time.monotonic()
    deadline = started + TOTAL_BUDGET

    try:
        tree = ast.parse(source)
    except SyntaxError as error:
        return {
            "status": "success", "file": path.name, "load_error":
            f"Python cannot read this file: {error.msg} (line {error.lineno}).",
            "findings": [], "not_run": [], "functions_checked": 0, "inputs_tried": 0,
        }

    lines = source.splitlines()
    functions = collect_functions(tree, lines, path.stem.startswith("test_") or path.stem.endswith("_test"))
    not_run = []
    runnable = []

    for func in functions:
        reason = skip_reason(func)

        if reason:
            not_run.append({"name": func.qualname, "reason": reason})
        else:
            func.facts = Facts(func)
            runnable.append(func)

    # Step 1: an ordinary input that runs. Everything else is built from it.
    plans = []
    load_error = None
    counter = itertools.count()

    for index, func in enumerate(runnable):
        emit({"event": "prepare", "done": index, "total": len(runnable)})
        has_list = any(
            (infer_types(func, p) or [("", "")])[0][0] == "list" for p in func.params if not p["has_default"]
        )
        required = [p for p in func.params if not p["has_default"]]
        choices = [infer_types(func, p) for p in required]
        combos = sorted(itertools.product(*[range(len(c)) for c in choices]), key=lambda t: (sum(t), t))[:14] \
            if choices else [()]
        attempts = []

        for combo in combos:
            args = {}
            types = {}

            for param, options, pick in zip(required, choices, combo):
                kind, element = options[pick]
                types[param["name"]] = (kind, element)
                args[param["name"]] = _lit(typical_value(kind, element, param["name"], has_list))

            attempts.append({"i": next(counter), "args": args, "types": types, "reps": 1, "timeout": PER_INPUT_TIMEOUT})

        wire = [{"i": a["i"], "call": _call_list(func, a["args"]), "reps": 1, "timeout": PER_INPUT_TIMEOUT} for a in attempts]
        results, error = run_batch(path, func, wire, deadline, stop_after_ok=True, stop_on_timeout=True)

        if error:
            load_error = error
            break

        good = next((a for a in attempts if results.get(a["i"], {}).get("ok")), None)

        if good is None:
            hung = any(r.get("timeout") for r in results.values())

            if hung:
                reason = "it did not finish on an ordinary input, so it may never stop"
            elif not required:
                reason = ("it needs its object to be set up first" if func.owner
                          else "it fails when called on its own")
            else:
                reason = "we could not work out what kind of input it needs"

            not_run.append({"name": func.qualname, "reason": reason})
            continue

        plans.append({"func": func, "types": good["types"], "typical": good["args"]})

    if load_error:
        return {
            "status": "success", "file": path.name, "load_error": load_error,
            "findings": [], "not_run": [], "functions_checked": 0, "inputs_tried": 0,
        }

    # Step 2: choose the tricky inputs for each function.
    deliberate = {}
    jobs = []
    total = 0

    for plan in plans:
        func = plan["func"]
        deliberate[func.qualname] = _deliberate_lines(func)
        boundary = _boundary_candidates(func, plan, counter)
        scale1 = _scale_candidates(func, plan, SMALL_N, counter) if func.facts.has_work else []
        scale2 = _scale_candidates(func, plan, BIG_N, counter) if func.facts.has_work else []
        memory = _memory_candidate(func, plan, counter) if func.facts.memory_line else None
        jobs.append({"plan": plan, "boundary": boundary, "scale1": scale1, "scale2": scale2, "memory": memory})
        total += 1 + len(boundary) + len(scale1) + len(scale2) + (1 if memory else 0)

    emit({"event": "plan", "total": total})
    state = {"done": 0}

    def tick(_i=None, _result=None, amount=1):
        state["done"] = min(total, state["done"] + amount)
        emit({"event": "progress", "done": state["done"], "total": total})

    findings = []
    tried = 0

    for job in jobs:
        func = job["plan"]["func"]
        facts = func.facts
        batch = job["boundary"] + job["scale1"] + ([job["memory"]] if job["memory"] else [])
        state["done"] += 1  # the ordinary input already ran in step 1
        emit({"event": "progress", "done": state["done"], "total": total})
        tried += 1
        results, error = run_batch(path, func, [_wire(func, c) for c in batch], deadline, on_result=tick)
        tried += len(results)
        scale2_results = {}

        slow1 = _scale_stats(job["scale1"], results)

        if job["scale2"] and slow1 and slow1["worst"] < SLOW_SECONDS and time.monotonic() < deadline:
            scale2_results, _ = run_batch(path, func, [_wire(func, c) for c in job["scale2"]], deadline, on_result=tick)
            tried += len(scale2_results)
        elif job["scale2"]:
            tick(amount=len(job["scale2"]))

        findings.extend(_crash_findings(func, job, results, deliberate[func.qualname]))
        findings.extend(_slow_findings(func, facts, job, results, scale2_results, slow1))
        findings.extend(_memory_findings(func, facts, job, results))

    order = {"crash": 0, "slow": 1, "memory": 2}
    findings.sort(key=lambda item: order[item["kind"]])
    shown = findings[:MAX_FINDINGS]

    return {
        "status": "success",
        "file": path.name,
        "functions_checked": len(plans),
        "inputs_tried": tried,
        "findings": shown,
        "more_findings": max(0, len(findings) - len(shown)),
        "not_run": not_run,
        "load_error": None,
        "seconds": round(time.monotonic() - started, 1),
        "limitation": "This is the worst we found in the inputs we tried. It is not a proven worst case.",
    }


def _call_list(func, args):
    """[(name, spec, positional_only)] in call order."""
    return [
        [p["name"], args[p["name"]], p["positional_only"]]
        for p in func.params if p["name"] in args
    ]


def _wire(func, cand):
    return {
        "i": cand["i"], "call": _call_list(func, cand["args"]), "reps": cand.get("reps", 1),
        "timeout": cand.get("timeout", PER_INPUT_TIMEOUT), "memory": cand.get("memory", False),
    }


def _boundary_candidates(func, plan, counter):
    typical = plan["typical"]
    types = plan["types"]
    has_list = any(kind == "list" for kind, _ in types.values())
    found = []

    def add(label, param, spec, extra=None):
        args = dict(typical)
        args[param] = spec
        found.append({
            "i": next(counter), "args": args, "param": param, "label": label,
            "reps": 1, "timeout": PER_INPUT_TIMEOUT, **(extra or {}),
        })

    for param, (kind, element) in types.items():
        if kind == "list":
            add("an empty list", param, _lit([]))
            add("a list with one item", param, _lit(["a"] if element == "str" else [7]))
        elif kind == "number":
            add("0", param, _lit(0))
            add("a negative number", param, _lit(-1))

            if has_list and func.facts.has_search:
                add("a value that is not in the list", param, _lit(99999))
        elif kind == "text":
            add("empty text", param, _lit(""))
            add("text that is only a space", param, _lit(" "))
        elif kind == "dict":
            add("an empty dictionary", param, _lit({}))

    found.sort(key=lambda c: ORDER.index(c["label"]) if c["label"] in ORDER else 99)

    return found


def _scalable(plan):
    return [(p, kt) for p, kt in plan["types"].items() if kt[0] in ("list", "text", "dict")]


def _scale_candidates(func, plan, n, counter):
    targets = _scalable(plan)

    if not targets:
        return []

    main_kind, main_element = targets[0][1]
    found = []

    for pattern in patterns_for(main_kind, main_element):
        args = dict(plan["typical"])

        for param, (kind, element) in targets:
            args[param] = _gen(kind, element, n, pattern if kind == main_kind else "random")

        found.append({
            "i": next(counter), "args": args, "pattern": pattern, "kind": main_kind,
            "element": main_element, "n": n, "reps": 3, "timeout": PER_INPUT_TIMEOUT,
        })

    return found


def _memory_candidate(func, plan, counter):
    targets = _scalable(plan)

    if not targets:
        return None

    main_kind, main_element = targets[0][1]
    args = dict(plan["typical"])
    size = MEMORY_N if main_kind != "text" else MEMORY_N * 10

    for param, (kind, element) in targets:
        args[param] = _gen(kind, element, size, "random")

    return {
        "i": next(counter), "args": args, "kind": main_kind, "n": size, "memory": True,
        "reps": 1, "timeout": MEMORY_TIMEOUT,
    }


def _scale_stats(candidates, results):
    timed = []
    timeouts = []

    for cand in candidates:
        result = results.get(cand["i"])

        if result is None:
            continue

        if result.get("timeout"):
            timeouts.append(cand)
        elif result.get("ok"):
            timed.append((result["seconds"], cand))

    if not timed and not timeouts:
        return None

    worst = max(timed, key=lambda t: t[0]) if timed else None
    best = min(timed, key=lambda t: t[0]) if timed else None

    return {
        "worst": worst[0] if worst else float("inf"),
        "worst_cand": worst[1] if worst else None,
        "best": best[0] if best else 0,
        "best_cand": best[1] if best else None,
        "timeouts": timeouts,
        "count": len(timed),
    }


def _crash_findings(func, job, results, deliberate):
    found = {}
    stuck = None

    for cand in job["boundary"]:
        result = results.get(cand["i"])

        if not result or result.get("ok"):
            continue

        if result.get("timeout"):
            stuck = stuck or cand
            continue

        if result.get("died"):
            key = ("died", None)
            found.setdefault(key, (cand, result))
            continue

        exc = result.get("exc") or "Error"

        if exc in ("SystemExit", "KeyboardInterrupt", "GeneratorExit"):
            continue

        line = result.get("line")

        if result.get("innermost_user") and line in deliberate:
            continue  # the function raises this on purpose

        if exc == "AssertionError" and line in deliberate:
            continue

        found.setdefault((exc, line), (cand, result))

    findings = []

    for (exc, line), (cand, result) in list(found.items())[:3]:
        label = cand["label"]
        param = cand["param"]
        phrase = {
            "0": f"{param} = 0", "a negative number": f"a negative {param}",
        }.get(label, label)
        source_line = _line_source(func, line)

        if exc == "died":
            what = "The Python process stopped without an error message. It may have run out of memory."
            technical_error = "process ended unexpectedly"
        else:
            what = f"It stopped with an error: **{_plain_error(exc, result.get('msg'))}**" + (f" (line {line})." if line else ".")
            technical_error = f"{exc}: {result.get('msg', '')}".strip(": ")

        why, fix = _crash_reason(exc, label, param, source_line)
        title_word = "breaks on" if not phrase.startswith(f"{param} =") else "breaks when"

        findings.append({
            "kind": "crash", "tag": "Crash", "function": func.qualname,
            "title": f"{func.qualname}() {title_word} {phrase}",
            "tried": _tried_text(label, param),
            "tried_code": call_text(func, cand["args"]),
            "happened": what,
            "why": why,
            "fix": fix,
            "technical": [
                ["Error", technical_error],
                ["Line", f"{line}: {source_line}" if line else "unknown"],
            ],
        })

    if stuck is not None and not found:
        findings.append({
            "kind": "slow", "tag": "Slow", "function": func.qualname,
            "title": f"{func.qualname}() gets stuck on {stuck['label']}",
            "tried": _tried_text(stuck["label"], stuck["param"]),
            "tried_code": call_text(func, stuck["args"]),
            "happened": f"It did not finish within **{PER_INPUT_TIMEOUT} seconds**, so we stopped it.",
            "why": "It may be looping forever on this input, or it may just be very slow.",
            "fix": "Check what the loops do when the input is empty or has no items to work on.",
            "technical": [["Limit", f"{PER_INPUT_TIMEOUT} s per input"]],
        })

    return findings


def _tried_text(label, param):
    if label == "an empty list":
        return "A list with nothing inside."

    if label == "a list with one item":
        return "A list with just one item."

    if label == "0":
        return f"The number 0 for **{param}**."

    if label == "a negative number":
        return f"A negative number for **{param}**."

    if label == "empty text":
        return "Text with nothing in it."

    if label == "text that is only a space":
        return "Text that is just a space."

    if label == "an empty dictionary":
        return "A dictionary with nothing inside."

    return "A value that is not in the list."


def _crash_reason(exc, label, param, line_text):
    if exc == "ZeroDivisionError":
        if "len(" in line_text:
            return (f"The code divides by the length of the list, and an empty list has length 0."
                    if label == "an empty list" else
                    "The code divides by a length, and here that length is 0.",
                    "Return 0, or show a clear message, when there is nothing to divide by.")

        return (f"The code divides by **{param}**, and zero cannot be divided into.",
                f"Check that **{param}** is not 0 before dividing, and decide what should happen if it is.")

    if exc == "IndexError":
        return (f"The code reads an item by its position, but there is no item at that position here.",
                "Check how many items there are before reading one by position.")

    if exc == "KeyError":
        return ("The code looks up a key that is not in the dictionary.",
                "Check that the key exists first, or read it with .get() and a default.")

    if exc == "ValueError" and label == "an empty list":
        return ("A built-in such as max() or min() needs at least one item, and the list had none.",
                "Check that the list is not empty, or give max() and min() a default.")

    if exc == "ValueError" and label == "a value that is not in the list":
        return ("The code searches a list for a value that is not in it, and that raises an error.",
                "Check that the value is in the list first, or handle the case where it is missing.")

    if exc in ("TypeError", "AttributeError"):
        return ("The code used a value in a way it does not support for this input.",
                "Check what the code does with this kind of input, and handle it.")

    return ("The code did not handle this input, and it stopped with an error.",
            "Decide what this input should do, and handle it before the line that fails.")


def _slow_findings(func, facts, job, results, results2, stage1):
    candidates, outcome, size = job["scale1"], results, SMALL_N

    if results2 and any(r.get("ok") or r.get("timeout") for r in results2.values()):
        candidates, outcome, size = job["scale2"], results2, BIG_N

    stats = _scale_stats(candidates, outcome)

    if not stats:
        return []

    why, fix = facts.slow_reason()
    kind = candidates[0]["kind"]
    unit = UNIT_WORDS.get(kind, "items")

    if stats["timeouts"]:
        cand = stats["timeouts"][0]
        word = PATTERN_WORDS.get((cand["kind"], cand["pattern"]), cand["pattern"])

        return [{
            "kind": "slow", "tag": "Slow", "function": func.qualname,
            "title": f"{func.qualname}() is far too slow on bigger inputs",
            "tried": f"{_count(cand['n'])} {unit}: {word}.",
            "tried_code": call_text(func, cand["args"]),
            "happened": f"It did not finish within **{PER_INPUT_TIMEOUT} seconds**, so we stopped it.",
            "why": why, "fix": fix,
            "technical": [["Limit", f"{PER_INPUT_TIMEOUT} s per input"], ["Input size", _count(cand["n"])]],
        }]

    worst, best = stats["worst"], stats["best"]
    ratio = worst / best if best > 0 else 0
    flagged = (worst >= SLOW_SECONDS and ratio >= SLOW_RATIO) or worst >= VERY_SLOW_SECONDS \
        or (size == SMALL_N and worst >= SLOW_SECONDS)

    if not flagged:
        return []

    cand = stats["worst_cand"]
    word = PATTERN_WORDS.get((cand["kind"], cand["pattern"]), cand["pattern"])
    best_cand = stats["best_cand"]
    best_word = PATTERN_WORDS.get((best_cand["kind"], best_cand["pattern"]), best_cand["pattern"])

    if ratio >= SLOW_RATIO and best_cand is not cand:
        happened = (f"It took **{_fmt_time(worst)}**. With {best_word} it took **{_fmt_time(best)}**, "
                    f"so about **{round(ratio)} times** slower.")
        title = f"{func.qualname}() slows down on {word}"
    else:
        happened = f"It took **{_fmt_time(worst)}** for {_count(cand['n'])} {unit}."
        title = f"{func.qualname}() is slow on bigger inputs"

    return [{
        "kind": "slow", "tag": "Slow", "function": func.qualname, "title": title,
        "tried": f"{_count(cand['n'])} {unit}: {word}.",
        "tried_code": call_text(func, cand["args"]),
        "happened": happened, "why": why, "fix": fix,
        "technical": [
            ["Median of 3 runs", _fmt_time(worst)],
            ["Fastest pattern tried", f"{best_word}: {_fmt_time(best)}"],
            ["Input size", _count(cand["n"])],
        ],
    }]


def _memory_findings(func, facts, job, results):
    cand = job["memory"]
    result = results.get(cand["i"]) if cand else None

    if not result:
        return []

    unit = UNIT_WORDS.get(cand["kind"], "items")
    exceeded = result.get("exc") == "MemoryError"
    peak = result.get("peak")

    if not exceeded and not (result.get("ok") and peak is not None and peak >= MEMORY_LIMIT_BYTES):
        return []

    what = (f"It ran out of memory with {_count(cand['n'])} {unit}." if exceeded
            else f"It used about **{peak / 1048576:.0f} MB** at its peak with {_count(cand['n'])} {unit}.")

    return [{
        "kind": "memory", "tag": "Memory", "function": func.qualname,
        "title": f"{func.qualname}() uses a lot of memory on big inputs",
        "tried": f"{_count(cand['n'])} {unit} of random data.",
        "tried_code": call_text(func, cand["args"]),
        "happened": what,
        "why": f"Line {facts.memory_line} {facts.memory_what}.",
        "fix": "Handle one item at a time instead of building new lists, for example with a generator.",
        "technical": [["Peak memory", f"{(peak or 0) / 1048576:.1f} MB"], ["Input size", _count(cand["n"])]],
    }]


def list_functions(file_path):
    path = Path(file_path).resolve()
    source = path.read_text(encoding="utf-8", errors="replace")

    try:
        tree = ast.parse(source)
    except SyntaxError as error:
        return {
            "status": "success", "file": path.name, "functions": [], "runnable": 0,
            "syntax_error": f"Python cannot read this file: {error.msg} (line {error.lineno}).",
        }

    lines = source.splitlines()
    funcs = collect_functions(tree, lines, path.stem.startswith("test_") or path.stem.endswith("_test"))
    items = []

    for func in funcs:
        reason = skip_reason(func)
        items.append({"name": func.qualname, "line": func.line, "ok": reason is None, "reason": reason})

    return {
        "status": "success", "file": path.name, "functions": items,
        "runnable": sum(1 for item in items if item["ok"]),
    }


# --------------------------------------------------------------------------
# The child process: runs the inputs one by one and reports each result
# --------------------------------------------------------------------------


def _child_main():
    import copy
    import gc
    import importlib
    import importlib.util
    import inspect
    import random
    import statistics
    import traceback
    import tracemalloc

    real_out = sys.stdout
    request = json.loads(sys.stdin.readline())
    sys.stdin = open(os.devnull, "r")
    sys.stdout = open(os.devnull, "w")
    sys.stderr = open(os.devnull, "w")

    def emit(obj):
        real_out.write(json.dumps(obj) + "\n")
        real_out.flush()

    try:
        import resource

        limit = 2 * 1024 * 1024 * 1024
        resource.setrlimit(resource.RLIMIT_AS, (limit, limit))
    except (ImportError, ValueError, OSError):
        pass

    target = Path(request["file"]).resolve()
    user_file = os.path.realpath(str(target))

    try:
        folder = target.parent
        parts = [target.stem]

        while (folder / "__init__.py").exists():
            parts.insert(0, folder.name)
            folder = folder.parent

        sys.path.insert(0, str(folder))
        sys.setrecursionlimit(3000)

        if len(parts) > 1:
            module = importlib.import_module(".".join(parts))
        else:
            spec = importlib.util.spec_from_file_location(target.stem, str(target))
            module = importlib.util.module_from_spec(spec)
            sys.modules[target.stem] = module
            spec.loader.exec_module(module)

        owner = request.get("owner")
        fn = getattr(getattr(module, owner)() if owner else module, request["name"]) if owner \
            else getattr(module, request["name"])
    except BaseException as error:  # the user's file may raise anything while loading
        emit({"event": "load_error", "message": f"{type(error).__name__}: {error}"[:300]})
        return

    emit({"event": "loaded"})

    def build(spec, rng):
        if "lit" in spec:
            return copy.deepcopy(spec["lit"])

        kind, n, pattern, element = spec["gen"], spec["n"], spec["pattern"], spec.get("element")

        if kind == "list":
            if element == "str":
                words = [f"w{rng.randint(0, n)}" for _ in range(n)]
                base = {"random": words, "sorted": sorted(words), "reverse": sorted(words, reverse=True),
                        "all_equal": ["a"] * n, "few_unique": [rng.choice("abcde") for _ in range(n)]}
                return list(base.get(pattern, words))

            if pattern == "sorted":
                return list(range(n))

            if pattern == "reverse":
                return list(range(n, 0, -1))

            if pattern == "all_equal":
                return [7] * n

            if pattern == "few_unique":
                return [rng.randint(0, 9) for _ in range(n)]

            if pattern == "zigzag":
                return [i if i % 2 == 0 else n - i for i in range(n)]

            return [rng.randint(0, n) for _ in range(n)]

        if kind == "text":
            if pattern == "same":
                return "a" * n

            if pattern == "repeat":
                return ("ab" * n)[:n]

            return "".join(rng.choice("abcdefghij ") for _ in range(n))

        if kind == "dict":
            return {f"k{i}": i for i in range(n)}

        return 0

    def run_once(cand, measure_memory):
        rng = random.Random(12345)
        positional, keywords = [], {}

        for name, spec, positional_only in cand["call"]:
            value = build(spec, rng)

            if positional_only:
                positional.append(value)
            else:
                keywords[name] = value

        gc.collect()

        if measure_memory:
            tracemalloc.start()

        began = time.perf_counter()

        try:
            result = fn(*positional, **keywords)

            if inspect.isgenerator(result):
                for _ in itertools.islice(result, 100000):
                    pass
        finally:
            elapsed = time.perf_counter() - began
            peak = tracemalloc.get_traced_memory()[1] if measure_memory else None

            if measure_memory:
                tracemalloc.stop()

        return elapsed, peak

    for cand in request["candidates"]:
        emit({"event": "start", "i": cand["i"]})

        try:
            samples = []
            peak = None
            reps = cand.get("reps", 1)

            for repeat in range(reps):
                elapsed, peak_now = run_once(cand, cand.get("memory", False) and repeat == 0)
                samples.append(elapsed)
                peak = peak_now if peak_now is not None else peak

                if elapsed > 0.3:
                    break

            emit({"event": "result", "i": cand["i"], "ok": True,
                  "seconds": statistics.median(samples), "peak": peak})

            if request.get("stop_after_ok"):
                return
        except BaseException as error:  # whatever the user's code raises is the result
            frames = traceback.extract_tb(error.__traceback__)
            mine = [f for f in frames if os.path.realpath(f.filename) == user_file]
            emit({
                "event": "result", "i": cand["i"], "ok": False, "exc": type(error).__name__,
                "msg": str(error)[:300],
                "line": mine[-1].lineno if mine else None,
                "innermost_user": bool(frames) and os.path.realpath(frames[-1].filename) == user_file,
            })


if __name__ == "__main__" and "--child" in sys.argv:
    _child_main()
