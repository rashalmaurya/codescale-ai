"""Second version of dedupe: linear time, but it does extra setup work,
so it can lose on very small lists. That is what Crossover Finder looks for."""
from collections import OrderedDict


def dedupe(items):
    seen = set()
    ordered = OrderedDict()
    for index, item in enumerate(items):
        if item not in seen:
            seen.add(item)
            ordered[item] = index
    checked = sorted(ordered.values())
    return [items[i] for i in checked]
