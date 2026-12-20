"""CodeScale AI: support for Suggest Tests, Benchmark and Run Tests on ANY target.

The main engine is built around functions. This module covers everything
else, so that no file or folder is ever silently skipped:

  suggest_module  test ideas for a file that has no functions (top-level
                  code, constants, simple classes, scripts), read from the
                  code itself. Nothing is invented and nothing is run.
  bench_module    time one run of a whole file (a script) when there is no
                  function to time. Runs in a separate process.
  tests_discover  find the tests that check a file, or every test inside a
                  folder, with real counts from pytest.
  run_tests       discover + run in one step (used by the command palette).

Protocol: one JSON object on stdin, one JSON object on stdout. Errors come
back as {"status": "error", "error": "..."}.

Run it as:  python -m analyzer.targets_cli
"""

from __future__ import annotations

import ast
import json
import os
import re
import statistics
import subprocess
import sys
import tempfile
from pathlib import Path

try:  # normal use: part of the analyzer package
    from analyzer import test_runner
except ImportError:  # running the file on its own
    import test_runner  # type: ignore

SKIP_DIRS = set(test_runner.SKIP_DIRS)
MAX_SOURCE_BYTES = 2_000_000


# ---------------------------------------------------------------------------
# Small helpers
# ---------------------------------------------------------------------------


def _read_source(path: Path) -> str:
    if path.stat().st_size > MAX_SOURCE_BYTES:
        raise ValueError(f"{path.name} is too large to read ({path.stat().st_size // 1024} KB).")

    return path.read_text(encoding="utf-8", errors="replace")


def _relative(path: Path, root: Path | None) -> str:
    try:
        return str(path.resolve().relative_to(Path(root).resolve())).replace("\\", "/")
    except (ValueError, TypeError):
        return path.name


def _identifier(text: str) -> str:
    cleaned = re.sub(r"\W+", "_", text).strip("_")

    if not cleaned or cleaned[0].isdigit():
        cleaned = "_" + cleaned

    return cleaned


def _module_name(path: Path, root: Path) -> tuple[str, bool]:
    """Dotted import name of the file, and whether it is a safe import name."""
    dotted = test_runner._dotted(path, root)
    parts = dotted.split(".") if dotted else [path.stem]
    safe = all(part.isidentifier() for part in parts)

    return (dotted if safe else path.stem), safe


def _line_range(nodes) -> str:
    first = min(getattr(node, "lineno", 1) for node in nodes)
    last = max(getattr(node, "end_lineno", getattr(node, "lineno", 1)) for node in nodes)

    return f"line {first}" if first == last else f"lines {first} to {last}"


def _a(word: str) -> str:
    return ("an " if word[:1].lower() in "aeiou" else "a ") + word


def _is_docstring(node: ast.stmt) -> bool:
    return (
        isinstance(node, ast.Expr)
        and isinstance(node.value, ast.Constant)
        and isinstance(node.value.value, str)
    )


def _is_main_guard(node: ast.stmt) -> bool:
    if not isinstance(node, ast.If) or not isinstance(node.test, ast.Compare):
        return False

    test = node.test
    names = [test.left, *test.comparators]
    has_name = any(isinstance(item, ast.Name) and item.id == "__name__" for item in names)
    has_main = any(
        isinstance(item, ast.Constant) and item.value == "__main__" for item in names
    )

    return has_name and has_main


def _dotted_call_name(call: ast.Call) -> str:
    func = call.func
    parts = []

    while isinstance(func, ast.Attribute):
        parts.append(func.attr)
        func = func.value

    if isinstance(func, ast.Name):
        parts.append(func.id)

    return ".".join(reversed(parts))


def _walk_with_parents(statements):
    """Walk statements, but do not go inside function or class bodies."""
    stack = [(statement, None) for statement in statements]

    while stack:
        node, parent = stack.pop()
        yield node, parent

        for child in ast.iter_child_nodes(node):
            if isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Lambda)):
                continue

            stack.append((child, node))


def _inside_try(node, parents) -> bool:
    current = node

    while current is not None:
        current = parents.get(id(current))

        if isinstance(current, ast.Try):
            return True

    return False


def _literal_type(value: ast.expr) -> tuple[str, bool] | None:
    """(type name, is non-empty) for a plain literal, else None."""
    if isinstance(value, ast.Constant):
        if value.value is None:
            return None

        return type(value.value).__name__, True

    if isinstance(value, ast.Dict):
        return "dict", bool(value.keys)

    if isinstance(value, ast.List):
        return "list", bool(value.elts)

    if isinstance(value, ast.Tuple):
        return "tuple", bool(value.elts)

    if isinstance(value, ast.Set):
        return "set", bool(value.elts)

    return None


# ---------------------------------------------------------------------------
# Suggest Tests for code that has no functions
# ---------------------------------------------------------------------------


def _empty_result(rel: str, message: str, state: str, coverage=None) -> dict:
    return {
        "status": "success",
        "file": rel,
        "module_level": True,
        "state": state,
        "message": message,
        "functions": [],
        "suggested": 0,
        "covered": 0,
        "missing": 0,
        "coverage_status": (coverage or {}).get("status", "unknown"),
        "coverage_reason": (coverage or {}).get("reason", ""),
        "limitation": "Nothing was run. These notes come from reading the file.",
    }


def _coverage_for(path: Path, root: Path) -> dict:
    """Is any test file connected to this file? Only claim what we can know."""
    try:
        tests = test_runner.find_test_files(root)
        matched = test_runner.tests_for_file(path, root, tests)
    except Exception as error:  # noqa: BLE001 - never block suggestions
        return {"status": "unknown", "reason": f"Could not look for test files: {error}", "files": []}

    if not matched:
        return {
            "status": "available",
            "reason": "No test file in this project is named after this file or imports it.",
            "files": [],
        }

    names = ", ".join(_relative(item, root) for item in matched[:3])

    return {
        "status": "unknown",
        "reason": (
            f"Test files exist for this file ({names}), but CodeScale cannot tell "
            "which top-level behaviours they check."
        ),
        "files": [_relative(item, root) for item in matched],
    }


def suggest_module(file: str, root: str | None = None, engine_error: str | None = None) -> dict:
    path = Path(file).resolve()

    if not path.is_file():
        raise FileNotFoundError(f"File not found: {path}")

    root_path = Path(root).resolve() if root else test_runner.find_root(path)
    rel = _relative(path, root_path)
    coverage = _coverage_for(path, root_path)
    source = _read_source(path)

    try:
        tree = ast.parse(source)
    except SyntaxError as error:
        where = f" on line {error.lineno}" if error.lineno else ""
        return _empty_result(
            rel,
            f"Python cannot read {path.name}{where}: {error.msg}. "
            "Fix this first, then ask for test ideas again.",
            "syntax_error",
            coverage,
        )
    except ValueError as error:
        return _empty_result(rel, f"{path.name} could not be read: {error}", "unreadable", coverage)

    body = [
        node for node in tree.body
        if not _is_docstring(node) and not isinstance(node, (ast.Import, ast.ImportFrom, ast.Pass))
    ]

    if not body:
        return _empty_result(
            rel,
            f"{path.name} has no code to test yet. It is empty or holds only comments, "
            "a docstring or imports.",
            "empty",
            coverage,
        )

    module, safe_import = _module_name(path, root_path)
    stem = _identifier(path.stem)
    importer = "import importlib\n\n    module = importlib.import_module(\"%s\")" % module

    functions_here = [n for n in body if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))]
    classes = [n for n in body if isinstance(n, ast.ClassDef)]
    main_guards = [n for n in body if _is_main_guard(n)]
    data_nodes: list[tuple[str, ast.stmt, str, bool]] = []
    executable: list[ast.stmt] = []

    for node in body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)) or _is_main_guard(node):
            continue

        if isinstance(node, (ast.Assign, ast.AnnAssign)):
            value = node.value
            targets = node.targets if isinstance(node, ast.Assign) else [node.target]
            literal = _literal_type(value) if value is not None else None

            if literal and all(isinstance(t, ast.Name) for t in targets):
                for target in targets:
                    data_nodes.append((target.id, node, literal[0], literal[1]))

                continue

        executable.append(node)

    # Everything that runs at import time, including inside the main guard.
    run_nodes = executable + [n for guard in main_guards for n in guard.body]
    parents: dict[int, ast.AST] = {}
    seen_nodes: list[ast.AST] = []

    for top in run_nodes:
        parents[id(top)] = None  # type: ignore[assignment]

        for node, parent in _walk_with_parents([top]):
            if parent is not None:
                parents[id(node)] = parent

            seen_nodes.append(node)

    suggestions: list[dict] = []
    issues: list[dict] = []

    def add(category, name, code, reason, basis, may_crash=False):
        suggestions.append({
            "category": category,
            "name": name,
            "test": code,
            "reason": reason,
            "basis": basis,
            "covered": False,
            "may_crash": may_crash,
            "coverage": coverage["status"],
        })

    # 1. The file loads at all.
    unconditional_exit = any(
        isinstance(n, ast.Expr) and isinstance(n.value, ast.Call)
        and _dotted_call_name(n.value) in ("sys.exit", "exit", "quit")
        for n in executable
    )

    if unconditional_exit:
        add(
            "Import behaviour",
            f"{stem}_exits_when_imported",
            f"import importlib\n\nimport pytest\n\n\ndef test_{stem}_exits_when_imported():\n"
            f"    with pytest.raises(SystemExit):\n"
            f"        importlib.import_module(\"{module}\")",
            f"{path.name} calls exit as soon as it is loaded ({_line_range(executable)}), "
            "so importing it ends the program.",
            "Seen in the code",
        )
    elif any(
        isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id == "input"
        for node in seen_nodes
    ):
        pass  # a plain import would wait for typing; the typed-input test below loads the file instead
    else:
        if executable:
            why = (
                f"{_line_range(executable)} run as soon as the file is imported, "
                "so a mistake there breaks everything that uses it."
            )
        else:
            why = "The file defines values and classes when it loads. Importing it shows it loads."

        add(
            "Loads cleanly",
            f"{stem}_imports_cleanly",
            f"def test_{stem}_imports_cleanly():\n    {importer}\n    assert module is not None",
            why,
            "Seen in the code",
        )

    # 2. Script entry point.
    if main_guards:
        guard = main_guards[0]
        script = _relative(path, root_path)
        add(
            "Runs as a script",
            f"{stem}_runs_as_script",
            f"def test_{stem}_runs_as_script():\n    import runpy\n\n"
            f"    # Change the path if this test file lives somewhere else.\n"
            f"    runpy.run_path(r\"{script}\", run_name=\"__main__\")",
            f"The block at line {guard.lineno} only runs when the file is started directly, "
            "so importing it never tests that part.",
            "Seen in the code",
        )

    # 3. Typed input.
    input_calls = [
        node for node in seen_nodes
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id == "input"
    ]

    if input_calls:
        first = input_calls[0]
        add(
            "Typed input",
            f"{stem}_with_typed_input",
            f"def test_{stem}_with_typed_input(monkeypatch):\n    import runpy\n\n"
            f"    monkeypatch.setattr(\"builtins.input\", lambda *args: \"1\")  # try the values you care about\n"
            f"    runpy.run_path(r\"{_relative(path, root_path)}\", run_name=\"__main__\")",
            f"The code asks the user to type something (line {first.lineno}). "
            "A test has to supply that text instead of waiting for a person.",
            "Seen in the code",
        )

        for call in input_calls:
            parent = parents.get(id(call))
            converts = (
                isinstance(parent, ast.Call) and isinstance(parent.func, ast.Name)
                and parent.func.id in ("int", "float")
            )

            if converts and not _inside_try(call, parents):
                kind = parent.func.id  # type: ignore[union-attr]
                issues.append({
                    "title": f"{kind}(input()) can crash on line {call.lineno}",
                    "explanation": (
                        f"If the user types text that is not a number, {kind}() raises ValueError "
                        "and nothing catches it. (Found by reading the code.)"
                    ),
                    "evidence": "static",
                })
                add(
                    "Bad typed input",
                    f"{stem}_rejects_non_number",
                    f"import pytest\n\n\ndef test_{stem}_rejects_non_number(monkeypatch):\n    import runpy\n\n"
                    f"    monkeypatch.setattr(\"builtins.input\", lambda *args: \"abc\")\n"
                    f"    with pytest.raises(ValueError):\n"
                    f"        runpy.run_path(r\"{_relative(path, root_path)}\", run_name=\"__main__\")",
                    f"Line {call.lineno} turns typed text into a number without a safety net.",
                    "Possible edge case",
                    may_crash=True,
                )
                break

    # 4. Command line arguments.
    uses_argv = any(
        isinstance(node, ast.Attribute) and node.attr == "argv"
        and isinstance(node.value, ast.Name) and node.value.id == "sys"
        for node in seen_nodes
    ) or any(
        isinstance(node, ast.Call) and _dotted_call_name(node).endswith("parse_args")
        for node in seen_nodes
    )

    if uses_argv:
        add(
            "Command line arguments",
            f"{stem}_with_arguments",
            f"def test_{stem}_with_arguments(monkeypatch):\n    import runpy\n    import sys\n\n"
            f"    monkeypatch.setattr(sys, \"argv\", [\"{path.name}\"])  # add the arguments you want to try\n"
            f"    runpy.run_path(r\"{_relative(path, root_path)}\", run_name=\"__main__\")",
            "The code reads command line arguments, so a test should set them on purpose.",
            "Seen in the code",
        )

    # 5. Files.
    for node in seen_nodes:
        if not (isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id == "open"):
            continue

        target = node.args[0] if node.args else None
        mode = "r"

        if len(node.args) > 1 and isinstance(node.args[1], ast.Constant):
            mode = str(node.args[1].value)

        for keyword in node.keywords:
            if keyword.arg == "mode" and isinstance(keyword.value, ast.Constant):
                mode = str(keyword.value.value)

        if "w" in mode or "a" in mode or "x" in mode:
            add(
                "Writes a file",
                f"{stem}_writes_in_temp_folder",
                f"def test_{stem}_writes_in_temp_folder(tmp_path, monkeypatch):\n    import runpy\n\n"
                f"    monkeypatch.chdir(tmp_path)  # keep the new file out of your project\n"
                f"    runpy.run_path(r\"{_relative(path, root_path)}\", run_name=\"__main__\")",
                f"Line {node.lineno} writes a file. Running the test in a temporary folder keeps your project clean.",
                "Seen in the code",
            )
        elif isinstance(target, ast.Constant) and isinstance(target.value, str) \
                and not _inside_try(node, parents):
            issues.append({
                "title": f"Reading \"{target.value}\" can crash on line {node.lineno}",
                "explanation": (
                    "If that file is missing, Python raises FileNotFoundError and nothing catches it. "
                    "(Found by reading the code.)"
                ),
                "evidence": "static",
            })
            add(
                "Missing file",
                f"{stem}_without_its_file",
                f"import pytest\n\n\ndef test_{stem}_without_its_file(tmp_path, monkeypatch):\n    import runpy\n\n"
                f"    monkeypatch.chdir(tmp_path)  # an empty folder, so the file is missing\n"
                f"    with pytest.raises(FileNotFoundError):\n"
                f"        runpy.run_path(r\"{_relative(path, root_path)}\", run_name=\"__main__\")",
                f"Line {node.lineno} opens \"{target.value}\" for reading.",
                "Possible edge case",
                may_crash=True,
            )

        break

    # 6. Division by something that could be zero.
    for node in seen_nodes:
        if isinstance(node, ast.BinOp) and isinstance(node.op, (ast.Div, ast.FloorDiv, ast.Mod)):
            right = node.right

            if isinstance(right, ast.Constant) and right.value not in (0, 0.0):
                continue

            if _inside_try(node, parents):
                continue

            issues.append({
                "title": f"Possible division by zero on line {node.lineno}",
                "explanation": (
                    "The right side of this division is not a fixed number. If it is ever 0, "
                    "Python raises ZeroDivisionError. (Possible issue, found by reading the code.)"
                ),
                "evidence": "static",
            })
            break

    # 7. Plain values.
    shown = data_nodes[:5]

    for name, node, type_name, non_empty in shown:
        extra = f"    assert len(module.{name}) > 0\n" if non_empty and type_name in ("list", "dict", "tuple", "set", "str") else ""
        add(
            "Value is set up",
            f"{stem}_{_identifier(name)}_is_{type_name}",
            f"def test_{stem}_{_identifier(name)}_is_{type_name}():\n    {importer}\n"
            f"    assert isinstance(module.{name}, {type_name})\n{extra}".rstrip(),
            f"{name} is set to {_a(type_name)} on line {node.lineno}. "
            "This guards against someone changing its type by accident.",
            "Seen in the code",
        )

    # 8. Classes that have no methods.
    for node in classes:
        methods = [n for n in node.body if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))]

        if methods:
            continue

        bases = [ast.unparse(base) for base in node.bases]
        decorators = [ast.unparse(item) for item in node.decorator_list]
        fields = [
            n for n in node.body
            if isinstance(n, ast.AnnAssign) and isinstance(n.target, ast.Name)
        ]

        if any(base.endswith("Enum") or base.endswith("IntEnum") or base.endswith("Flag") for base in bases):
            members = [
                n for n in node.body
                if isinstance(n, ast.Assign) and all(isinstance(t, ast.Name) for t in n.targets)
            ]
            add(
                "Class members",
                f"{stem}_{_identifier(node.name)}_members",
                f"def test_{stem}_{_identifier(node.name)}_members():\n    {importer}\n"
                f"    assert len(list(module.{node.name})) == {len(members)}",
                f"{node.name} lists {len(members)} members (line {node.lineno}). "
                "The test notices if one is added or removed by accident.",
                "Seen in the code",
            )
        elif any(item.split("(")[0].split(".")[-1] == "dataclass" for item in decorators):
            needs = [f for f in fields if f.value is None]

            if needs:
                names = ", ".join(f"{f.target.id}=..." for f in needs)  # type: ignore[union-attr]
                code = (
                    f"def test_{stem}_{_identifier(node.name)}_can_be_created():\n    {importer}\n"
                    f"    item = module.{node.name}({names})  # replace ... with real values\n"
                    f"    assert item is not None"
                )
                reason = f"{node.name} (line {node.lineno}) needs {len(needs)} value(s) to be created."
            else:
                code = (
                    f"def test_{stem}_{_identifier(node.name)}_can_be_created():\n    {importer}\n"
                    f"    assert module.{node.name}() is not None"
                )
                reason = f"{node.name} (line {node.lineno}) gives every field a default, so it can be created with no values."

            add("Class can be created", f"{stem}_{_identifier(node.name)}_can_be_created", code, reason, "Seen in the code")
        elif not bases or bases == ["object"]:
            add(
                "Class can be created",
                f"{stem}_{_identifier(node.name)}_can_be_created",
                f"def test_{stem}_{_identifier(node.name)}_can_be_created():\n    {importer}\n"
                f"    assert module.{node.name}() is not None",
                f"{node.name} (line {node.lineno}) has no methods, so it can be created with no values.",
                "Seen in the code",
            )

    if functions_here and engine_error:
        issues.append({
            "title": "The main test engine could not read this file",
            "explanation": (
                "These ideas come from a simpler reading of the file. "
                f"Reason given: {engine_error[:200]}"
            ),
            "evidence": "static",
        })

    for item in suggestions:
        item.pop("name", None)

    note = ""

    if len(data_nodes) > len(shown):
        note = f" {len(data_nodes) - len(shown)} more value(s) were not listed."

    label = "Top-level code"
    summary = {
        "function": f"{label} in {path.name}",
        "qualified_name": f"{rel}::<module>",
        "line": 1,
        "kind": "module",
        "suggested_count": len(suggestions),
        "covered_count": 0,
        "missing_count": len(suggestions),
        "suggestions": suggestions,
        "potential_issues": issues,
    }

    return {
        "status": "success",
        "file": rel,
        "module_level": True,
        "state": "ok",
        "message": (
            f"{path.name} has no functions, so these ideas are about the code that runs "
            f"when the file loads.{note}"
        ),
        "functions": [summary] if suggestions or issues else [],
        "suggested": len(suggestions),
        "covered": 0,
        "missing": len(suggestions),
        "coverage_status": coverage["status"],
        "coverage_reason": coverage["reason"],
        "limitation": (
            "Nothing was run. These ideas come from reading the file, and expected results "
            "are left for you to fill in."
        ),
    }


# ---------------------------------------------------------------------------
# Benchmark one run of a whole file
# ---------------------------------------------------------------------------

MODULE_RUNNER = r'''
import json, os, runpy, sys, time, tracemalloc, traceback

path = sys.argv[1]
os.chdir(os.path.dirname(path) or ".")
sys.path.insert(0, os.getcwd())
sys.argv = [path]

real_stdout, real_stderr = sys.stdout, sys.stderr
sink = open(os.devnull, "w")
sys.stdin = open(os.devnull, "r")
sys.stdout = sink
sys.stderr = sink

state = {"ok": True, "error": "", "exit_code": 0}
tracemalloc.start()
started = time.perf_counter()

try:
    runpy.run_path(path, run_name="__main__")
except SystemExit as stop:
    code = stop.code
    if code not in (None, 0):
        state = {"ok": False, "error": "The file ended with exit code %s." % (code,), "exit_code": 1}
except EOFError:
    state = {"ok": False, "error": "input() was called but nobody can type here.", "exit_code": 1, "waits_for_input": True}
except BaseException:
    state = {"ok": False, "error": traceback.format_exc()[-1200:], "exit_code": 1}

elapsed = time.perf_counter() - started
_, peak = tracemalloc.get_traced_memory()
tracemalloc.stop()

sys.stdout, sys.stderr = real_stdout, real_stderr
print(json.dumps(dict(state, seconds=elapsed, peak=peak)))
'''


def _one_run(path: Path, timeout: float) -> dict:
    try:
        done = subprocess.run(
            [sys.executable, "-c", MODULE_RUNNER, str(path)],
            capture_output=True, text=True, timeout=timeout, check=False,
            stdin=subprocess.DEVNULL, cwd=str(path.parent),
        )
    except subprocess.TimeoutExpired:
        return {"timed_out": True}

    try:
        return json.loads(done.stdout.strip().splitlines()[-1])
    except (ValueError, IndexError):
        detail = (done.stderr or done.stdout or "The process stopped without a report.").strip()
        return {"ok": False, "error": detail[-1200:], "seconds": 0, "peak": 0}


def bench_module(file: str, repeats: int = 3, timeout_seconds: float = 20) -> dict:
    path = Path(file).resolve()

    if not path.is_file() or path.suffix.lower() != ".py":
        raise FileNotFoundError(f"Python file not found: {path}")

    name = path.name
    base = {
        "status": "success",
        "function": name,
        "input_kind": "none",
        "whole_file": True,
    }

    runs: list[dict] = []

    for index in range(max(1, min(int(repeats), 5))):
        outcome = _one_run(path, float(timeout_seconds))

        if outcome.get("timed_out"):
            return dict(base, failed=True, friendly=(
                f"{name} did not finish within {int(timeout_seconds)} seconds. It may be waiting for "
                "someone to type, running a server, or looping forever, so it cannot be timed "
                "like a normal script."
            ), technical="Timed out.")

        if not outcome.get("ok", True):
            friendly = (
                f"{name} asks for typed input, so it cannot be timed on its own."
                if outcome.get("waits_for_input")
                else f"{name} stopped with an error before it finished, so there is no time to report."
            )
            return dict(base, failed=True, friendly=friendly, technical=outcome.get("error", ""))

        runs.append(outcome)

        # A slow file is measured once. More runs would only make you wait.
        if outcome["seconds"] > 2:
            break

    seconds = [item["seconds"] for item in runs]
    median = statistics.median(seconds)
    peak = max(item["peak"] for item in runs)

    if median < 0.1:
        level, word = 0, "Fast"
    elif median < 1:
        level, word = 1, "Good"
    elif median < 5:
        level, word = 2, "Slow"
    else:
        level, word = 3, "Very slow"

    return dict(
        base,
        failed=False,
        word=word,
        level=level,
        largest={"median_seconds": median, "label": "one run", "repeats": len(runs)},
        measurements=[{
            "label": "One run of the whole file",
            "median_seconds": median,
            "minimum_seconds": min(seconds),
            "maximum_seconds": max(seconds),
            "peak_memory_bytes": peak,
        }],
        growth_ratio=None,
        size_factor=None,
        peak_memory_bytes=peak,
        limitation=(
            "This file has no function to feed different amounts of data to, so CodeScale timed the "
            "whole file as a script, with anything it prints hidden. Results change a little from run to run."
        ),
    )


# ---------------------------------------------------------------------------
# Tests: discover and run
# ---------------------------------------------------------------------------


def tests_discover(file: str, root: str | None = None) -> dict:
    target = Path(file).resolve()

    if not target.exists():
        raise FileNotFoundError(f"Not found: {target}")

    return test_runner.discover(str(target), root)


def run_tests_for(path_text: str, timeout_seconds: float = 100) -> dict:
    """Find and run the tests for a file or folder. Shape used by the command palette."""
    target = Path(path_text).resolve()

    if not target.exists():
        raise FileNotFoundError(f"Not found: {target}")

    found = test_runner.discover(str(target), None)
    root = Path(found["root"])

    if not found["files"]:
        return {
            "status": "success",
            "no_tests": True,
            "target": target.name,
            "project_test_files": found.get("project_test_files", 0),
            "discovered": 0, "passed": 0, "failed": 0, "errors": 0, "skipped": 0,
            "failed_tests": [],
            "limitation": "Nothing was run.",
        }

    if not found["pytest"]:
        raise RuntimeError(
            "pytest is not installed in the Python that CodeScale uses. "
            "Install it with: uv add --dev pytest"
        )

    result = test_runner.run_tests(found["files"], root, timeout=int(timeout_seconds))

    if result.get("no_tests"):
        return dict(result, target=target.name, discovered=0, passed=0, failed=0, errors=0,
                    skipped=0, failed_tests=[], limitation="Nothing was run.")

    failed_tests = [
        {
            "test": f"{item.get('classname', '')}.{item.get('name', '')}".strip("."),
            "kind": item.get("tag") or item.get("kind") or "failed",
            "message": item.get("why") or "",
        }
        for item in result.get("problems", [])
    ]

    return {
        "status": "success",
        "target": target.name,
        "timed_out": bool(result.get("timed_out")),
        "discovered": result.get("total", 0),
        "passed": result.get("passed", 0),
        "failed": result.get("failed", 0),
        "errors": result.get("errors", 0),
        "skipped": result.get("skipped", 0),
        "failed_tests": failed_tests,
        "limitation": result.get("limitation", "Passing tests are good evidence, not proof."),
    }


# ---------------------------------------------------------------------------
# Command line entry
# ---------------------------------------------------------------------------


def handle(request: dict) -> dict:
    operation = request.get("operation")

    if operation == "suggest_module":
        return suggest_module(request["file"], request.get("root"), request.get("engine_error"))

    if operation == "bench_module":
        return bench_module(request["file"], request.get("repeats", 3), request.get("timeout_seconds", 20))

    if operation == "tests_discover":
        return tests_discover(request["file"], request.get("root"))

    if operation == "run_tests":
        return run_tests_for(request["path"], request.get("timeout_seconds", 100))

    raise ValueError(f"Unknown operation: {operation}")


def main() -> int:
    try:
        request = json.loads(sys.stdin.read() or "{}")
        print(json.dumps(handle(request)))
        return 0
    except Exception as error:  # noqa: BLE001 - always answer in JSON
        print(json.dumps({"status": "error", "error": str(error) or type(error).__name__}))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
