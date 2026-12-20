#!/usr/bin/env python3
"""CodeScale SDI scanner: deterministic, evidence-based, read-only.

Usage: python sdi_scan.py <root>   (JSON on stdin: {"files": ["rel/path.py", ...]})
Only files listed on stdin are opened. Output is one JSON document on stdout.
Rules are AST patterns. Each finding carries file, line and the source lines
that triggered it. Nothing here estimates, scores or executes anything.
"""
import ast
import json
import os
import re
import sys

MAX_BYTES = 500_000
HTTP = {"get", "post", "put", "patch", "delete", "head", "request"}
ROUTE = {"get", "post", "put", "patch", "delete", "route", "head", "options"}
MUTATING = {"post", "put", "patch", "delete"}
AUTH_RE = re.compile(r"auth|login_required|require|permission|jwt|token|current_user|security|protected", re.I)
PUBLIC_RE = re.compile(r"login|logout|signin|signup|register|health|ping|status|docs|openapi|static|metrics|oauth|callback|webhook|favicon", re.I)
PRIVATE_RE = re.compile(r"order|account|user|payment|admin|profile|transaction|balance|invoice|customer|me\b", re.I)
DB_RECV = re.compile(r"(^|_)(db|session|cursor|conn|connection|collection|repo|repository|engine|database)($|_)", re.I)
DB_CALLS = {"execute", "get", "filter", "filter_by", "first", "one", "fetchone", "fetchall", "query", "find_one", "find", "count"}
PAY_FUNCS = {"charge", "capture", "payout", "transfer", "create_charge", "create_payment", "create_transfer", "refund"}
PAY_RECV = re.compile(r"stripe|gateway|payment|paypal|razorpay|braintree|adyen|square|charge|transfer|checkout", re.I)
SQL_RE = re.compile(r"\b(select|insert|update|delete)\b", re.I)
BOUNDING = {"limit", "first", "one", "one_or_none", "filter", "filter_by", "where", "get", "paginate", "offset", "exclude", "slice", "scalar", "scalar_one"}
FRAMEWORKS = {"flask", "fastapi", "django", "starlette", "aiohttp", "tornado", "sanic", "bottle"}
STORES = {"sqlalchemy", "psycopg2", "psycopg", "pymongo", "redis", "mysql", "pymysql", "sqlite3", "boto3", "celery", "kafka", "pika", "elasticsearch", "motor", "asyncpg"}
EXTERNAL = {"requests", "httpx", "stripe", "paypalrestsdk", "razorpay", "braintree", "twilio", "sendgrid", "boto3", "openai"}
STDLIB = set(getattr(sys, "stdlib_module_names", ()))


def chain(node):
    """Attribute names (outermost last) and the root Name of a call chain."""
    names = []
    while True:
        if isinstance(node, ast.Call):
            node = node.func
        elif isinstance(node, ast.Attribute):
            names.append(node.attr)
            node = node.value
        elif isinstance(node, ast.Name):
            return names[::-1], node.id
        else:
            return names[::-1], None


def kw_names(call):
    return {k.arg for k in call.keywords if k.arg}


def has_star_kwargs(call):
    return any(k.arg is None for k in call.keywords)


def unparse(node):
    try:
        return ast.unparse(node)
    except Exception:
        return ""


class Scanner(ast.NodeVisitor):
    def __init__(self, rel, src):
        self.rel, self.lines, self.findings, self.routes = rel, src.splitlines(), [], []
        self.loop = 0
        self.seen = set()
        self.guarded_routers = set()
        self.global_guard = False
        self.src = src

    # ---- helpers
    def snippet(self, node):
        a, b = node.lineno, getattr(node, "end_lineno", node.lineno)
        return "\n".join(self.lines[a - 1:min(b, a + 2)])

    def add(self, rule, node, fix=None):
        key = (rule, node.lineno)
        if key in self.seen:
            return
        self.seen.add(key)
        f = {"id": "%s:%s:%d" % (rule, self.rel, node.lineno), "rule": rule, "file": self.rel, "line": node.lineno,
             "end_line": getattr(node, "end_lineno", node.lineno), "snippet": self.snippet(node), "basis": "ast-pattern"}
        if fix:
            f["fix"] = fix
        self.findings.append(f)

    def single_line(self, node):
        return node.lineno == getattr(node, "end_lineno", node.lineno)

    # ---- loops
    def _loop(self, node):
        self.loop += 1
        self.generic_visit(node)
        self.loop -= 1

    visit_For = visit_AsyncFor = visit_While = _loop
    visit_ListComp = visit_SetComp = visit_DictComp = visit_GeneratorExp = _loop

    # ---- module-level facts about guards
    def visit_Assign(self, node):
        if isinstance(node.value, ast.Call) and "dependencies" in kw_names(node.value):
            for t in node.targets:
                if isinstance(t, ast.Name):
                    self.guarded_routers.add(t.id)
        self.generic_visit(node)

    # ---- routes
    def _func(self, node):
        for d in node.decorator_list:
            if "before_request" in unparse(d) or "before_app_request" in unparse(d):
                self.global_guard = True
        self._route(node)
        self.generic_visit(node)

    visit_FunctionDef = visit_AsyncFunctionDef = _func

    def _route(self, fn):
        for d in fn.decorator_list:
            call = d if isinstance(d, ast.Call) else None
            target = d.func if call else d
            if not isinstance(target, ast.Attribute) or target.attr not in ROUTE:
                continue
            names, root = chain(target)
            if not root or not re.search(r"app|router|bp|blueprint|api", root, re.I):
                continue
            method = target.attr
            path = ""
            if call and call.args and isinstance(call.args[0], ast.Constant) and isinstance(call.args[0].value, str):
                path = call.args[0].value
            if method == "route" and call:
                for k in call.keywords:
                    if k.arg == "methods" and isinstance(k.value, (ast.List, ast.Tuple)):
                        ms = [unparse(e).strip("'\"").lower() for e in k.value.elts]
                        method = next((m for m in ms if m in MUTATING), ms[0] if ms else "get")
            others = [x for x in fn.decorator_list if x is not d]
            guarded = any(AUTH_RE.search(unparse(x)) for x in others)
            if call and any(k.arg == "dependencies" or (k.arg and AUTH_RE.search(k.arg)) for k in call.keywords):
                guarded = True
            for a in fn.args.args + fn.args.kwonlyargs:
                if a.annotation is not None and AUTH_RE.search(unparse(a.annotation)):
                    guarded = True
            for df in fn.args.defaults + fn.args.kw_defaults:
                if df is not None and AUTH_RE.search(unparse(df)):
                    guarded = True
            if root in self.guarded_routers:
                guarded = True
            self.routes.append({"method": method.upper(), "path": path, "file": self.rel, "line": fn.lineno, "guarded": guarded})
            interesting = method in MUTATING or PRIVATE_RE.search(path or fn.name)
            if not guarded and not self.global_guard and interesting and not PUBLIC_RE.search(path or fn.name):
                self.add("unauthenticated-route", fn)

    # ---- calls
    def visit_Call(self, node):
        names, root = chain(node)
        last = names[-1] if names else (node.func.id if isinstance(node.func, ast.Name) else "")
        self._unbounded(node, names, root, last)
        if self.loop:
            if root in ("requests", "httpx") and last in HTTP:
                self.add("http-in-loop", node)
            elif last in DB_CALLS and ((root and DB_RECV.search(root)) or "objects" in names or "query" in names[:-1]):
                self.add("query-in-loop", node)
        if root == "requests" and last in HTTP and "timeout" not in kw_names(node) and not has_star_kwargs(node):
            fix = None
            if self.single_line(node):
                line = self.lines[node.lineno - 1]
                end = node.end_col_offset
                if end <= len(line) and line[end - 1] == ")":
                    sep = ", " if (node.args or node.keywords) else ""
                    fix = {"line": node.lineno, "before": line, "after": line[:end - 1] + sep + "timeout=10" + line[end - 1:]}
            self.add("missing-timeout", node, fix)
        self._payment(node, names, root, last)
        self._sql(node, last)
        self.generic_visit(node)

    def _unbounded(self, node, names, root, last):
        if last == "all" and not node.args and not set(names[:-1]) & BOUNDING:
            if "query" in names or "objects" in names:
                fix = None
                line = self.lines[node.lineno - 1] if self.single_line(node) else ""
                if line.count(".all()") == 1:
                    after = line.replace(".all()", ".limit(100).all()") if "query" in names else line.replace(".all()", ".all()[:100]")
                    fix = {"line": node.lineno, "before": line, "after": after}
                self.add("unbounded-query", node, fix)
        if last == "fetchall" and isinstance(node.func, ast.Attribute) and isinstance(node.func.value, ast.Call):
            inner = node.func.value
            if isinstance(inner.func, ast.Attribute) and inner.func.attr == "execute" and inner.args:
                a0 = inner.args[0]
                if isinstance(a0, ast.Constant) and isinstance(a0.value, str):
                    s = a0.value.lower()
                    if re.match(r"\s*select\b", s) and " where " not in s and " limit " not in s:
                        self.add("unbounded-query", node)

    def _payment(self, node, names, root, last):
        if has_star_kwargs(node):
            return
        recv = " ".join(names[:-1] + ([root] if root else []))
        hit = last in PAY_FUNCS and PAY_RECV.search(recv)
        hit = hit or (last == "create" and re.search(r"charge|paymentintent|transfer|payout", recv, re.I))
        if hit and not any("idempot" in k.lower() for k in kw_names(node)):
            self.add("non-idempotent-payment", node)

    def _sql(self, node, last):
        if last not in ("execute", "executemany", "raw", "text") or not node.args:
            return
        a0, bad = node.args[0], False
        if isinstance(a0, ast.JoinedStr):
            bad = any(isinstance(v, ast.FormattedValue) for v in a0.values) and SQL_RE.search("".join(v.value for v in a0.values if isinstance(v, ast.Constant) and isinstance(v.value, str)))
        elif isinstance(a0, ast.BinOp) and isinstance(a0.op, (ast.Mod, ast.Add)):
            consts = [n.value for n in ast.walk(a0) if isinstance(n, ast.Constant) and isinstance(n.value, str)]
            bad = bool(SQL_RE.search(" ".join(consts))) and any(not isinstance(n, ast.Constant) for n in ast.walk(a0) if n is not a0 and not isinstance(n, (ast.Mod, ast.Add)))
        elif isinstance(a0, ast.Call) and isinstance(a0.func, ast.Attribute) and a0.func.attr == "format" and isinstance(a0.func.value, ast.Constant):
            bad = bool(SQL_RE.search(str(a0.func.value.value))) and bool(a0.args or a0.keywords)
        if bad:
            self.add("sql-injection-risk", node)

    def visit_ExceptHandler(self, node):
        broad = node.type is None or (isinstance(node.type, ast.Name) and node.type.id in ("Exception", "BaseException"))
        if broad and all(isinstance(s, (ast.Pass, ast.Continue)) or (isinstance(s, ast.Expr) and isinstance(s.value, ast.Constant)) for s in node.body):
            self.add("swallowed-exception", node)
        self.generic_visit(node)


def safe_join(root, rel):
    p = os.path.realpath(os.path.join(root, rel))
    r = os.path.realpath(root)
    return p if p == r or p.startswith(r + os.sep) else None


def scan(root, files):
    findings, routes, errors, skipped = [], [], [], []
    imports, stats = set(), {"loc": 0}
    local = {os.path.splitext(f.split("/")[0])[0] for f in files}
    for rel in files:
        rel = rel.replace("\\", "/")
        p = safe_join(root, rel)
        if not p or not rel.endswith(".py"):
            skipped.append({"file": rel, "reason": "outside the project or not a Python file"})
            continue
        try:
            if os.path.getsize(p) > MAX_BYTES:
                skipped.append({"file": rel, "reason": "larger than 500 KB"})
                continue
            with open(p, encoding="utf-8", errors="replace") as fh:
                src = fh.read()
            tree = ast.parse(src, filename=rel)
        except (SyntaxError, ValueError, OSError) as e:
            errors.append({"file": rel, "error": "%s" % e})
            continue
        stats["loc"] += src.count("\n") + 1
        for n in ast.walk(tree):
            if isinstance(n, ast.Import):
                imports.update(a.name.split(".")[0] for a in n.names)
            elif isinstance(n, ast.ImportFrom) and n.module and n.level == 0:
                imports.add(n.module.split(".")[0])
        sc = Scanner(rel, src)
        sc.visit(tree)
        findings += sc.findings
        routes += sc.routes
    third = sorted(i for i in imports if i not in STDLIB and i not in local)
    return {"version": 1, "findings": findings, "skipped": skipped, "errors": errors,
            "project": {"files": [f for f in files if f.endswith(".py")], "loc": stats["loc"], "imports": third,
                        "frameworks": [i for i in third if i in FRAMEWORKS], "datastores": [i for i in third if i in STORES],
                        "externals": [i for i in third if i in EXTERNAL], "routes": routes,
                        "modules": sorted({f.split("/")[0] for f in files if "/" in f})}}


if __name__ == "__main__":
    root = sys.argv[1] if len(sys.argv) > 1 else "."
    payload = json.load(sys.stdin)
    json.dump(scan(root, payload.get("files", [])), sys.stdout)
