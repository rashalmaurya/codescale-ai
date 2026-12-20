"""Rule-based CSV cleaning. The original file is never modified."""

import csv
import io
from pathlib import Path

MAX_BYTES = 20 * 1024 * 1024


def _read_rows(path):
    raw = path.read_bytes()

    if len(raw) > MAX_BYTES:
        raise ValueError("CSV files larger than 20 MB are not supported")

    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError as error:
        raise ValueError("The file is not UTF-8 text") from error

    try:
        dialect = csv.Sniffer().sniff(text[:4096], delimiters=",;\t|")
    except csv.Error:
        dialect = csv.excel

    rows = list(csv.reader(io.StringIO(text, newline=""), dialect))

    return rows, dialect


def _unique_output(path):
    number = 1

    while True:
        suffix = ".cleaned" if number == 1 else f".cleaned{number}"
        candidate = path.with_name(f"{path.stem}{suffix}{path.suffix}")

        if not candidate.exists():
            return candidate

        number += 1


def clean_csv(file_path, drop_missing=False, write=False):
    path = Path(file_path).resolve()

    if not path.is_file() or path.suffix.lower() != ".csv":
        raise ValueError(f"Not a CSV file: {path}")

    rows, dialect = _read_rows(path)

    if not rows:
        raise ValueError("The CSV file is empty")

    header = [cell.strip() for cell in rows[0]]
    width = len(header)
    body = rows[1:]

    trimmed = 0
    empty_removed = 0
    ragged = 0
    cleaned = []

    for row in body:
        new_row = []

        for cell in row:
            stripped = cell.strip()

            if stripped != cell:
                trimmed += 1

            new_row.append(stripped)

        if all(cell == "" for cell in new_row):
            empty_removed += 1
            continue

        if len(new_row) != width:
            ragged += 1

        if len(new_row) < width:
            new_row += [""] * (width - len(new_row))

        cleaned.append(new_row)

    seen = set()
    unique_rows = []
    duplicates = 0

    for row in cleaned:
        key = tuple(row)

        if key in seen:
            duplicates += 1
            continue

        seen.add(key)
        unique_rows.append(row)

    names = [
        name or f"column_{index + 1}" for index, name in enumerate(header)
    ]

    missing_by_column = {
        name: sum(1 for row in unique_rows if row[index] == "")
        for index, name in enumerate(names)
    }

    final = unique_rows
    dropped_missing = 0

    if drop_missing:
        final = [
            row for row in unique_rows
            if all(cell != "" for cell in row[:width])
        ]
        dropped_missing = len(unique_rows) - len(final)

    output_file = None

    if write:
        output = _unique_output(path)

        with output.open("w", encoding="utf-8-sig", newline="") as handle:
            writer = csv.writer(
                handle,
                delimiter=dialect.delimiter,
                lineterminator="\n",
            )
            writer.writerow(header)
            writer.writerows(final)

        output_file = str(output)

    return {
        "status": "success",
        "file": str(path),
        "delimiter": dialect.delimiter,
        "columns": names,
        "rows_in": len(body),
        "rows_out": len(final),
        "duplicates_removed": duplicates,
        "empty_rows_removed": empty_removed,
        "rows_dropped_missing": dropped_missing,
        "cells_trimmed": trimmed,
        "ragged_rows": ragged,
        "missing_by_column": missing_by_column,
        "preview": [header, *final[:5]],
        "output_file": output_file,
        "evidence_type": "rule_based",
        "limitation": (
            "Cleaning is rule-based: it trims spaces, removes empty rows "
            "and exact duplicate rows. Missing values are reported, never "
            "invented. The original file is not changed."
        ),
    }