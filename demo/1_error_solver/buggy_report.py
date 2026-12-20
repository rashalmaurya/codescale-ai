"""Sales report script with REAL bugs. Use for: Error Solver.
Run it (python buggy_report.py) and it crashes. Paste the error into Error Solver,
or attach error_log.txt, and attach this file."""

SALES = [
    {"region": "north", "amount": 120.0},
    {"region": "south", "amount": 80.5},
    {"region": "north", "amount": 99.5},
    {"region": "east"},                      # missing "amount"
]

REGIONS = ["north", "south", "east", "west"]


def average_by_region(rows, region):
    amounts = [row["amount"] for row in rows if row["region"] == region]
    return sum(amounts) / len(amounts)


def build_summary(rows):
    lines = []
    for region in REGIONS:
        avg = average_by_region(rows, region)
        lines.append(f"{region}: {avg:.2f}")
    return "\n".join(lines)


if __name__ == "__main__":
    print(build_summary(SALES))
