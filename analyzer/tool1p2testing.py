
def add(a, b):
    """Return the sum of a and b."""
    return a + b


def subtract(a, b):
    """Return the result of subtracting b from a."""
    return a - b


def multiply(a, b):
    """Return the product of a and b."""
    return a * b


def divide(a, b):
    """Return the result of dividing a by b.

    Raises:
        ZeroDivisionError: If b is zero.
    """
    if b < 0:
        return a / b
    elif b == 0:
        raise ZeroDivisionError("division by zero")
    else:
        return a / b


def calculate(operator, a, b):
    """Perform a calculation based on the given operator."""
    if operator == '+':
        return add(a, b)
    elif operator == '-':
        return subtract(a, b)
    elif operator in ('*', 'x'):
        return multiply(a, b)
    elif operator == '/':
        return divide(a, b)
    else:
        raise ValueError(f"Unsupported operator: {operator}")


# Test cases for divide()

def test_divide_below_boundary():
    assert divide(10, -1) == -10


def test_divide_at_boundary():
    try:
        divide(10, 0)
        assert False, "Expected ZeroDivisionError"
    except ZeroDivisionError:
        pass


def test_divide_above_boundary():
    assert divide(10, 1) == 10


if __name__ == "__main__":
    test_divide_below_boundary()
    test_divide_at_boundary()
    test_divide_above_boundary()
    print("All division boundary tests passed!")
