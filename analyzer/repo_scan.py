"""Scan every Python file under a folder with the static analyzers."""

import os
from pathlib import Path

from analyzer.analyzer import CodeAnalyzer
from analyzer.hygiene import check_hygiene

SKIP_DIRS = {
    "venv", "env", "node_modules", "__pycache__", "build", "dist",
    "site-packages",
}
MAX_FILE_BYTES = 500_000
MAX_FINDINGS_RETURNED = 1000
SEVERITY_ORDER = {"high": 0, "medium": 1, "low": 2, "info": 3}


def _python_files(root, max_files):
    found = []

    for folder, dirs, names in os.walk(root):
        dirs[:] = sorted(
            name for name in dirs
            if name not in SKIP_DIRS and not name.startswith(".")
        )

        for name in sorted(names):
            if name.endswith(".py"):
                found.append(Path(folder) / name)

                if len(found) >= max_files:
                    return found, True

    return found, False


def analyze_repo(path, max_files=300):
    root = Path(path).resolve()

    if not root.is_dir():
        raise ValueError(f"Not a folder: {root}")

    if not isinstance(max_files, int) or not 1 <= max_files <= 1000:
        raise ValueError("max_files must be a whole number from 1 to 1000")

    files, limit_reached = _python_files(root, max_files)

    if not files:
        raise ValueError("No Python files were found in that folder")

    findings = []
    skipped = []
    function_count = 0

    for file_path in files:
        relative = file_path.relative_to(root).as_posix()

        try:
            if file_path.stat().st_size > MAX_FILE_BYTES:
                skipped.append({"file": relative, "reason": "file too large"})
                continue

            source = file_path.read_text(encoding="utf-8")
            functions = CodeAnalyzer(source).analyze()
            hygiene = check_hygiene(
                source,
                check_imports=file_path.name != "__init__.py",
            )
        except SyntaxError:
            skipped.append({"file": relative, "reason": "syntax error"})
            continue
        except (OSError, UnicodeError):
            skipped.append({"file": relative, "reason": "could not be read"})
            continue
        except Exception as error:
            skipped.append({
                "file": relative,
                "reason": f"analysis failed: {str(error)[:80]}",
            })
            continue

        function_count += len(functions)

        for function in functions:
            for item in function["findings"]:
                if item["category"] == "general":
                    continue

                findings.append({
                    "file": relative,
                    "path": str(file_path),
                    "function": function["function"],
                    "line": item["line"],
                    "end_line": item.get("end_line", item["line"]),
                    "category": item["category"],
                    "severity": item["severity"],
                    "message": item["message"],
                    "suggestion": item["suggestion"],
                    "source": "scalability",
                })

        for item in hygiene["findings"]:
            findings.append({
                "file": relative,
                "path": str(file_path),
                "function": item["function"],
                "line": item["line"],
                "end_line": item["line"],
                "category": item["category"],
                "severity": item["severity"],
                "message": item["message"],
                "suggestion": item["suggestion"],
                "source": "hygiene",
            })

    by_severity = {}
    by_category = {}
    per_file = {}

    for item in findings:
        by_severity[item["severity"]] = by_severity.get(item["severity"], 0) + 1
        by_category[item["category"]] = by_category.get(item["category"], 0) + 1
        per_file[item["file"]] = per_file.get(item["file"], 0) + 1

    findings.sort(
        key=lambda item: (
            SEVERITY_ORDER.get(item["severity"], 9),
            item["file"],
            item["line"],
        )
    )

    worst_files = sorted(
        per_file.items(),
        key=lambda pair: (-pair[1], pair[0]),
    )[:10]

    return {
        "status": "success",
        "root": str(root),
        "files_scanned": len(files) - len(skipped),
        "file_limit_reached": limit_reached,
        "files_skipped": skipped[:20],
        "functions_analyzed": function_count,
        "total_findings": len(findings),
        "by_severity": by_severity,
        "by_category": dict(
            sorted(by_category.items(), key=lambda pair: -pair[1])
        ),
        "worst_files": [
            {"file": name, "findings": count} for name, count in worst_files
        ],
        "findings": findings[:MAX_FINDINGS_RETURNED],
        "findings_truncated": len(findings) > MAX_FINDINGS_RETURNED,
        "evidence_type": "static",
        "limitation": (
            "Static, heuristic results. Nothing was run or measured. "
            "Use Benchmark and Verify to confirm any change."
        ),
    }