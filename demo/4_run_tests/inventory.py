"""Small stock helper. Use for: Suggest Tests, Run Tests, Error Solver.
There is ONE deliberate bug in apply_discount (see test_inventory.py)."""


def add_item(stock, name, qty):
    if qty <= 0:
        raise ValueError("qty must be positive")
    stock[name] = stock.get(name, 0) + qty
    return stock


def remove_item(stock, name, qty):
    if name not in stock:
        raise KeyError(name)
    if qty > stock[name]:
        raise ValueError("not enough stock")
    stock[name] -= qty
    if stock[name] == 0:
        del stock[name]
    return stock


def total_value(stock, prices):
    return sum(qty * prices[name] for name, qty in stock.items())


def low_stock(stock, threshold):
    return sorted(name for name, qty in stock.items() if qty < threshold)


def apply_discount(price, percent):
    """Return price after a percent discount. BUG: divides by 10 instead of 100."""
    if not 0 <= percent <= 100:
        raise ValueError("percent must be between 0 and 100")
    return round(price - price * percent / 10, 2)
