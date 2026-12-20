"""Beginner-friendly report built on top of the secret scanner.

The scanner finds likely hardcoded secrets and masks them. This module adds a
plain name, a one-line reason and one concrete fix for each finding. Source
lines are never copied into the report, so a secret cannot leak through it.
"""

import re

from analyzer.secret_scanner import scan_text

_INFO = {
    "groq_api_key": (
        "Groq API key", "GROQ_API_KEY",
        "Anyone who can read this file can use your key and run up your bill.",
    ),
    "openai_style_key": (
        "API key", "API_KEY",
        "Anyone who can read this file can use your key and run up your bill.",
    ),
    "aws_access_key_id": (
        "AWS access key", "AWS_ACCESS_KEY_ID",
        "Anyone who has it can try to use your cloud account.",
    ),
    "github_token": (
        "GitHub token", "GITHUB_TOKEN",
        "Anyone who has it can read or change your repositories.",
    ),
    "private_key_block": (
        "Private key", "PRIVATE_KEY_PATH",
        "A private key proves who you are. Anyone who has it can pretend "
        "to be you.",
    ),
}

_NAME = re.compile(
    r"(?i)([\w-]*(?:api[_-]?key|secret|token|password|passwd|pwd)[\w-]*)"
    r"\s*[:=]"
)
_KEY_LIKE = {
    "groq_api_key", "openai_style_key", "aws_access_key_id", "github_token",
}


def _variable(line_text):
    match = _NAME.search(line_text or "")

    if not match:
        return None

    name = re.sub(r"\W+", "_", match.group(1)).strip("_")

    return name if name and not name[0].isdigit() else None


def _credential_title(name):
    lowered = (name or "").lower()

    if any(word in lowered for word in ("password", "passwd", "pwd")):
        return "Password"
    if "token" in lowered:
        return "Token"
    if "api" in lowered and "key" in lowered:
        return "API key"

    return "Secret"


def _example(category, variable):
    if category == "private_key_block":
        return (
            "import os\n\n"
            'with open(os.environ["PRIVATE_KEY_PATH"]) as file:\n'
            "    private_key = file.read()"
        )

    env = (
        variable.upper() if variable
        else _INFO.get(category, (None, "SECRET_VALUE"))[1]
    )
    name = variable.lower() if variable else env.lower()

    return f'import os\n\n{name} = os.environ["{env}"]'


def scan_report(source, file_name=""):
    """Scan source text and return a plain-English report."""
    scan = scan_text(source)
    lines = source.splitlines()
    findings = []

    for item in scan["findings"]:
        category = item["category"]
        line_text = lines[item["line"] - 1] if item["line"] <= len(lines) else ""
        variable = _variable(line_text)

        if category == "hardcoded_credential":
            title = _credential_title(variable)
            why = (
                "A password or secret written in code is copied everywhere "
                "the file goes, including Git history."
            )
        else:
            title, _, why = _INFO[category]

        findings.append({
            "line": item["line"],
            "category": category,
            "title": title,
            "masked_value": item["masked_value"],
            "why": why,
            "variable": variable,
        })

    tip = None

    if findings:
        first = findings[0]
        exposed = first["category"] in _KEY_LIKE or (
            first["category"] == "private_key_block"
        )
        tip = {
            "text": (
                "Take the value out of your code and read it from an "
                "environment variable. "
                + (
                    "Then create a new one, because the old one may already "
                    "be exposed."
                    if exposed
                    else "If this file was ever shared or committed, change "
                         "the password too."
                )
            ),
            "example": _example(first["category"], first["variable"]),
            "more": len(findings) > 1,
        }

    return {
        "status": "success",
        "file": file_name,
        "lines_checked": len(lines),
        "count": len(findings),
        "findings": findings,
        "tip": tip,
        "evidence_type": "static",
        "limitation": scan["limitation"],
    }
