"""Find and run the user's tests, and explain the results in plain English.

Everything here is real: test counts come from pytest, results come from the
pytest report, and nothing is guessed. pytest also runs unittest-style tests,
so one runner covers both.

Strings returned for display use **double asterisks** around values. The
webview turns those into bold text without ever treating them as HTML.
"""

import ast
import importlib.util
import os
import queue
import re
import signal
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path
from xml.etree import ElementTree

SKIP_DIRS = {
    ".git", ".hg", ".svn", ".venv", "venv", "env", ".env", "node_modules",
    "__pycache__", ".tox", ".nox", ".mypy_cache", ".pytest_cache",
    ".ruff_cache", "site-packages", "build", "dist", ".idea", ".vscode",
    ".eggs",
}
ROOT_MARKERS = (
    "pyproject.toml", "pytest.ini", "setup.cfg", "tox.ini", "setup.py", ".git",
)
MAX_FILES = 2000
DEFAULT_TIMEOUT = 100

_STATUS = r"(PASSED|FAILED|ERROR|SKIPPED|XFAIL|XPASS)"
_PROGRESS_LINE = re.compile(r"^(\S.*?::\S.*?)\s+" + _STATUS + r"\b")
_FRAME_LINE = re.compile(r"^(?P<file>\S[^\n]*?):(?P<line>\d+): in (?P<func>\S+)\s*$")
_LOCATION_LINE = re.compile(r"^(?P<file>\S[^\n]*?):(?P<line>\d+): (?P<what>[A-Za-z_][\w.]*)\s*$")
_EXC_LINE = re.compile(r"^([A-Za-z_][\w.]*): ?(.*)$")


# --------------------------------------------------------------------------
# Finding the project and its tests
# --------------------------------------------------------------------------


def pytest_available():
    return importlib.util.find_spec("pytest") is not None


def find_root(file_path, hint=None):
    """The folder pytest should treat as the project root."""
    start = Path(file_path).resolve()
    start = start if start.is_dir() else start.parent

    if hint:
        hint_path = Path(hint).resolve()

        try:
            start.relative_to(hint_path)
            return hint_path
        except ValueError:
            pass

    for folder in [start, *start.parents]:
        if any((folder / marker).exists() for marker in ROOT_MARKERS):
            return folder

    return start


def find_test_files(root):
    found = []

    for folder, dirs, files in os.walk(root):
        dirs[:] = sorted(d for d in dirs if d not in SKIP_DIRS and not d.endswith(".egg-info"))

        for name in sorted(files):
            if not name.endswith(".py"):
                continue

            if name.startswith("test_") or name.endswith("_test.py"):
                found.append(Path(folder) / name)

                if len(found) >= MAX_FILES:
                    return found

    return found


def _base_name(node):
    if isinstance(node, ast.Name):
        return node.id

    if isinstance(node, ast.Attribute):
        return node.attr

    return ""


def parse_test_file(path):
    """Cheap static view of a test file: how many tests, and what it imports."""
    try:
        tree = ast.parse(Path(path).read_text(encoding="utf-8", errors="replace"))
    except (SyntaxError, ValueError, OSError):
        return {"count": 0, "imports": set(), "broken": True}

    imports = set()
    count = 0

    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                imports.add(alias.name)
        elif isinstance(node, ast.ImportFrom):
            base = ("." * node.level) + (node.module or "")
            imports.add(base)

            for alias in node.names:
                imports.add(base + "." + alias.name)

    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name.startswith("test"):
            count += 1
        elif isinstance(node, ast.ClassDef):
            is_unittest = any(_base_name(base) == "TestCase" for base in node.bases)

            if node.name.startswith("Test") or is_unittest:
                count += sum(
                    1 for item in node.body
                    if isinstance(item, (ast.FunctionDef, ast.AsyncFunctionDef))
                    and item.name.startswith("test")
                )

    return {"count": count, "imports": imports, "broken": False}


def _dotted(path, root):
    try:
        relative = Path(path).resolve().relative_to(root)
    except ValueError:
        return Path(path).stem

    parts = list(relative.with_suffix("").parts)

    if parts and parts[-1] == "__init__":
        parts.pop()

    return ".".join(parts)


def tests_for_file(target, root, test_files):
    """Test files that check `target`: the file itself, or ones that import it."""
    target = Path(target).resolve()
    stem = target.stem

    if stem.startswith("test_") or stem.endswith("_test"):
        return [target]

    dotted = _dotted(target, root)
    matches = []

    for test_file in test_files:
        name = test_file.stem

        if name in (f"test_{stem}", f"{stem}_test"):
            matches.append(test_file)
            continue

        for imported in parse_test_file(test_file)["imports"]:
            clean = imported.lstrip(".")

            if clean == dotted or clean == stem or clean.endswith("." + stem) \
                    or dotted.endswith("." + clean) and clean:
                matches.append(test_file)
                break

    return matches


def _relative(path, root):
    try:
        return str(Path(path).resolve().relative_to(root))
    except ValueError:
        return str(path)


def _python():
    return sys.executable or "python"


def _collect(files, root, timeout=60):
    """Ask pytest how many tests there really are. Returns (per_file, errors)."""
    command = [
        _python(), "-m", "pytest", "--collect-only", "-q",
        "-p", "no:cacheprovider", "--no-header", *[_relative(f, root) for f in files],
    ]

    try:
        done = subprocess.run(
            command, cwd=str(root), capture_output=True, text=True,
            timeout=timeout, check=False,
        )
    except (subprocess.TimeoutExpired, OSError):
        return None, 0

    per_file = {}
    errors = 0

    for line in done.stdout.splitlines():
        if "::" in line and not line.startswith((" ", "E ", "ERROR", "=")):
            per_file[line.split("::", 1)[0]] = per_file.get(line.split("::", 1)[0], 0) + 1
        elif line.startswith("ERROR"):
            errors += 1

    if not per_file and done.returncode not in (0, 5):
        errors = max(errors, 1)

    return per_file, errors


def _inside(path, folder):
    try:
        Path(path).resolve().relative_to(Path(folder).resolve())
        return True
    except ValueError:
        return False


def discover(file_path, root_hint=None):
    """Tests that check the target, with real counts from pytest.

    The target can be a Python file (the tests named after it or importing
    it), a test file, or a whole folder (every test file inside it).
    """
    target = Path(file_path).resolve()
    root = find_root(target, root_hint)
    available = pytest_available()
    all_tests = find_test_files(root)

    if target.is_dir():
        kind = "folder"
        matched = [item for item in all_tests if _inside(item, target)]
    else:
        kind = "file"
        matched = tests_for_file(target, root, all_tests)

    per_file = {}
    collect_errors = 0

    if matched and available:
        counted, collect_errors = _collect(matched, root)
        per_file = counted or {}

    if matched and not per_file:
        # pytest could not count (not installed, or the files fail to load):
        # fall back to reading the files.
        for item in matched:
            per_file[_relative(item, root)] = parse_test_file(item)["count"]

    return {
        "status": "success",
        "pytest": available,
        "root": str(root),
        "files": [_relative(item, root) for item in matched],
        "per_file": per_file,
        "count": sum(per_file.values()),
        "collect_errors": collect_errors,
        "project_test_files": len(all_tests),
        "kind": kind,
        "target": target.name,
    }


# --------------------------------------------------------------------------
# Running
# --------------------------------------------------------------------------


def _kill(process):
    try:
        if os.name == "posix":
            os.killpg(os.getpgid(process.pid), signal.SIGKILL)
        else:
            process.kill()
    except (OSError, ProcessLookupError):
        pass


def _humanize(name):
    name = re.sub(r"\[.*\]$", "", name or "")
    name = re.sub(r"^(test_?|Test)", "", name).strip("_")
    text = name.replace("_", " ").strip()

    return (text[:1].upper() + text[1:]) if text else (name or "Test")


def _clip(value, limit=90):
    value = str(value).strip()

    return value if len(value) <= limit else value[: limit - 1] + "…"


def _is_literal(source):
    try:
        ast.literal_eval(source)
        return True
    except (ValueError, SyntaxError):
        return False


def _split_compare(code_line):
    """For `assert x == "literal"` say which side is the literal."""
    try:
        tree = ast.parse(code_line.strip())
    except SyntaxError:
        return None

    if not tree.body or not isinstance(tree.body[0], ast.Assert):
        return None

    test = tree.body[0].test

    if not (isinstance(test, ast.Compare) and len(test.ops) == 1 and isinstance(test.ops[0], ast.Eq)):
        return None

    left = ast.get_source_segment(code_line.strip(), test.left) or ""
    right = ast.get_source_segment(code_line.strip(), test.comparators[0]) or ""
    left_literal, right_literal = _is_literal(left), _is_literal(right)

    if right_literal and not left_literal:
        return "right"

    if left_literal and not right_literal:
        return "left"

    return None


def _parse_block(text):
    """Frames, source lines and `E` lines out of a pytest --tb=short block."""
    frames = []
    e_lines = []
    lines = (text or "").splitlines()
    index = 0

    while index < len(lines):
        line = lines[index]
        frame = _FRAME_LINE.match(line)

        if frame:
            code = ""

            if index + 1 < len(lines) and not lines[index + 1].startswith("E "):
                code = lines[index + 1].strip()

            frames.append({
                "file": frame.group("file"),
                "line": int(frame.group("line")),
                "func": frame.group("func"),
                "code": code,
            })
        elif line.startswith("E "):
            e_lines.append(line[1:].strip())

        index += 1

    return frames, e_lines


def _first_exception(e_lines):
    for line in e_lines:
        if line.startswith("assert "):
            return "AssertionError", line

        match = _EXC_LINE.match(line)

        if match:
            return match.group(1).split(".")[-1], match.group(2)

    return "", e_lines[0] if e_lines else ""


EXCEPTION_FIX = {
    "IndexError": "Check that the list has enough items before reading an item by its position.",
    "KeyError": "Check that the key exists before you use it, or read it with .get().",
    "ZeroDivisionError": "Check for zero before you divide.",
    "TypeError": "A value was not the kind of thing the code expected. It is often None or the wrong type.",
    "AttributeError": "A value did not have the attribute the code used. It is often None.",
    "ValueError": "The code received a value it cannot work with. Check the values it gets.",
    "NameError": "A name is used before it exists. Check for a typo or a missing definition.",
    "RecursionError": "A function keeps calling itself. Make sure it has a way to stop.",
    "FileNotFoundError": "The test needs a file that is not there. Check the path.",
}


def _problem_from_case(case, node, kind_name, blocks):
    """Turn one failed/errored <testcase> into a plain-English problem."""
    text = node.text or ""
    message = node.get("message") or ""
    classname = case.get("classname") or ""
    name = case.get("name") or ""
    frames, e_lines = _parse_block(text)
    exc_type, exc_message = _first_exception(e_lines)

    if not exc_type and message:
        first = message.splitlines()[0]
        exc_type, exc_message = ("AssertionError", first) if first.startswith("assert") else _first_exception([first])

    joined = text + "\n" + message
    is_collection = (
        kind_name == "error" and (
            "ERROR collecting" in joined or not classname
            or name.endswith(".py") or "collection" in message.lower()
        )
    )

    problem = {
        "name": name,
        "classname": classname,
        "technical": [],
        "checks": None,
        "did": None,
        "why": "",
        "code": None,
        "fix": "",
    }

    last = frames[-1] if frames else None
    where = f"{last['file']}, line {last['line']}" if last else None

    if is_collection:
        if "SyntaxError" in joined or "IndentationError" in joined or exc_type in ("SyntaxError", "IndentationError"):
            kind, tag = "syntax", "Syntax error"
            problem["title"] = f"{_file_label(classname, name, text)} has a typo"
            problem["why"] = "Python cannot read this file. " + _clip(exc_message or message, 160)
            problem["fix"] = (
                f"Open the file at {where} and fix the typo." if where
                else "Open the file and look for a missing bracket, colon or quote near the line named above."
            )
        elif "ModuleNotFoundError" in joined or "ImportError" in joined or exc_type in ("ModuleNotFoundError", "ImportError"):
            kind, tag = "import", "Import error"
            problem["title"] = f"{_file_label(classname, name, text)} could not be loaded"
            problem["why"] = "Python could not import something the test needs. " + _clip(exc_message or message, 160)
            problem["fix"] = (
                "Check the spelling of the import, that the file exists, and that the package is installed "
                "for the Python that CodeScale uses."
            )
        else:
            kind, tag = "setup", "Could not start"
            problem["title"] = f"{_file_label(classname, name, text)} could not start"
            problem["why"] = _clip(exc_message or message or "pytest could not load this file.", 200)
            problem["fix"] = "Open the file and check the code that runs when the file is loaded."

        problem["code"] = _line_text(last)
    elif kind_name == "error":
        kind, tag = "setup", "Error before the test"
        problem["title"] = _humanize(name)
        problem["why"] = (
            "The test stopped while it was being set up, before its own checks ran. "
            + _clip(exc_message or message, 160)
        )
        problem["code"] = _line_text(last)
        problem["fix"] = "Look at the fixture or setup code this test uses, near the line shown."
    elif exc_type in ("AssertionError", "Failed") or message.startswith("assert"):
        kind, tag = "assertion", "Test failed"
        problem["title"] = _humanize(name)
        test_frame = frames[0] if frames else None
        problem["code"] = _line_text(test_frame or last)
        compare = re.match(r"(?:AssertionError: )?assert (.+?) == (.+)$", exc_message) \
            if exc_message.startswith("assert") else None

        if exc_message.startswith("assert ") and compare and compare.group(0).count(" == ") == 1:
            left, right = _clip(compare.group(1), 70), _clip(compare.group(2), 70)
            side = _split_compare(test_frame["code"]) if test_frame else None

            if side == "right":
                actual, expected = left, right
            elif side == "left":
                actual, expected = right, left
            else:
                actual = expected = None

            if expected is not None:
                problem["did"] = f"It gave **{actual}**."
                problem["why"] = f"The test wanted **{expected}** but got **{actual}**."
                problem["expected"], problem["actual"] = expected, actual
            else:
                problem["why"] = f"The test compared **{left}** with **{right}**, and they were not equal."
        elif exc_type == "AssertionError" and re.search(r"\S+ != \S+", exc_message or ""):
            problem["why"] = "The test compared two values and they were not equal: **" + _clip(exc_message, 120) + "**."
        elif exc_type == "Failed":
            problem["why"] = "The test reported a failure: **" + _clip(exc_message, 120) + "**."
        else:
            detail = _clip(exc_message.replace("assert ", "", 1), 140) if exc_message else ""
            problem["why"] = "One of the test's checks was not true." + (f" **{detail}**" if detail else "")

        deeper = _deepest_project_frame(frames)
        problem["fix"] = (
            "Compare the two values. If your code gave the wrong result, fix it near "
            + f"**{deeper['file']}** line {deeper['line']}. If the new result is right, update the test instead."
            if deeper else
            "Compare the two values. If your code gave the wrong result, fix the code. "
            "If the new result is right, update the test instead."
        )
    else:
        kind, tag = "exception", "Error in your code"
        problem["title"] = _humanize(name)
        problem["did"] = f"It raised **{exc_type or 'an error'}**."
        problem["why"] = (
            f"Your code raised **{exc_type or 'an error'}** while the test was running."
            + (f" {_clip(exc_message, 140)}" if exc_message else "")
        )
        problem["code"] = _line_text(last)
        hint = EXCEPTION_FIX.get(exc_type, "Open the file at the line shown and look at what the code does with this input.")
        problem["fix"] = hint + (f" It happened in **{where}**." if where else "")

    problem["kind"] = kind
    problem["tag"] = tag
    problem["technical"] = [
        ["Test", f"{classname}.{name}".strip(".")],
        ["Where", where or "unknown"],
        ["Error", f"{exc_type}: {_clip(exc_message, 200)}" if exc_type else _clip(message, 200)],
        ["Time", f"{float(case.get('time') or 0):.3f} s"],
    ]
    problem["checks"] = blocks.get(name.split("[")[0])

    return problem


def _file_label(classname, name, text):
    if name.endswith(".py"):
        return Path(name).name

    match = re.search(r"ERROR collecting ([^\s]+\.py)", text or "")

    if match:
        return Path(match.group(1)).name

    if not classname and name:
        return name.replace("\\", "/").split("/")[-1].split(".")[-1] + ".py"

    return (classname.split(".")[-1] + ".py") if classname else "A test file"


def _line_text(frame):
    if not frame:
        return None

    code = frame.get("code") or ""

    return f"line {frame['line']}  {code}".rstrip() if code else f"line {frame['line']}"


def _deepest_project_frame(frames):
    """A frame outside the test file, if the error went into your own code."""
    if len(frames) < 2:
        return None

    test_file = frames[0]["file"]

    for frame in reversed(frames[1:]):
        if frame["file"] != test_file and "site-packages" not in frame["file"]:
            return frame

    return None


def _collect_docstrings(files, root):
    blocks = {}

    for item in files:
        item = str(item).split("::", 1)[0]
        path = Path(root) / item if not Path(item).is_absolute() else Path(item)

        if path.is_dir():
            continue

        try:
            tree = ast.parse(path.read_text(encoding="utf-8", errors="replace"))
        except (SyntaxError, OSError, ValueError):
            continue

        for node in ast.walk(tree):
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name.startswith("test"):
                doc = ast.get_docstring(node)

                if doc:
                    blocks.setdefault(node.name, _clip(doc.strip().splitlines()[0], 160))

    return blocks


def _summarize(report, run, files, root, seconds_wall):
    tree = ElementTree.parse(report).getroot()
    suites = [tree] if tree.tag == "testsuite" else tree.findall("testsuite")
    seconds = sum(float(suite.get("time") or 0) for suite in suites) or seconds_wall
    blocks = _collect_docstrings(files, root)

    passed = failed = errors = skipped = 0
    problems = []
    skipped_items = []
    failed_names = []

    for case in tree.iter("testcase"):
        failure = case.find("failure")
        error = case.find("error")
        skip = case.find("skipped")

        if failure is not None:
            problem = _problem_from_case(case, failure, "failure", blocks)
            failed += 1
        elif error is not None:
            problem = _problem_from_case(case, error, "error", blocks)
            errors += 1
        elif skip is not None:
            skipped += 1
            skipped_items.append({
                "title": _humanize(case.get("name")),
                "reason": _clip(skip.get("message") or "", 140),
            })
            continue
        else:
            passed += 1
            continue

        problem["nodeid"] = _match_nodeid(case, run["nodeids"])

        if problem["nodeid"]:
            failed_names.append(problem["nodeid"])

        problems.append(problem)

    return {
        "passed": passed,
        "failed": failed,
        "errors": errors,
        "skipped": skipped,
        "total": passed + failed + errors + skipped,
        "seconds": round(seconds, 2),
        "problems": problems[:30],
        "more_problems": max(0, len(problems) - 30),
        "skipped_items": skipped_items[:10],
        "failed_ids": failed_names,
    }


def _match_nodeid(case, nodeids):
    name = case.get("name") or ""
    classname = case.get("classname") or ""

    for nodeid in nodeids:
        path, _, rest = nodeid.partition("::")

        if rest.split("::")[-1] != name:
            continue

        module = path[:-3].replace("\\", "/").replace("/", ".") if path.endswith(".py") else path

        if classname == module or classname.startswith(module + ".") or module.endswith(classname.split(".")[0]):
            return nodeid

    return None


def run_tests(files, root, timeout=DEFAULT_TIMEOUT, total=None, on_progress=None, nodeids=None):
    """Run pytest on the given files (or exact node ids) and report what happened."""
    if not pytest_available():
        raise RuntimeError(
            "pytest is not installed in the Python that CodeScale uses. "
            "Install it with: uv add --dev pytest"
        )

    root = Path(root).resolve()
    targets = list(nodeids) if nodeids else [str(f) for f in files]

    if not targets:
        raise ValueError("No tests were selected.")

    started = time.monotonic()

    with tempfile.TemporaryDirectory() as folder:
        report = Path(folder) / "report.xml"
        command = [
            _python(), "-m", "pytest", *targets, "-v", "--tb=short", "--color=no",
            "-p", "no:cacheprovider", "--continue-on-collection-errors",
            f"--junitxml={report}",
        ]
        env = dict(os.environ, PYTHONUNBUFFERED="1", PYTHONIOENCODING="utf-8")
        process = subprocess.Popen(
            command, cwd=str(root), stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
            text=True, encoding="utf-8", errors="replace", env=env,
            start_new_session=(os.name == "posix"),
        )
        lines = queue.Queue()

        def reader():
            for line in process.stdout:
                lines.put(line)

            lines.put(None)

        threading.Thread(target=reader, daemon=True).start()

        run = {"nodeids": [], "tail": [], "done": 0}
        timed_out = False
        finished = False

        while not finished:
            if time.monotonic() - started > timeout:
                timed_out = True
                _kill(process)
                break

            try:
                line = lines.get(timeout=0.2)
            except queue.Empty:
                continue

            if line is None:
                finished = True
                break

            line = line.rstrip("\n")
            run["tail"] = (run["tail"] + [line])[-40:]
            match = _PROGRESS_LINE.match(line)

            if match:
                run["done"] += 1
                run["nodeids"].append(match.group(1))

                if on_progress:
                    on_progress(run["done"], total or run["done"])

        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            _kill(process)

        wall = round(time.monotonic() - started, 2)

        if timed_out:
            return {
                "status": "success",
                "timed_out": True,
                "timeout_seconds": timeout,
                "finished": run["done"],
                "seconds": wall,
                "total": run["done"], "passed": 0, "failed": 0, "errors": 0,
                "skipped": 0, "problems": [], "failed_ids": [],
            }

        if process.returncode == 5 or (not report.exists() and "no tests ran" in " ".join(run["tail"])):
            return {"status": "success", "no_tests": True, "total": 0, "seconds": wall}

        if not report.exists():
            detail = "\n".join(run["tail"][-12:]).strip() or "pytest wrote no report."
            raise RuntimeError("pytest could not run the tests.\n" + detail[-700:])

        result = _summarize(report, run, files, root, wall)

    result.update({
        "status": "success",
        "framework": "pytest",
        "timed_out": False,
        "exit_code": process.returncode,
        "limitation": "Passing tests are good evidence, not proof.",
    })

    return result