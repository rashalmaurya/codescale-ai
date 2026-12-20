"""Static matching of suggested test scenarios against Python tests.

This module reads test source code with the ``ast`` module. It never runs
tests and never claims that a test passed. A suggestion counts as covered
only when a real test function calls the function under test, through a name
that is bound to that function, with argument values that match the scenario.

Supported test styles:
    * plain ``test_*`` functions and methods of ``Test*`` classes
    * ``@pytest.mark.parametrize`` (stacked, ``pytest.param``, constants)
    * ``for`` loops over literal values
    * ``pytest.raises(Error, function, *args)``
    * positional and keyword arguments, local variables, module constants
    * tests placed in the same file as the code under test
"""

import ast
import math
import os
from pathlib import Path

_IGNORED_DIRS = {
    ".git",
    ".venv",
    "venv",
    "env",
    "__pycache__",
    ".pytest_cache",
    ".mypy_cache",
    ".tox",
    "node_modules",
    "build",
    "dist",
    "site-packages",
}

_MAX_COMBINATIONS = 2000

_UNKNOWN = object()
_MISSING = object()

_FUNCTION_NODES = (ast.FunctionDef, ast.AsyncFunctionDef)


# ---------------------------------------------------------------------------
# Discovery
# ---------------------------------------------------------------------------


def _find_workspace_root(source_file):
    source_file = Path(source_file).resolve()

    markers = {
        ".git",
        "pyproject.toml",
        "pytest.ini",
        "tox.ini",
        "setup.cfg",
        "setup.py",
    }

    for directory in (source_file.parent, *source_file.parent.parents):
        if any((directory / marker).exists() for marker in markers):
            return directory

    return source_file.parent


def _is_test_file_name(filename):
    return filename.endswith(".py") and (
        filename.startswith("test_") or filename.endswith("_test.py")
    )


def _discover_test_files(root, source_file):
    found = []
    source_file = Path(source_file).resolve()

    for current, directories, filenames in os.walk(root):
        directories[:] = [
            name for name in directories if name not in _IGNORED_DIRS
        ]

        for filename in filenames:
            if not _is_test_file_name(filename):
                continue

            path = (Path(current) / filename).resolve()

            if path != source_file:
                found.append(path)

    return sorted(found)


def _function_signatures(source):
    try:
        tree = ast.parse(source)
    except SyntaxError:
        return {}

    signatures = {}

    def walk(body, prefix="", in_class=False):
        for node in body:
            if isinstance(node, ast.ClassDef):
                walk(node.body, prefix + node.name + ".", True)
            elif isinstance(node, _FUNCTION_NODES):
                name = prefix + node.name
                is_static = any(
                    isinstance(item, ast.Name) and item.id == "staticmethod"
                    for item in node.decorator_list
                )
                signatures[name] = {
                    "parameters": [
                        arg.arg
                        for arg in (
                            list(node.args.posonlyargs) + list(node.args.args)
                        )
                    ],
                    "keyword_only": [arg.arg for arg in node.args.kwonlyargs],
                    "is_method": in_class and not is_static,
                    "class": prefix[:-1] if in_class else None,
                }
                walk(node.body, name + ".", False)

    walk(tree.body)
    return signatures


# ---------------------------------------------------------------------------
# Value resolution
# ---------------------------------------------------------------------------


def _resolve(node, env):
    """Return the Python value of an expression, or _UNKNOWN."""
    if node is None:
        return _UNKNOWN

    if isinstance(node, ast.Name):
        return env.get(node.id, _UNKNOWN)

    try:
        return ast.literal_eval(node)
    except (ValueError, TypeError, SyntaxError, MemoryError, RecursionError):
        pass

    if isinstance(node, (ast.List, ast.Tuple, ast.Set)):
        items = [_resolve(item, env) for item in node.elts]

        if any(item is _UNKNOWN for item in items):
            return _UNKNOWN

        try:
            if isinstance(node, ast.List):
                return items
            if isinstance(node, ast.Tuple):
                return tuple(items)
            return set(items)
        except TypeError:
            return _UNKNOWN

    if isinstance(node, ast.UnaryOp) and isinstance(
        node.op, (ast.USub, ast.UAdd)
    ):
        value = _resolve(node.operand, env)

        if isinstance(value, (int, float)) and not isinstance(value, bool):
            return -value if isinstance(node.op, ast.USub) else value

        return _UNKNOWN

    if isinstance(node, ast.BinOp):
        left = _resolve(node.left, env)
        right = _resolve(node.right, env)

        if left is _UNKNOWN or right is _UNKNOWN:
            return _UNKNOWN

        if (
            isinstance(node.op, ast.Mult)
            and isinstance(left, (list, tuple))
            and isinstance(right, int)
            and not isinstance(right, bool)
            and 0 <= right <= 10000
        ):
            return left * right

        if isinstance(node.op, ast.Add) and (
            (isinstance(left, list) and isinstance(right, list))
            or (isinstance(left, tuple) and isinstance(right, tuple))
        ):
            return left + right

    return _UNKNOWN


def _single_assignments(statements):
    """Names assigned exactly once to a simple expression, in source order."""
    counts = {}
    nodes = {}

    for statement in statements:
        for node in ast.walk(statement):
            if isinstance(node, _FUNCTION_NODES + (ast.ClassDef, ast.Lambda)):
                continue

            if isinstance(node, ast.Assign):
                targets = node.targets
                value = node.value
            elif isinstance(node, ast.AnnAssign) and node.value is not None:
                targets = [node.target]
                value = node.value
            elif isinstance(node, (ast.AugAssign, ast.For, ast.NamedExpr)):
                targets = [node.target]
                value = None
            else:
                continue

            for target in targets:
                if isinstance(target, ast.Name):
                    counts[target.id] = counts.get(target.id, 0) + 1
                    nodes[target.id] = value

    return {
        name: value
        for name, value in nodes.items()
        if counts[name] == 1 and value is not None
    }


def _build_environment(statements, base):
    env = dict(base)

    for name, value_node in _single_assignments(statements).items():
        value = _resolve(value_node, env)

        if value is not _UNKNOWN:
            env[name] = value

    return env


# ---------------------------------------------------------------------------
# pytest.mark.parametrize and loops
# ---------------------------------------------------------------------------


def _dotted(node):
    parts = []

    while isinstance(node, ast.Attribute):
        parts.append(node.attr)
        node = node.value

    if isinstance(node, ast.Name):
        parts.append(node.id)
        return ".".join(reversed(parts))

    return None


def _is_parametrize(func):
    name = _dotted(func)
    return bool(name) and name.split(".")[-1] == "parametrize"


def _is_pytest_param(node):
    if not isinstance(node, ast.Call):
        return False

    name = _dotted(node.func)
    return bool(name) and name.split(".")[-1] == "param"


def _argument_names(node, env):
    value = _resolve(node, env)

    if isinstance(value, str):
        return [part.strip() for part in value.split(",") if part.strip()]

    if isinstance(value, (list, tuple)) and all(
        isinstance(item, str) for item in value
    ):
        return list(value)

    return []


def _parametrize_rows(names, values_node, env):
    """Return a list of value lists, one per parametrized case."""
    rows = []

    if isinstance(values_node, (ast.List, ast.Tuple)):
        for element in values_node.elts:
            if _is_pytest_param(element):
                values = [_resolve(arg, env) for arg in element.args]
            elif len(names) == 1:
                values = [_resolve(element, env)]
            elif isinstance(element, (ast.List, ast.Tuple)):
                values = [_resolve(item, env) for item in element.elts]
            else:
                resolved = _resolve(element, env)
                values = (
                    list(resolved)
                    if isinstance(resolved, (list, tuple))
                    else []
                )

            if len(values) == len(names):
                rows.append(values)

        return rows

    resolved = _resolve(values_node, env)

    if isinstance(resolved, (list, tuple)):
        for item in resolved:
            if len(names) == 1:
                rows.append([item])
            elif isinstance(item, (list, tuple)) and len(item) == len(names):
                rows.append(list(item))

    return rows


def _parametrize_bindings(function, env):
    """Cartesian product of all parametrize decorators on a test function."""
    combinations = [{}]

    for decorator in function.decorator_list:
        if not isinstance(decorator, ast.Call):
            continue

        if not _is_parametrize(decorator.func):
            continue

        arguments = list(decorator.args)
        keywords = {item.arg: item.value for item in decorator.keywords}

        names_node = arguments[0] if arguments else keywords.get("argnames")
        values_node = (
            arguments[1] if len(arguments) > 1 else keywords.get("argvalues")
        )

        if names_node is None or values_node is None:
            continue

        names = _argument_names(names_node, env)
        rows = _parametrize_rows(names, values_node, env) if names else []

        if not rows:
            continue

        combinations = [
            {**existing, **dict(zip(names, row, strict=True))}
            for existing in combinations
            for row in rows
        ][:_MAX_COMBINATIONS]

    return combinations


def _loop_bindings(loop, binding_sets, env):
    """Extend binding sets for a ``for name in <literal values>`` loop."""
    target = loop.target
    names = None

    if isinstance(target, ast.Name):
        names = [target.id]
    elif isinstance(target, ast.Tuple) and all(
        isinstance(item, ast.Name) for item in target.elts
    ):
        names = [item.id for item in target.elts]

    if names is None:
        return binding_sets

    extended = []

    for binding in binding_sets:
        iterable = _resolve(loop.iter, {**env, **binding})

        if isinstance(iterable, dict):
            iterable = list(iterable)

        if not isinstance(iterable, (list, tuple, set, frozenset)):
            extended.append({
                key: value
                for key, value in binding.items()
                if key not in names
            })
            continue

        for item in list(iterable)[:_MAX_COMBINATIONS]:
            if len(names) == 1:
                extended.append({**binding, names[0]: item})
            elif isinstance(item, (list, tuple)) and len(item) == len(names):
                extended.append({**binding, **dict(zip(names, item, strict=True))})

    return extended[:_MAX_COMBINATIONS] or [{}]


# ---------------------------------------------------------------------------
# Which names in a test file refer to the code under test
# ---------------------------------------------------------------------------


class _Bindings:
    """Names a test file uses for the function, its class and its module."""

    def __init__(self):
        self.function_names = set()
        self.class_names = set()
        self.module_paths = set()


def _module_could_be_source(module, source_parts):
    if not module:
        return True

    return any(part in source_parts for part in module.split("."))


def _collect_bindings(tree, qualified_name, source_file, is_source_file):
    bindings = _Bindings()
    parts = qualified_name.split(".")
    function_name = parts[-1]
    class_name = parts[0] if len(parts) > 1 else None
    wanted = class_name or function_name

    source_parts = set(source_file.with_suffix("").parts)
    stem = source_file.stem

    if is_source_file:
        if class_name:
            bindings.class_names.add(class_name)
        else:
            bindings.function_names.add(function_name)

    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom):
            module = node.module or ""
            last = module.split(".")[-1] if module else ""
            from_source = node.level > 0 or _module_could_be_source(
                module, source_parts
            )

            for item in node.names:
                alias = item.asname or item.name

                if item.name == "*" and last == stem:
                    if class_name:
                        bindings.class_names.add(class_name)
                    else:
                        bindings.function_names.add(function_name)
                elif item.name == wanted and from_source:
                    if class_name:
                        bindings.class_names.add(alias)
                    else:
                        bindings.function_names.add(alias)
                elif item.name == stem:
                    bindings.module_paths.add(alias)

        elif isinstance(node, ast.Import):
            for item in node.names:
                if item.name.split(".")[-1] != stem:
                    continue

                bindings.module_paths.add(item.asname or item.name)

    return bindings


def _instance_names(function, class_names):
    """Variables assigned from ``Class(...)`` inside a test function."""
    names = set()

    for node in ast.walk(function):
        if (
            isinstance(node, ast.Assign)
            and isinstance(node.value, ast.Call)
            and isinstance(node.value.func, ast.Name)
            and node.value.func.id in class_names
        ):
            for target in node.targets:
                if isinstance(target, ast.Name):
                    names.add(target.id)

    return names


def _call_matches(call, qualified_name, bindings, instances):
    """Return True when ``call`` invokes the function under test."""
    parts = qualified_name.split(".")
    function_name = parts[-1]
    func = call.func

    if len(parts) == 1:
        if isinstance(func, ast.Name):
            return func.id in bindings.function_names

        dotted = _dotted(func)

        if dotted:
            return any(
                dotted == f"{path}.{function_name}"
                for path in bindings.module_paths
            )

        return False

    # Method: Class(...).method(...) or instance.method(...)
    if len(parts) == 2 and isinstance(func, ast.Attribute):
        if func.attr != function_name:
            return False

        owner = func.value

        if (
            isinstance(owner, ast.Call)
            and isinstance(owner.func, ast.Name)
            and owner.func.id in bindings.class_names
        ):
            return True

        return isinstance(owner, ast.Name) and owner.id in instances

    return False


# ---------------------------------------------------------------------------
# Collecting observed calls
# ---------------------------------------------------------------------------


def _iter_test_functions(tree):
    """Yield (display_name, function_node) for every test in a module."""
    for node in tree.body:
        if isinstance(node, _FUNCTION_NODES) and node.name.startswith("test"):
            yield node.name, node

        elif isinstance(node, ast.ClassDef):
            for item in node.body:
                if isinstance(item, _FUNCTION_NODES) and item.name.startswith(
                    "test"
                ):
                    yield f"{node.name}::{item.name}", item


def _walk_calls(node, binding_sets, env):
    """Yield (call, binding_sets), expanding literal ``for`` loops."""
    for child in ast.iter_child_nodes(node):
        if isinstance(child, _FUNCTION_NODES + (ast.ClassDef, ast.Lambda)):
            continue

        if isinstance(child, (ast.For, ast.AsyncFor)):
            yield from _walk_calls(child.iter, binding_sets, env)
            inner = _loop_bindings(child, binding_sets, env)

            for statement in child.body:
                yield from _calls_in_statement(statement, inner, env)

            for statement in child.orelse:
                yield from _calls_in_statement(statement, binding_sets, env)

            continue

        if isinstance(child, ast.Call):
            yield child, binding_sets

        yield from _walk_calls(child, binding_sets, env)


def _calls_in_statement(statement, binding_sets, env):
    if isinstance(statement, (ast.For, ast.AsyncFor)):
        wrapper = ast.Module(body=[statement], type_ignores=[])
        yield from _walk_calls(wrapper, binding_sets, env)
        return

    if isinstance(statement, ast.Call):
        yield statement, binding_sets

    yield from _walk_calls(statement, binding_sets, env)


def _as_direct_call(call, qualified_name, bindings, instances):
    """Normalise a call to an ast.Call that targets the function, or None.

    Handles ``pytest.raises(Error, function, *args)``.
    """
    if _call_matches(call, qualified_name, bindings, instances):
        return call

    name = _dotted(call.func)

    if name and name.split(".")[-1] == "raises" and len(call.args) >= 2:
        candidate = ast.Call(
            func=call.args[1],
            args=call.args[2:],
            keywords=call.keywords,
        )

        if _call_matches(candidate, qualified_name, bindings, instances):
            return candidate

    return None


def _argument(call, name, position):
    for keyword in call.keywords:
        if keyword.arg == name:
            return keyword.value

    if position is None:
        return _MISSING

    for index, argument in enumerate(call.args):
        if isinstance(argument, ast.Starred):
            return _MISSING

        if index == position:
            return argument

    return _MISSING


def _collect_observations(trees, qualified_name, signature, source_file):
    """Return one dict of known argument values per observed test call."""
    observations = []
    parameters = list(signature["parameters"])
    offset = 1 if signature["is_method"] else 0
    positions = {
        name: index - offset
        for index, name in enumerate(parameters)
        if index - offset >= 0
    }

    for test_file, tree, is_source in trees:
        bindings = _collect_bindings(
            tree, qualified_name, source_file, is_source
        )

        if not (
            bindings.function_names
            or bindings.class_names
            or bindings.module_paths
        ):
            continue

        module_env = _build_environment(tree.body, {})

        for display_name, function in _iter_test_functions(tree):
            if is_source and display_name == qualified_name:
                continue

            local_env = _build_environment(function.body, module_env)
            starts = _parametrize_bindings(function, local_env)
            instances = _instance_names(function, bindings.class_names)

            for call, binding_sets in _calls_in_statement(
                ast.Module(body=function.body, type_ignores=[]),
                starts,
                local_env,
            ):
                direct = _as_direct_call(
                    call, qualified_name, bindings, instances
                )

                if direct is None:
                    continue

                for binding in binding_sets:
                    env = {**local_env, **binding}
                    values = {}

                    for name in parameters + list(signature["keyword_only"]):
                        value = _resolve(
                            _argument_node(direct, name, positions.get(name)),
                            env,
                        )

                        if value is not _UNKNOWN:
                            values[name] = value

                    if values:
                        observations.append({
                            "values": values,
                            "test": f"{test_file.name}::{display_name}",
                        })

    return observations


def _argument_node(call, name, position):
    node = _argument(call, name, position)
    return None if node is _MISSING else node


# ---------------------------------------------------------------------------
# Matching suggestions
# ---------------------------------------------------------------------------


def _same_value(first, second):
    if isinstance(first, bool) or isinstance(second, bool):
        return (
            isinstance(first, bool)
            and isinstance(second, bool)
            and first == second
        )

    if isinstance(first, (int, float)) and isinstance(second, (int, float)):
        return math.isclose(first, second, rel_tol=1e-9, abs_tol=1e-9)

    if isinstance(first, (list, tuple)) and isinstance(second, (list, tuple)):
        return (
            type(first) is type(second)
            and len(first) == len(second)
            and all(_same_value(a, b) for a, b in zip(first, second, strict=True))
        )

    return type(first) is type(second) and first == second


def _scenario_matches(category, expected, actual):
    sized = (list, tuple, set, frozenset, dict, str)

    if category == "empty_collection":
        return isinstance(actual, sized) and len(actual) == 0

    if category == "single_element":
        return isinstance(actual, (list, tuple, set, frozenset)) and len(actual) == 1

    if category == "repeated_values":
        return (
            isinstance(actual, (list, tuple))
            and len(actual) >= 2
            and all(_same_value(item, actual[0]) for item in actual)
        )

    return _same_value(actual, expected)


def _match_function_suggestions(function_result, signature, trees, source_file):
    qualified_name = function_result.get("function", "")
    suggestions = function_result.get("suggestions", [])

    if signature is None:
        observations = []
    else:
        observations = _collect_observations(
            trees, qualified_name, signature, source_file
        )

    for suggestion in suggestions:
        input_data = suggestion.get("input")
        covered_by = None

        if (
            isinstance(input_data, dict)
            and len(input_data) == 1
            and observations
        ):
            parameter_name, expected = next(iter(input_data.items()))

            for observation in observations:
                values = observation["values"]

                if parameter_name not in values:
                    continue

                if _scenario_matches(
                    suggestion.get("category"),
                    expected,
                    values[parameter_name],
                ):
                    covered_by = observation["test"]
                    break

        suggestion["covered"] = covered_by is not None
        suggestion["coverage_status"] = (
            "covered" if covered_by else "missing"
        )

        if covered_by:
            suggestion["covered_by"] = covered_by
        else:
            suggestion.pop("covered_by", None)

    covered = sum(1 for item in suggestions if item["covered"])

    function_result.update({
        "coverage_status": "available",
        "suggested_count": len(suggestions),
        "covered_count": covered,
        "missing_count": len(suggestions) - covered,
    })


def _display_path(path, root):
    try:
        return str(path.relative_to(root))
    except ValueError:
        return str(path)


def inspect_test_coverage(source_file, result):
    """Attach per-function and project-level coverage counts to ``result``.

    The numbers are written to both ``result['coverage']`` and the top-level
    ``suggested`` / ``covered`` / ``missing`` keys so every consumer reads the
    same values.
    """
    source_file = Path(source_file).resolve()

    try:
        signatures = _function_signatures(
            source_file.read_text(encoding="utf-8")
        )
    except (OSError, UnicodeError):
        signatures = {}

    root = _find_workspace_root(source_file)
    test_files = _discover_test_files(root, source_file)

    # The file under test is scanned too, so tests written beside the code count.
    candidates = [(path, False) for path in test_files]
    candidates.append((source_file, True))

    trees = []
    skipped = []

    for path, is_source in candidates:
        try:
            tree = ast.parse(path.read_text(encoding="utf-8"))
        except (OSError, UnicodeError, SyntaxError):
            skipped.append(_display_path(path, root))
            continue

        trees.append((path, tree, is_source))

    function_results = result.get("functions", [])

    for function_result in function_results:
        _match_function_suggestions(
            function_result,
            signatures.get(function_result.get("function", "")),
            trees,
            source_file,
        )

    suggested = sum(item.get("suggested_count", 0) for item in function_results)
    covered = sum(item.get("covered_count", 0) for item in function_results)

    result["suggested"] = suggested
    result["covered"] = covered
    result["missing"] = suggested - covered
    result["coverage_status"] = "available"

    note = (
        "Static inspection only. Covered means a test function calls the "
        "function with a matching argument value. Tests were not executed."
    )

    if not test_files:
        note += " No separate test files were found."

    if skipped:
        note += " Files that could not be read: " + ", ".join(skipped) + "."

    result["coverage"] = {
        "status": "available",
        "suggested": suggested,
        "covered": covered,
        "missing": suggested - covered,
        "test_files": [_display_path(path, root) for path in test_files],
        "skipped_files": skipped,
        "note": note,
    }

    return result