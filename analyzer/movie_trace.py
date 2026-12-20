"""Code Movie: run ONE function from the user's file on small sample data,
record every line that runs, and describe each step in plain words.

Nothing here is invented: every step, value and sentence comes from a real
run of the user's own function. The run happens in a child process with a
time limit, and only plain functions, simple constants and safe imports from
the file are loaded (the rest of the file is never executed).
"""

import ast
import io
import json
import subprocess
import sys
from pathlib import Path

MAX_STEPS = 80
MAX_SEQ = 10
MAX_CUBES = 5
CAPS = {2: (8, 8), 3: (4, 6, 6), 4: (3, 3, 6, 6)}
TIME_LIMIT = 8

SAFE_MODULES = {
    "math", "collections", "itertools", "functools", "re", "string", "statistics",
    "heapq", "bisect", "operator", "decimal", "fractions", "datetime", "copy",
    "typing", "dataclasses", "enum", "random", "json",
}
RISKY_NAMES = {
    "open", "exec", "eval", "compile", "input", "__import__", "breakpoint", "exit",
    "quit", "globals", "builtins", "os", "sys", "subprocess", "socket", "shutil",
    "requests", "urllib", "http", "pathlib", "tempfile", "ctypes", "multiprocessing",
    "threading", "sqlite3", "pickle", "importlib", "signal", "webbrowser", "asyncio",
}
OPS = {ast.Add: "+", ast.Sub: "-", ast.Mult: "*", ast.Div: "/", ast.FloorDiv: "//",
       ast.Mod: "%", ast.Pow: "**"}
LIST_METHODS = {"append", "extend", "pop", "sort", "insert", "remove", "reverse", "index", "count"}
DICT_METHODS = {"items", "keys", "values", "get", "setdefault", "update"}
STR_METHODS = {"upper", "lower", "split", "strip", "join", "replace", "startswith",
               "endswith", "isdigit", "isalpha", "title", "format", "find"}
STR_HINTS = ("word", "name", "string", "text", "label", "token", "sentence", "msg", "line")
LIST_HINTS = ("price", "score", "num", "value", "item", "data", "arr", "list", "seq", "amount", "cost")

TIPS = {
    ast.Assign: "Assignment: store a value under a name.",
    ast.AnnAssign: "Assignment: store a value under a name.",
    ast.AugAssign: "Update a variable using its old value.",
    ast.For: "A for loop repeats its block once for each item.",
    ast.While: "A while loop repeats as long as its condition is true.",
    ast.If: "An if runs its block only when the condition is true.",
    ast.Return: "return hands the answer back and ends the function.",
    ast.Expr: "Run a call or an expression.",
    ast.Break: "break leaves the loop right now.",
    ast.Continue: "continue jumps straight to the next round.",
    ast.Raise: "raise stops the function with an error.",
    ast.Pass: "pass does nothing.",
}


# ------------------------------------------------------------------ helpers

def _r(value, limit=40):
    if isinstance(value, (list, tuple, set, dict, str)) and len(value) > 200:
        return "<%s of %d>" % (type(value).__name__, len(value))
    try:
        text = repr(value)
    except Exception:
        text = "<%s>" % type(value).__name__
    return text if len(text) <= limit else text[:limit - 1] + "\u2026"


def _clip(text, limit):
    return text if len(text) <= limit else text[:limit - 1] + "\u2026"


def _num(value):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    if value != value or value in (float("inf"), float("-inf")):
        return None
    return value


def _safe(value):
    data = {"r": _r(value)}
    number = _num(value)
    dims = _dims(value) if isinstance(value, (list, tuple)) else []

    if number is not None:
        data["n"] = number
    elif 2 <= len(dims) <= 4:
        # 2D / 3D / 4D arrays: keep a capped copy of every cell for the stage
        data["dims"] = dims
        data["grid"] = _cells(value, CAPS[len(dims)])
    elif isinstance(value, (list, tuple, str)) and len(value) > 0:
        data["seq"] = [[_r(item, 10), _num(item)] for item in list(value)[:MAX_SEQ]]
        data["len"] = len(value)

    return data


def _dims(value):
    out = []
    while isinstance(value, (list, tuple)) and len(value) > 0:
        out.append(len(value))
        value = value[0]
    return out


def _cells(value, caps):
    if not caps or not isinstance(value, (list, tuple)):
        return [_r(value, 6), _num(value)]
    return [_cells(item, caps[1:]) for item in list(value)[:caps[0]]]


def _flat(cells):
    if len(cells) == 2 and isinstance(cells[0], str):
        yield cells
    else:
        for c in cells:
            yield from _flat(c)


def _depth(fn, name, seen=None):
    """How many [..] levels does the function use on this name? 2 = 2D, 3 = 3D..."""
    seen = (seen or set()) | {name}
    best = 0
    for n in ast.walk(fn):
        if isinstance(n, ast.Subscript):
            d, cur = 0, n
            while isinstance(cur, ast.Subscript):
                sl = cur.slice
                d += len(sl.elts) if isinstance(sl, ast.Tuple) else 1
                cur = cur.value
            if _isname(cur, name):
                best = max(best, d)
        elif isinstance(n, (ast.For, ast.comprehension)) and _isname(n.iter, name) \
                and isinstance(n.target, ast.Name) and n.target.id not in seen:
            best = max(best, 1 + _depth(fn, n.target.id, seen))
    return best


def _isname(node, name):
    return isinstance(node, ast.Name) and node.id == name


def _names_in(node):
    return {n.id for n in ast.walk(node) if isinstance(n, ast.Name)}


def _top_function(tree, name):
    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name == name:
            return node
    return None


def _unsafe_reason(node):
    if isinstance(node, ast.AsyncFunctionDef):
        return "it is async, which the movie cannot play"
    if node.decorator_list:
        return "it has a decorator"

    for n in ast.walk(node):
        if isinstance(n, (ast.Yield, ast.YieldFrom)):
            return "it is a generator"
        if isinstance(n, ast.Name) and n.id in RISKY_NAMES:
            return "it uses %s, which can touch files, the network or the system" % n.id
        if isinstance(n, ast.Import):
            for alias in n.names:
                if alias.name.split(".")[0] not in SAFE_MODULES:
                    return "it imports %s" % alias.name
        if isinstance(n, ast.ImportFrom):
            if (n.module or "").split(".")[0] not in SAFE_MODULES:
                return "it imports from %s" % n.module

    return None


# ------------------------------------------------------------ sample inputs

def _usage_kind(fn, name):
    kinds = set()

    for n in ast.walk(fn):
        if isinstance(n, ast.For) and _isname(n.iter, name):
            kinds.add("list")
        elif isinstance(n, ast.comprehension) and _isname(n.iter, name):
            kinds.add("list")
        elif isinstance(n, ast.Subscript) and _isname(n.value, name):
            sl = n.slice
            if isinstance(sl, ast.Constant) and isinstance(sl.value, str):
                kinds.add("dict")
            else:
                kinds.add("list")
        elif isinstance(n, ast.Call):
            f = n.func
            args_named = any(_isname(a, name) for a in n.args)
            if isinstance(f, ast.Name):
                if f.id in ("len", "sum", "sorted", "max", "min", "reversed", "enumerate",
                            "list", "set", "tuple") and args_named:
                    kinds.add("list")
                if f.id == "range" and args_named:
                    kinds.add("int")
            elif isinstance(f, ast.Attribute) and _isname(f.value, name):
                if f.attr in DICT_METHODS:
                    kinds.add("dict")
                elif f.attr in STR_METHODS:
                    kinds.add("str")
                elif f.attr in LIST_METHODS:
                    kinds.add("list")
        elif isinstance(n, ast.Compare):
            for op, comp in zip(n.ops, n.comparators):
                if isinstance(op, (ast.In, ast.NotIn)) and _isname(comp, name):
                    kinds.add("list")

        if isinstance(n, (ast.BinOp, ast.Compare)):
            if isinstance(n, ast.BinOp):
                pairs = [(n.left, n.right), (n.right, n.left)]
            else:
                others = n.comparators
                pairs = [(n.left, o) for o in others] + [(o, n.left) for o in others]
            for mine, other in pairs:
                if _isname(mine, name) and isinstance(other, ast.Constant):
                    if isinstance(other.value, str):
                        kinds.add("str")
                    elif isinstance(other.value, (int, float)) and not isinstance(other.value, bool):
                        kinds.add("int")

    for kind in ("dict", "str", "list", "int"):
        if kind in kinds:
            return kind
    return None


def _kind_for(fn, arg):
    deep = _depth(fn, arg.arg)
    if arg.annotation is not None:
        text = ast.unparse(arg.annotation).lower()
        if text.count("list[") >= 2:
            return "nd%d" % min(text.count("list["), 4)
        for key, kind in (("dict", "dict"), ("str", "str"), ("bool", "bool"), ("float", "float"),
                          ("int", "int"), ("list", "list"), ("sequence", "list"),
                          ("iterable", "list"), ("tuple", "list"), ("set", "list")):
            if key in text:
                return kind

    if deep >= 2:
        return "nd%d" % min(deep, 4)

    kind = _usage_kind(fn, arg.arg)
    if kind:
        return kind

    low = arg.arg.lower()
    if low.startswith(("is_", "has_")) or low == "flag":
        return "bool"
    if any(h in low for h in STR_HINTS) or low in ("s", "t"):
        return "str"
    if any(h in low for h in LIST_HINTS) or low.endswith("s"):
        return "list"
    return "int"


def _nested(depth):
    shape = {2: (3, 3), 3: (2, 3, 3), 4: (2, 2, 2, 2)}[depth]

    def make(level, idx):
        if level == len(shape):
            return (sum(idx) * 2 + idx[-1] * 3) % 9 + 1
        return [make(level + 1, idx + (i,)) for i in range(shape[level])]

    return make(0, ())


def _sample(kind, name, texty):
    low = name.lower()
    if kind.startswith("nd"):
        return _nested(int(kind[2:]))
    if kind == "list":
        return ["apple", "kiwi", "fig", "plum"] if texty else [4, 9, 2, 7, 5]
    if kind == "str":
        return "hello"
    if kind == "dict":
        return {"a": 1, "b": 2, "c": 3}
    if kind == "bool":
        return True
    if kind == "float":
        return 2.5
    for hint, value in (("year", 2000), ("age", 20), ("month", 6), ("day", 15), ("percent", 20)):
        if hint in low:
            return value
    return 5


def _params(fn):
    """Return [(arg_node, default_node_or_None, keyword_only)] without *args/**kwargs."""
    a = fn.args
    positional = list(a.posonlyargs) + list(a.args)
    defaults = [None] * (len(positional) - len(a.defaults)) + list(a.defaults)
    items = [(arg, d, False) for arg, d in zip(positional, defaults)]
    items += [(arg, d, True) for arg, d in zip(a.kwonlyargs, a.kw_defaults)]
    return items


def _variants(fn):
    """Sample inputs. Second variant uses text items for list inputs, in case
    the numbers made the function fail."""
    params = _params(fn)
    out = []

    for texty in (False, True):
        args, kwargs, shown = [], {}, []
        has_list = False

        for arg, default, kwonly in params:
            value = None
            used_default = False

            if default is not None:
                try:
                    value = ast.literal_eval(default)
                    used_default = value is not None
                except Exception:
                    used_default = False

            if not used_default:
                kind = _kind_for(fn, arg)
                has_list = has_list or kind == "list" or kind.startswith("nd")
                value = _sample(kind, arg.arg, texty)

            if kwonly:
                kwargs[arg.arg] = value
            else:
                args.append(value)

            shown.append("%s = %s" % (arg.arg, _r(value, 60)))

        if texty and not has_list:
            break

        out.append((args, kwargs, shown))

    return out


# ------------------------------------------------------------------ tracing

class _Stop(BaseException):
    pass


def _load_namespace(tree, file):
    keep = []

    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.ClassDef)):
            keep.append(node)
        elif isinstance(node, ast.Import):
            if all(a.name.split(".")[0] in SAFE_MODULES for a in node.names):
                keep.append(node)
        elif isinstance(node, ast.ImportFrom):
            if (node.module or "").split(".")[0] in SAFE_MODULES and node.level == 0:
                keep.append(node)
        elif isinstance(node, (ast.Assign, ast.AnnAssign)) and node.value is not None:
            try:
                ast.literal_eval(node.value)
                keep.append(node)
            except Exception:
                pass

    module = ast.Module(body=keep, type_ignores=[])
    ast.fix_missing_locations(module)
    namespace = {"__name__": "codescale_movie", "__file__": file}
    exec(compile(module, file, "exec"), namespace)
    return namespace


def _trace_once(fn, variant):
    args, kwargs, _shown = variant
    target = fn.__code__
    events = []
    state = {"started": False, "truncated": False}

    def snap(frame):
        out = {}
        for key, value in list(frame.f_locals.items()):
            if not key.startswith("__"):
                out[key] = _safe(value)
        return out

    def local(frame, event, arg):
        if event == "line":
            if len(events) >= MAX_STEPS:
                state["truncated"] = True
                raise _Stop()
            events.append({"kind": "line", "line": frame.f_lineno, "vars": snap(frame)})
        elif event == "return":
            events.append({"kind": "return", "line": frame.f_lineno, "vars": snap(frame),
                           "ret": _safe(arg)})
        return local

    def glob(frame, event, arg):
        if event == "call" and frame.f_code is target and not state["started"]:
            state["started"] = True
            return local
        return None

    crash = None
    real_out = sys.stdout
    sys.stdout = io.StringIO()
    old = sys.gettrace()
    sys.settrace(glob)

    try:
        fn(*args, **kwargs)
    except _Stop:
        pass
    except Exception as error:
        crash = error
    finally:
        sys.settrace(old)
        sys.stdout = real_out

    return {"events": events, "crash": crash, "truncated": state["truncated"]}


# ---------------------------------------------------------------- narration

def _src(lines, number):
    text = lines[number - 1].strip() if 0 < number <= len(lines) else ""
    return text if len(text) <= 60 else text[:59] + "\u2026"


def _describe(node, text, before, after, nxt_line, ret_r):
    def b(name):
        return before.get(name, {}).get("r")

    def a(name):
        return after.get(name, {}).get("r")

    changed = [k for k in after if (k not in before or before[k]["r"] != after[k]["r"]) and "dims" not in after[k]]
    tail = ""
    if changed:
        tail = " Now " + ", ".join("`%s` = %s" % (k, a(k)) for k in changed[:3]) + "."

    entered = bool(node is not None and hasattr(node, "body") and node.body
                   and nxt_line == node.body[0].lineno and node.body[0].lineno != node.lineno)

    if isinstance(node, (ast.Assign, ast.AnnAssign)):
        targets = node.targets if isinstance(node, ast.Assign) else [node.target]
        if len(targets) == 1 and isinstance(targets[0], ast.Name):
            t = targets[0].id
            if t not in before:
                return "Create `%s` and set it to %s." % (t, a(t))
            if b(t) != a(t):
                return "`%s` changes from %s to %s." % (t, b(t), a(t))
            return "`%s` is set to %s again (same value)." % (t, a(t))
        return ("Change a cell: `%s`.%s" if isinstance(targets[0], ast.Subscript) else "Run `%s`.%s") % (text, tail)

    if isinstance(node, ast.AugAssign) and isinstance(node.target, ast.Subscript):
        return "Change a cell: `%s`.%s" % (text, tail)

    if isinstance(node, ast.AugAssign) and isinstance(node.target, ast.Name):
        t = node.target.id
        return "`%s` goes from %s to %s (`%s`)." % (t, b(t), a(t), text)

    if isinstance(node, ast.For):
        it = ast.unparse(node.iter)
        if entered:
            names = [n.id for n in ast.walk(node.target) if isinstance(n, ast.Name)]
            got = ", ".join("`%s` = %s" % (n, a(n)) for n in names)
            return "Take the next item from `%s`: %s." % (it, got)
        return "No items are left in `%s`, so the loop ends." % it

    if isinstance(node, ast.While):
        test = ast.unparse(node.test)
        if entered:
            return "Is `%s` still true? Yes, so the loop runs again." % test
        return "Is `%s` still true? No, so the loop stops." % test

    if isinstance(node, ast.If):
        test = ast.unparse(node.test)
        if node.body[0].lineno == node.lineno:
            return "Check `%s`." % test
        if entered:
            return "Is `%s` true? Yes, so this branch runs." % test
        return "Is `%s` true? No, so this branch is skipped." % test

    if isinstance(node, ast.Return):
        return "Hand back %s." % ret_r

    if isinstance(node, ast.Break):
        return "Leave the loop now."
    if isinstance(node, ast.Continue):
        return "Skip to the next round of the loop."
    if isinstance(node, ast.Raise):
        return "Raise an error: `%s`." % text

    return "Run `%s`.%s" % (text, tail)


def _build(fn_node, source, variant, run):
    lines = source.splitlines()
    def_line = fn_node.lineno
    end_line = fn_node.end_lineno
    code = lines[def_line - 1:end_line]

    stmt_at = {}
    for n in ast.walk(fn_node):
        if isinstance(n, ast.stmt) and n is not fn_node:
            stmt_at[n.lineno] = n

    events = run["events"]
    full_events = [e for e in events if e["kind"] == "line"]
    line_events = full_events
    if run["truncated"] and full_events:
        line_events = full_events[:-1]  # the last line has no recorded result
    ret_event = next((e for e in events if e["kind"] == "return"), None)
    crash = run["crash"]

    # Which input is a sequence? That is the row of cubes.
    seq_name = None
    first_vars = line_events[0]["vars"] if line_events else {}
    for arg, _d, _k in _params(fn_node):
        if "seq" in first_vars.get(arg.arg, {}):
            seq_name = arg.arg
            break

    # 2D / 3D / 4D array: an input first, else the first nested list the function builds
    grid_name, ndim, dims, gshape = None, 0, [], []
    cands = [a.arg for a, _d, _k in _params(fn_node)]
    for ev in line_events:
        for name, d in ev["vars"].items():
            if "grid" in d and name not in cands:
                cands.append(name)
    for name in cands:
        if any("grid" in ev["vars"].get(name, {}) for ev in line_events):
            grid_name = name
            break
    if grid_name:
        seq_name = None
        gd = next(ev["vars"][grid_name] for ev in line_events if "grid" in ev["vars"].get(grid_name, {}))
        dims, ndim, cell = gd["dims"], len(gd["dims"]), gd["grid"]
        for _ in dims:
            gshape.append(len(cell))
            cell = cell[0] if cell else []
    loops = sorted((n.lineno, n.target.id) for n in ast.walk(fn_node)
                   if isinstance(n, ast.For) and isinstance(n.target, ast.Name)
                   and isinstance(n.iter, ast.Call) and _isname(n.iter.func, "range"))
    idx_names = [name for _ln, name in loops]

    steps = []
    param_text = ", ".join(v.split(" = ")[0] for v in variant[2])
    steps.append({
        "ln": 0,
        "say": "The function `%s` is called with %s." % (fn_node.name, "; ".join(variant[2]) or "no inputs"),
        "tip": "def starts the function and names its inputs.",
        "after": first_vars, "node": None, "i_hint": None,
    })

    all_events = full_events + ([ret_event] if ret_event else [])
    for k, ev in enumerate(line_events):
        nxt = all_events[k + 1] if k + 1 < len(all_events) else None
        after = nxt["vars"] if nxt else ev["vars"]
        nxt_line = nxt["line"] if nxt and nxt["kind"] == "line" else None
        ret_r = nxt["ret"]["r"] if nxt and nxt["kind"] == "return" else "None"
        node = stmt_at.get(ev["line"])
        text = _src(lines, ev["line"])
        before = ev["vars"]

        say = _describe(node, text, before, after, nxt_line, ret_r) if node else "Run `%s`." % text
        steps.append({
            "ln": ev["line"] - def_line,
            "say": say,
            "tip": TIPS.get(type(node), "Run this line.") if node else "Run this line.",
            "after": after, "node": node, "ret": ret_r if isinstance(node, ast.Return) else None,
        })

    ret_r = ret_event["ret"]["r"] if ret_event and not crash else None

    if crash:
        last = steps[-1]
        last["say"] = "This line stopped with %s: %s" % (type(crash).__name__, _clip(str(crash), 120))
        last["bad"] = True
        last["ans"] = "Stopped with an error"
        last["why"] = "%s: %s" % (type(crash).__name__, _clip(str(crash), 160))
    elif run["truncated"]:
        last = steps[-1]
        last["ans"] = "Shortened to %d steps" % MAX_STEPS
        last["why"] = "The movie stops here to stay short. The function keeps going after this point."
    elif ret_event is not None:
        last = steps[-1]
        if not isinstance(last.get("node"), ast.Return):
            steps.append({
                "ln": len(code) - 1,
                "say": "The function reaches its end and gives back %s." % ret_r,
                "tip": "A function without return gives back None.",
                "after": ret_event["vars"], "node": None,
            })
            last = steps[-1]
        last["ans"] = "Result: %s" % ret_r
        last["why"] = "%s() ran %d lines and handed back %s." % (fn_node.name, len(line_events), ret_r)

    # Cube data: current loop item, plus numeric variables.
    cube_names = []
    for s in steps:
        for name, d in s["after"].items():
            if name != seq_name and name != grid_name and "n" in d and name not in cube_names and len(cube_names) < MAX_CUBES:
                cube_names.append(name)

    scale = 1.0
    max_len = 0
    counters = {}
    cur_i = -1
    prev_after = {}
    out_steps = []
    total = len(steps)

    for n, s in enumerate(steps):
        after = s["after"]
        node = s.get("node")
        seq = None
        if seq_name and seq_name in after and "seq" in after[seq_name]:
            seq = after[seq_name]["seq"]
            max_len = max(max_len, len(seq))
            for _r2, num in seq:
                if num is not None:
                    scale = max(scale, abs(num))

        if isinstance(node, ast.For) and seq_name and seq_name in _names_in(node.iter):
            entered = "Take the next item" in s["say"]
            key = id(node)
            if entered:
                counters[key] = counters.get(key, -1) + 1
                cur_i = counters[key]
            else:
                counters[key] = -1
                cur_i = after[seq_name].get("len", len(seq or [])) if seq_name in after else -1

        cur = []
        if grid_name:
            gd = after.get(grid_name, {})
            for who in idx_names:
                v = after.get(who, {}).get("n")
                q = len(cur)
                if q < ndim and isinstance(v, int) and 0 <= v < dims[q]:
                    cur.append(v)
            for _r2, num in _flat(gd["grid"]) if gd.get("grid") else []:
                if num is not None:
                    scale = max(scale, abs(num))

        nums = [after.get(name, {}).get("n") for name in cube_names]
        for num in nums:
            if num is not None:
                scale = max(scale, abs(num))
        changed = [i for i, name in enumerate(cube_names)
                   if after.get(name, {}).get("r") != prev_after.get(name, {}).get("r")]
        prev_after = after

        if cur_i >= 0 and seq_name and seq_name in after:
            bd = "Item %d of %d" % (min(cur_i + 1, after[seq_name].get("len", 0)), after[seq_name].get("len", 0))
        else:
            bd = "Step %d of %d" % (n + 1, total)

        item = {
            "ln": s["ln"], "say": s["say"], "tip": s["tip"], "bd": bd,
            "v": {k: v["r"] for k, v in list(after.items())[:8]},
            "seq": seq, "i": cur_i, "nums": nums, "chg": changed,
        }
        if grid_name:
            item["grid"] = after.get(grid_name, {}).get("grid")
            item["cur"] = cur
        for key in ("ans", "why", "bad"):
            if key in s:
                item[key] = s[key]
        out_steps.append(item)

    kinds = {type(n) for n in ast.walk(fn_node)}
    calls_self = any(isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id == fn_node.name
                     for n in ast.walk(fn_node))
    recap, idea = [], None
    if calls_self:
        idea = "A function that calls itself solves a big problem by solving smaller copies of it."
        recap.append("The function calls itself on a smaller input.")
    if ast.For in kinds:
        idea = idea or "A for loop repeats the same lines for every item, one after another."
        recap.append("A for loop repeats its lines once per item.")
    if ast.While in kinds:
        idea = idea or "A while loop keeps repeating until its condition turns false."
        recap.append("A while loop repeats until its condition is false.")
    if ast.If in kinds:
        idea = idea or "An if decides which lines run, based on the values at that moment."
        recap.append("An if chooses which lines run.")
    recap.append("Variables change as lines run, and return hands the result back.")
    idea = idea or "A function takes inputs, runs its lines in order, and hands back a result."

    count = len(out_steps)
    return {
        "status": "success",
        "function": fn_node.name,
        "signature": "%s(%s)" % (fn_node.name, ast.unparse(fn_node.args)),
        "sample": variant[2],
        "idea": idea,
        "recap": recap[:4],
        "level": "Short" if count <= 12 else "Medium" if count <= 40 else "Long",
        "code": code,
        "cubes": cube_names,
        "seq_name": seq_name,
        "max_len": max_len,
        "scale": scale,
        "steps": out_steps,
        "truncated": bool(run["truncated"]),
        "params": param_text,
        "first_line": fn_node.lineno,
        "grid_name": grid_name,
        "ndim": ndim,
        "dims": dims,
        "gshape": gshape,
    }


# ------------------------------------------------------------------ public

def movie_list(source):
    try:
        tree = ast.parse(source)
    except SyntaxError as error:
        return {"status": "success", "functions": [],
                "syntax_error": "Line %s: %s" % (error.lineno, error.msg)}

    out = []
    for node in tree.body:
        if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            continue
        reason = _unsafe_reason(node)
        sample = ""
        if not reason:
            variants = _variants(node)
            sample = "; ".join(variants[0][2]) if variants else "no inputs"
        out.append({
            "name": node.name,
            "signature": "%s(%s)" % (node.name, ast.unparse(node.args)),
            "line": node.lineno,
            "ok": reason is None,
            "reason": ("Not played: " + reason) if reason else "",
            "sample": sample,
        })

    return {"status": "success", "functions": out}


def movie_trace(file, function):
    package_parent = str(Path(__file__).resolve().parent.parent)

    try:
        done = subprocess.run(
            [sys.executable, "-m", "analyzer.movie_trace"],
            input=json.dumps({"file": file, "function": function}),
            capture_output=True, text=True, timeout=TIME_LIMIT, cwd=package_parent,
        )
    except subprocess.TimeoutExpired:
        return {"status": "success", "failed": True,
                "friendly": "%s() kept running for more than %d seconds on the sample data, "
                            "so it may never stop. A movie needs a function that finishes." % (function, TIME_LIMIT)}

    try:
        return json.loads(done.stdout)
    except Exception:
        return {"status": "success", "failed": True,
                "friendly": "The movie could not be made. " + (done.stderr or "")[-300:].strip()}


def _failed(text):
    return {"status": "success", "failed": True, "friendly": text}


def _child():
    request = json.load(sys.stdin)
    real = sys.stdout
    sys.stdout = io.StringIO()

    try:
        file, name = request["file"], request["function"]
        source = Path(file).read_text(encoding="utf-8")
        tree = ast.parse(source)
        node = _top_function(tree, name)

        if node is None:
            result = _failed("%s() was not found in this file." % name)
        elif _unsafe_reason(node):
            result = _failed("%s() was not played because %s." % (name, _unsafe_reason(node)))
        else:
            fn = _load_namespace(tree, file)[name]
            run = variant = None

            for candidate in _variants(node):
                attempt = _trace_once(fn, candidate)
                if run is None:
                    run, variant = attempt, candidate
                if not attempt["crash"]:
                    run, variant = attempt, candidate
                    break
                if not isinstance(attempt["crash"], (TypeError, AttributeError, ValueError)):
                    break

            if not run["events"]:
                crash = run["crash"]
                result = _failed(
                    "%s() stopped before running a line: %s" % (name, _r(str(crash), 160))
                    if crash else "%s() did not run any lines." % name)
            else:
                result = _build(node, source, variant, run)
    except Exception as error:
        result = _failed("The movie could not be made: %s" % _r(str(error), 200))

    sys.stdout = real
    print(json.dumps(result, default=str))


if __name__ == "__main__":
    _child()