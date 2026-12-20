"""First version of dedupe: simple loop, quadratic on big input.
Pair file for Crossover Finder: dedupe_slow.py vs dedupe_fast.py (same function name)."""


def dedupe(items):
    result = []
    for item in items:
        if item not in result:
            result.append(item)
    return result
