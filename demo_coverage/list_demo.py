from collections import Counter

# Set of known values for fast membership testing
_KNOWN_VALUES = {1, 5, 9, 12, 20, 33}


def keep_known(items):
    """
    Return a new list containing only the elements of *items* that are present in the
    predefined known set. The original order of *items* is preserved, and duplicate
    entries are retained.

    Args:
        items (iterable): An iterable of values to be filtered.

    Returns:
        list: A list of values from *items* that are in the known set.
    """
    return [x for x in items if x in _KNOWN_VALUES]


def count_each(words):
    """
    For each word in *words*, compute how many times that word appears in the entire
    sequence and return a list of those counts. The resulting list aligns with the
    original order of *words*.

    This implementation builds a frequency dictionary once (O(n)) and then looks up
    each word's count, avoiding the quadratic cost of repeatedly calling ``list.count``.

    Args:
        words (list[str]): A list of words.

    Returns:
        list[int]: A list where each element is the total occurrence count of the
        corresponding word in *words*.
    """
    frequencies = Counter(words)
    return [frequencies[word] for word in words]