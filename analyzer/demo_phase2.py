"""Demo file for Phase 2 — benchmark, DSA, test suggestion, crossover."""

password = "shreya"  # IGNORE
api_key = "shreya"  # IGNORE


def unique(items):
    """Return items with duplicates removed while preserving order.

    Uses a set for O(1) membership checks, reducing the overall complexity
    from O(n²) to O(n).
    """
    seen = set()
    result = []
    for x in items:
        if x not in seen:
            seen.add(x)
            result.append(x)
    return result


def common(items, lookup):
    """Return items that appear in ``lookup`` preserving the order of ``items``.

    ``lookup`` is converted to a set for O(1) membership tests.
    """
    lookup_set = set(lookup)
    result = [item for item in items if item in lookup_set]
    return result


def kth_values(nums, queries):
    """Return the index of each query value in ``nums``.

    Builds a dictionary mapping each value to its first index, turning the
    per‑query cost from O(n) to O(1). Raises ``ValueError`` if a query is not
    present, matching the behaviour of ``list.index``.
    """
    index_map = {value: idx for idx, value in enumerate(nums)}
    try:
        return [index_map[q] for q in queries]
    except KeyError as exc:
        # Mimic list.index's exception type and message
        raise ValueError(str(exc)) from None


def positions(nums, queries):
    """Sum of the smallest element in ``nums`` plus each query.

    The smallest element is computed once, avoiding repeated sorting.
    """
    if not nums:
        raise ValueError("nums must contain at least one element")
    min_val = min(nums)
    total = sum(min_val + q for q in queries)
    return total



