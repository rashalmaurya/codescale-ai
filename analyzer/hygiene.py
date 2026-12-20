"""Basic code hygiene checks: unused imports, unused locals, repeated work."""

import ast

SCOPES = (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda, ast.ClassDef)
LOOPS = (ast.For, ast.AsyncFor, ast.While)
INVARIANT_FUNCTIONS = {
    "sorted", "len", "sum", "min", "max", "set", "list", "tuple",
}


def _own_nodes(root):
    """Yield descendants of root without entering nested scopes."""
    stack = list(ast.iter_child_nodes(root))

    while stack:
        node = stack.pop()
        yield node

        if not isinstance(node, SCOPES):
            stack.extend(ast.iter_child_nodes(node))


def _finding(line, function, category, message, suggestion):
    return {
        "line": line,
        "function": function,
        "category": category,
        "severity": "info",
        "evidence_type": "static",
        "message": message,
        "suggestion": suggestion,
    }


def _unused_imports(tree):
    imported = {}

    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                name = alias.asname or alias.name.split(".")[0]
                imported.setdefault(name, node.lineno)
        elif isinstance(node, ast.ImportFrom):
            if node.module == "__future__":
                continue

            for alias in node.names:
                if alias.name == "*":
                    continue

                imported.setdefault(alias.asname or alias.name, node.lineno)

    used = {
        node.id for node in ast.walk(tree) if isinstance(node, ast.Name)
    }

    exported = set()

    for node in ast.walk(tree):
        if (
            isinstance(node, ast.Assign)
            and any(
                isinstance(target, ast.Name) and target.id == "__all__"
                for target in node.targets
            )
            and isinstance(node.value, (ast.List, ast.Tuple))
        ):
            exported.update(
                element.value
                for element in node.value.elts
                if isinstance(element, ast.Constant)
                and isinstance(element.value, str)
            )

    findings = []

    for name, line in sorted(imported.items(), key=lambda item: item[1]):
        if name in used or name in exported:
            continue

        findings.append(_finding(
            line,
            "<module>",
            "unused_import",
            f"'{name}' is imported but never used.",
            "Remove the import to keep the file clean.",
        ))

    return findings


def _unused_variables(function):
    loads = {
        node.id
        for node in ast.walk(function)
        if isinstance(node, ast.Name) and isinstance(node.ctx, ast.Load)
    }

    declared = set()
    candidates = {}

    for node in _own_nodes(function):
        if isinstance(node, (ast.Global, ast.Nonlocal)):
            declared.update(node.names)
        elif isinstance(node, ast.Assign):
            for target in node.targets:
                if isinstance(target, ast.Name):
                    candidates[target.id] = min(
                        candidates.get(target.id, target.lineno),
                        target.lineno,
                    )
        elif (
            isinstance(node, ast.AnnAssign)
            and node.value is not None
            and isinstance(node.target, ast.Name)
        ):
            candidates[node.target.id] = min(
                candidates.get(node.target.id, node.target.lineno),
                node.target.lineno,
            )

    findings = []

    for name, line in candidates.items():
        if name.startswith("_") or name in loads or name in declared:
            continue

        findings.append(_finding(
            line,
            function.name,
            "unused_variable",
            f"'{name}' is assigned but never used.",
            "Remove it, or use it. If it is intentional, rename it to start with an underscore.",
        ))

    return findings


def _loop_invariant_calls(scope_root, function_name):
    findings = []
    seen = set()

    loops = [node for node in _own_nodes(scope_root) if isinstance(node, LOOPS)]

    for loop in loops:
        statements = list(loop.body)

        if isinstance(loop, ast.While):
            statements.append(loop.test)

        nodes = [
            child for statement in statements for child in ast.walk(statement)
        ]

        mutated = set()

        if isinstance(loop, (ast.For, ast.AsyncFor)):
            mutated.update(
                node.id
                for node in ast.walk(loop.target)
                if isinstance(node, ast.Name)
            )

        for node in nodes:
            if isinstance(node, ast.Name) and isinstance(
                node.ctx, (ast.Store, ast.Del)
            ):
                mutated.add(node.id)
            elif isinstance(node, ast.Attribute) and isinstance(
                node.value, ast.Name
            ):
                mutated.add(node.value.id)
            elif (
                isinstance(node, ast.Subscript)
                and isinstance(node.ctx, (ast.Store, ast.Del))
                and isinstance(node.value, ast.Name)
            ):
                mutated.add(node.value.id)

        for node in nodes:
            if not (
                isinstance(node, ast.Call)
                and isinstance(node.func, ast.Name)
                and node.func.id in INVARIANT_FUNCTIONS
            ):
                continue

            argument_names = {
                child.id
                for argument in node.args
                for child in ast.walk(argument)
                if isinstance(child, ast.Name)
            }

            if not argument_names or argument_names & mutated:
                continue

            source = ast.unparse(node)
            key = (node.lineno, source)

            if key in seen:
                continue

            seen.add(key)

            findings.append(_finding(
                node.lineno,
                function_name,
                "loop_invariant_call",
                f"'{source}' is recomputed on every loop iteration, but its inputs do not change inside the loop.",
                "Compute it once before the loop and reuse the result.",
            ))

    return findings


def check_hygiene(source, check_imports=True):
    tree = ast.parse(source)
    findings = []

    if check_imports:
        findings.extend(_unused_imports(tree))

    findings.extend(_loop_invariant_calls(tree, "<module>"))

    for node in ast.walk(tree):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            findings.extend(_unused_variables(node))
            findings.extend(_loop_invariant_calls(node, node.name))

    findings.sort(key=lambda item: (item["line"], item["category"]))

    return {
        "status": "success",
        "count": len(findings),
        "findings": findings,
        "evidence_type": "static",
        "limitation": (
            "Static checks can miss usage through strings, eval or "
            "dynamic imports, and can flag harmless code. Review each item."
        ),
    }