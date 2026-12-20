"""Find Worst-Case Input demo.
quick_sort_first_pivot is fast on random data but slow on data that is already sorted,
because it always uses the first item as the pivot."""


def quick_sort_first_pivot(values):
    data = list(values)
    stack = [(0, len(data) - 1)]
    while stack:
        low, high = stack.pop()
        if low >= high:
            continue
        pivot = data[low]
        boundary = low
        for i in range(low + 1, high + 1):
            if data[i] < pivot:
                boundary += 1
                data[boundary], data[i] = data[i], data[boundary]
        data[low], data[boundary] = data[boundary], data[low]
        stack.append((low, boundary - 1))
        stack.append((boundary + 1, high))
    return data
