"""JSON entry point for Run Tests and Find Worst-Case Input.

The extension starts this with `python -m analyzer.tools_cli`, writes one JSON
request to stdin, and reads JSON lines from stdout. Lines with an "event" of
"progress" (and similar) report how far along it is. The last line has the
event "result" and is the answer.
"""

import json
import sys
import traceback

from analyzer import test_runner, worst_case_finder


def emit(payload):
    sys.stdout.write(json.dumps(payload) + "\n")
    sys.stdout.flush()


def handle(request):
    operation = request.get("operation")

    if operation == "tests_discover":
        return test_runner.discover(request["file"], request.get("root"))

    if operation == "tests_run":
        return test_runner.run_tests(
            request.get("files") or [],
            request["root"],
            timeout=int(request.get("timeout_seconds") or test_runner.DEFAULT_TIMEOUT),
            total=request.get("total"),
            nodeids=request.get("nodeids") or None,
            on_progress=lambda done, total: emit({"event": "progress", "done": done, "total": total}),
        )

    if operation == "worst_list":
        return worst_case_finder.list_functions(request["file"])

    if operation == "worst_run":
        return worst_case_finder.find_worst_cases(request["file"], on_event=emit)

    raise ValueError(f"Unknown operation: {operation}")


def main():
    try:
        request = json.loads(sys.stdin.read())
        result = handle(request)
        emit({"event": "result", **result})
    except Exception as error:  # report any failure to the extension as JSON
        emit({
            "event": "result",
            "status": "error",
            "error": str(error) or type(error).__name__,
            "detail": traceback.format_exc()[-800:],
        })


if __name__ == "__main__":
    main()
