"""Plain-English explanation of a benchmark result, based on the real code.

After a function has been timed, this reads the function's own source and
looks for the specific patterns that make code slow as data grows. It only
reports what it can see in the code, says "when X is a list" where the type
is a guess, and never suggests a fix the code does not call for.
"""

import ast
import re

_CONSTANT_LOOP_LIMIT = 50
_CACHE_DECORATORS = {"cache", "lru_cache", "cached_property", "memoize"}
_BUILTIN_CALLS = {
    "len", "range", "print", "int", "str", "float", "bool", "list", "dict",
    "set", "tuple", "sum", "min", "max", "abs", "round", "enumerate", "zip",
    "map", "filter", "sorted", "reversed", "isinstance", "any", "all",
    "type", "repr", "format", "open", "next", "iter", "divmod", "pow",
}


def _text(node, limit=40):
    value = ast.unparse(node)
    return value if len(value) <= limit else value[: limit - 3] + "..."


def _find_function(tree, qualname):
    parts = qualname.split(".")
    scope = tree.body

    for index, part in enumerate(parts):
        found = None

        for node in scope:
            wanted = (
                (ast.FunctionDef, ast.AsyncFunctionDef)
                if index == len(parts) - 1
                else (ast.ClassDef,)
            )

            if isinstance(node, wanted) and node.name == part:
                found = node
                break

        if found is None:
            return None

        scope = found.body

    return found


def _variable_kinds(function):
    """What each local name holds, when the code makes that clear."""
    kinds = {}

    def kind_of(value):
        if isinstance(value, (ast.List, ast.ListComp)):
            return "list"
        if isinstance(value, (ast.Set, ast.SetComp)):
            return "set"
        if isinstance(value, (ast.Dict, ast.DictComp)):
            return "dict"
        if isinstance(value, ast.Constant) and isinstance(value.value, str):
            return "str"
        if isinstance(value, ast.JoinedStr):
            return "str"
        if isinstance(value, ast.Call) and isinstance(value.func, ast.Name):
            return {
                "list": "list", "sorted": "list", "set": "set",
                "frozenset": "set", "dict": "dict", "defaultdict": "dict",
                "Counter": "dict", "str": "str",
            }.get(value.func.id)
        return None

    for arg in [*function.args.posonlyargs, *function.args.args,
                *function.args.kwonlyargs]:
        if arg.annotation is None:
            kinds[arg.arg] = "unknown"
            continue

        note = ast.unparse(arg.annotation).lower()
        if note.startswith(("set", "frozenset", "dict", "mapping")):
            kinds[arg.arg] = "set" if note.startswith(("set", "frozen")) else "dict"
        elif note.startswith("str"):
            kinds[arg.arg] = "str"
        elif note.startswith(("list", "sequence", "iterable", "tuple")):
            kinds[arg.arg] = "list"
        else:
            kinds[arg.arg] = "unknown"

    for node in ast.walk(function):
        if isinstance(node, ast.Assign):
            kind = kind_of(node.value)

            for target in node.targets:
                if isinstance(target, ast.Name) and kind:
                    kinds[target.id] = kind

    return kinds


def _is_constant_loop(node):
    if isinstance(node, (ast.For, ast.AsyncFor)):
        iterable = node.iter

        if isinstance(iterable, (ast.Tuple, ast.List, ast.Set)):
            return all(isinstance(item, ast.Constant) for item in iterable.elts)

        if (
            isinstance(iterable, ast.Call)
            and isinstance(iterable.func, ast.Name)
            and iterable.func.id == "range"
            and iterable.args
            and all(isinstance(a, ast.Constant) for a in iterable.args)
        ):
            numbers = [a.value for a in iterable.args if isinstance(a.value, int)]
            return bool(numbers) and max(numbers) <= _CONSTANT_LOOP_LIMIT

    return False


def _cache_decorated(function):
    for decorator in function.decorator_list:
        target = decorator.func if isinstance(decorator, ast.Call) else decorator
        if ast.unparse(target).split(".")[-1] in _CACHE_DECORATORS:
            return True

    return False


class _Scanner:
    def __init__(self, function):
        self.function = function
        self.kinds = _variable_kinds(function)
        self.findings = []
        self.loops = []
        self.calls = []
        self.loop_lines = []

    # -- helpers --------------------------------------------------------

    def add(self, kind, score, line, found, advice, example=""):
        found = re.sub(
            rf"inside the loop on line {line}\b", "inside a loop on that line", found
        )
        self.findings.append({
            "kind": kind, "score": score, "line": line, "found": found,
            "advice": advice, "example": example,
        })

    def _loop_line(self):
        return self.loops[-1].lineno if self.loops else None

    # -- traversal ------------------------------------------------------

    def run(self):
        for statement in self.function.body:
            self.visit(statement)

        self._recursion()
        return self

    def visit(self, node):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef,
                             ast.Lambda, ast.ClassDef)):
            return

        if isinstance(node, (ast.For, ast.AsyncFor)):
            self.visit(node.iter)
            self._enter_loop(node, [*node.body, *node.orelse])
            return

        if isinstance(node, ast.While):
            self._enter_loop(node, [node.test, *node.body, *node.orelse])
            return

        if isinstance(node, (ast.ListComp, ast.SetComp, ast.GeneratorExp,
                             ast.DictComp)):
            first = node.generators[0]
            self.visit(first.iter)
            inner = [first.target, *first.ifs]

            for extra in node.generators[1:]:
                inner += [extra.target, extra.iter, *extra.ifs]

            inner += (
                [node.key, node.value] if isinstance(node, ast.DictComp)
                else [node.elt]
            )
            self._enter_loop(node, inner)
            return

        self.inspect(node)

        for child in ast.iter_child_nodes(node):
            self.visit(child)

    def _enter_loop(self, node, inside):
        scaling = not _is_constant_loop(node)

        if scaling:
            if self.loops:
                outer = self.loops[-1]
                depth = len(self.loops) + 1
                inner_text = (
                    f"line {node.lineno}" if node.lineno != outer.lineno
                    else "the same line"
                )
                times = {2: "quadruples", 3: "multiplies by 8"}.get(
                    depth, "multiplies a lot")
                self.add(
                    "nested_loop",
                    100 if depth >= 3 else 80,
                    node.lineno,
                    f"The loop on line {outer.lineno} has another loop inside "
                    f"it ({inner_text}). For every item the outer loop handles, "
                    "the inner loop goes through its items again, so doubling "
                    f"the data {times} the time.",
                    "If the inner loop is looking something up, build a set or "
                    "dictionary from that data once, before the outer loop. "
                    "Each lookup is then instant instead of a full pass.",
                )
            else:
                self.loop_lines.append(node.lineno)

            self.loops.append(node)

        for item in inside:
            self.visit(item)

        if scaling:
            self.loops.pop()

    # -- patterns -------------------------------------------------------

    def inspect(self, node):
        if isinstance(node, ast.Call):
            self._call(node)

        if self.loops:
            if isinstance(node, ast.Compare):
                self._membership(node)
            elif isinstance(node, ast.AugAssign):
                self._string_concat(node)
            elif isinstance(node, ast.Assign):
                self._list_concat(node)

    def _call(self, node):
        func = node.func

        if (
            isinstance(func, ast.Name)
            and func.id not in _BUILTIN_CALLS
            and func.id != self.function.name
            and func.id not in self.calls
        ):
            self.calls.append(func.id)

        if not self.loops:
            return

        line = node.lineno
        loop = self._loop_line()

        if isinstance(func, ast.Attribute):
            owner = _text(func.value, 30)
            kind = (
                self.kinds.get(func.value.id)
                if isinstance(func.value, ast.Name) else None
            )

            if kind in ("dict", "set"):
                return

            if func.attr == "index":
                self.add(
                    "index_in_loop", 72, line,
                    f"Line {line} calls `{owner}.index(...)` inside the loop on "
                    f"line {loop}. `.index()` reads `{owner}` from the start "
                    "until it finds the value, every single time.",
                    "Build a dictionary of positions once, before the loop, "
                    "then look values up in it.",
                    f"positions = {{value: i for i, value in enumerate({owner})}}"
                    "  # once, before the loop\n"
                    "# then use positions[value] instead of .index(value)",
                )
            elif func.attr == "count":
                self.add(
                    "count_in_loop", 72, line,
                    f"Line {line} calls `{owner}.count(...)` inside the loop on "
                    f"line {loop}. `.count()` reads all of `{owner}` every "
                    "time it runs.",
                    "Count everything once with `collections.Counter`, then "
                    "read the counts from it.",
                    f"from collections import Counter\n"
                    f"counts = Counter({owner})  # once, before the loop\n"
                    "# then use counts[value] instead of .count(value)",
                )
            elif func.attr == "remove" and kind != "str":
                self.add(
                    "remove_in_loop", 66, line,
                    f"Line {line} calls `{owner}.remove(...)` inside the loop "
                    f"on line {loop}. `.remove()` searches `{owner}` and then "
                    "shifts everything after it, on every pass.",
                    "Build a new list (or a set) of what you want to keep "
                    "instead of removing items one at a time.",
                )
            elif (
                func.attr in {"pop", "insert"}
                and node.args
                and isinstance(node.args[0], ast.Constant)
                and node.args[0].value == 0
                and kind != "str"
            ):
                name = "pop(0)" if func.attr == "pop" else "insert(0, ...)"
                swap = "popleft()" if func.attr == "pop" else "appendleft(...)"
                self.add(
                    "front_of_list", 65, line,
                    f"Line {line} uses `{owner}.{name}` inside the loop on "
                    f"line {loop}. Working at the front of a list makes Python "
                    "move every other item along each time.",
                    f"Use `collections.deque` instead. `{swap}` is instant.",
                    f"from collections import deque\n"
                    f"{owner} = deque({owner})  # once, before the loop\n"
                    f"# then use {owner}.{swap}",
                )
            elif func.attr == "sort":
                self.add(
                    "sort_in_loop", 60, line,
                    f"Line {line} sorts `{owner}` inside the loop on line "
                    f"{loop}, so the whole list is sorted again on every pass.",
                    "Sort once before the loop. If you only need the smallest "
                    "or largest items, `heapq` keeps them without full sorts.",
                )
        elif isinstance(func, ast.Name) and func.id == "sorted":
            self.add(
                "sort_in_loop", 60, line,
                f"Line {line} calls `sorted(...)` inside the loop on line "
                f"{loop}, so the data is sorted again on every pass.",
                "Sort once before the loop. If you only need the smallest or "
                "largest items, `heapq` keeps them without full sorts.",
            )

    def _membership(self, node):
        operands = [node.left, *node.comparators]

        for index, op in enumerate(node.ops):
            if not isinstance(op, (ast.In, ast.NotIn)):
                continue

            container = operands[index + 1]
            item = operands[index]
            line = node.lineno
            loop = self._loop_line()

            if isinstance(container, (ast.List, ast.Tuple)):
                if len(container.elts) <= 20:
                    continue
                name = "that list"
                kind = "list"
            elif isinstance(container, ast.Name):
                name = container.id
                kind = self.kinds.get(name)
            else:
                continue

            if kind in ("set", "dict", "str"):
                continue

            sure = kind == "list"
            lead = (
                f"`{name}` is a list, so " if sure
                else f"If `{name}` is a list, "
            )
            self.add(
                "membership_in_loop", 70, line,
                f"Line {line} checks `{_text(item, 25)} in {name}` inside the "
                f"loop on line {loop}. {lead}Python looks through it one item at "
                "a time, so every pass of the loop gets slower as it grows.",
                f"Turn `{name}` into a set once, before the loop. A set finds "
                "a value instantly, however big it gets.",
                f"{name}_set = set({name})  # once, before the loop\n"
                f"# then use: {_text(item, 25)} in {name}_set",
            )

    def _string_concat(self, node):
        if (
            isinstance(node.op, ast.Add)
            and isinstance(node.target, ast.Name)
            and self.kinds.get(node.target.id) == "str"
        ):
            name = node.target.id
            self.add(
                "string_concat", 40, node.lineno,
                f"Line {node.lineno} adds to the text `{name}` inside the loop "
                f"on line {self._loop_line()}. Python may copy the whole text "
                "each time, which gets slower as it grows.",
                "Collect the pieces in a list and join them once at the end.",
                f"parts = []\n# inside the loop: parts.append(piece)\n"
                f"{name} = ''.join(parts)",
            )

    def _list_concat(self, node):
        value = node.value

        if (
            len(node.targets) == 1
            and isinstance(node.targets[0], ast.Name)
            and isinstance(value, ast.BinOp)
            and isinstance(value.op, ast.Add)
            and isinstance(value.left, ast.Name)
            and value.left.id == node.targets[0].id
            and isinstance(value.right, (ast.List, ast.ListComp))
        ):
            name = value.left.id
            self.add(
                "list_concat", 50, node.lineno,
                f"Line {node.lineno} rebuilds `{name}` with `{name} + [...]` "
                f"inside the loop on line {self._loop_line()}. Each time, "
                "Python copies the whole list.",
                "Use `.append(...)` (or `.extend(...)`) to add to the same "
                "list without copying it.",
            )

    def _recursion(self):
        name = self.function.name
        count = 0

        for node in ast.walk(self.function):
            if isinstance(node, ast.Call):
                func = node.func
                if (
                    (isinstance(func, ast.Name) and func.id == name)
                    or (
                        isinstance(func, ast.Attribute)
                        and isinstance(func.value, ast.Name)
                        and func.value.id == "self"
                        and func.attr == name
                    )
                ):
                    count += 1

        if count >= 2 and not _cache_decorated(self.function):
            self.add(
                "recursion", 95, self.function.lineno,
                f"`{name}()` calls itself {count} times in its own code, so "
                "the same smaller problems are solved again and again. The "
                "time can double with every extra step.",
                "Remember results you have already worked out by adding "
                "`@functools.cache` above the function.",
                f"from functools import cache\n\n@cache\ndef {name}(...):\n    ...",
            )


def explain(source, function_name, level):
    """Return {title, found, advice, example, line, others} for a timed function."""
    try:
        tree = ast.parse(source)
    except SyntaxError:
        return None

    function = _find_function(tree, function_name)

    if function is None:
        return None

    scan = _Scanner(function).run()
    findings = sorted(scan.findings, key=lambda item: -item["score"])
    slow = level is not None and level >= 2
    others = [
        f"Line {item['line']}: {item['found'].split('. ')[0]}."
        for item in findings[1:4]
    ]

    if findings:
        top = findings[0]

        if slow:
            return {
                "title": "Try this", "found": top["found"],
                "advice": top["advice"], "example": top["example"],
                "line": top["line"], "others": others,
            }

        return {
            "title": "Keep an eye on this",
            "found": top["found"],
            "advice": "It is fast on these sizes, so there is nothing to fix "
                      "now. If you will run it on much bigger data, this is the "
                      "first place to improve: " + top["advice"][0].lower()
                      + top["advice"][1:],
            "example": top["example"],
            "line": top["line"],
            "others": others,
        }

    if slow:
        if scan.calls:
            names = ", ".join(f"{name}()" for name in scan.calls[:3])
            return {
                "title": "Where to look",
                "found": "We could not find a slow pattern in this "
                         "function's own lines.",
                "advice": f"The time may be spent inside the functions it "
                          f"calls ({names}). Run Benchmark on those next.",
                "example": "", "line": None, "others": [],
            }

        return {
            "title": "Where to look",
            "found": "We could not find a slow pattern in this function's own "
                     "lines.",
            "advice": "It may simply be doing a lot of real work for each "
                      "item. Check what happens on each pass of its loop.",
            "example": "", "line": None, "others": [],
        }

    if scan.loop_lines:
        found = (
            f"It goes through the data once (the loop on line "
            f"{scan.loop_lines[0]})."
            if len(scan.loop_lines) == 1
            else "It goes through the data in "
                 f"{len(scan.loop_lines)} separate loops, one after another."
        )
        return {
            "title": "Nothing to fix",
            "found": found + " That is normal for code that has to read "
                             "every item.",
            "advice": "You would only need to change this if you run it on "
                      "millions of items.",
            "example": "", "line": scan.loop_lines[0], "others": [],
        }

    return {
        "title": "Nothing to fix",
        "found": "It has no loops, so it does about the same work whatever "
                 "you give it.",
        "advice": "Add tests for its edge cases to keep it safe.",
        "example": "", "line": None, "others": [],
    }
