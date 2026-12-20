
def find_second_largest(numbers):
    # Handle empty collections and single elements
    if len(numbers) < 2:
        return None

    # Remove duplicate values
    unique_numbers = list(set(numbers))

    # Sort in descending order
    unique_numbers.sort(reverse=True)

    # Handle collections with all repeated values
    if len(unique_numbers) < 2:
        return None

    return unique_numbers[1]


# Test 1: Empty collection
def test_empty_collection():
    assert find_second_largest([]) is None


# Test 2: Single element
def test_single_element():
    assert find_second_largest([7]) is None


# Test 3: Repeated values
def test_repeated_values():
    assert find_second_largest([4, 4]) is None


# Run tests
if __name__ == "__main__":
    test_empty_collection()
    test_single_element()
    test_repeated_values()

    print("All tests passed!")
