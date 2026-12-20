
def calculate_bill(units):
    if units < 0:
        raise ValueError("Invalid units")

    if units <= 100:
        return units * 2
    elif units <= 200:
        return 100 * 2 + (units - 100) * 3
    else:
        return 100 * 2 + 100 * 3 + (units - 200) * 5


def calculate_tax(amount):
    if amount < 0:
        raise ValueError("Invalid amount")

    return amount * 0.05


def final_bill(units):
    bill = calculate_bill(units)
    tax = calculate_tax(bill)

    return bill + tax
