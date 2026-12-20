"""Tests for inventory.py. Run with the Run Tests tool (needs: py -m pip install pytest).
Expected result: 7 pass, 1 FAILS on purpose (test_apply_discount_ten_percent)."""
import pytest

from inventory import add_item, apply_discount, low_stock, remove_item, total_value


def test_add_item_new_and_existing():
    stock = add_item({}, "pen", 5)
    assert add_item(stock, "pen", 3) == {"pen": 8}


def test_add_item_rejects_zero():
    with pytest.raises(ValueError):
        add_item({}, "pen", 0)


def test_remove_item_deletes_empty_entry():
    assert remove_item({"pen": 2}, "pen", 2) == {}


def test_remove_item_not_enough():
    with pytest.raises(ValueError):
        remove_item({"pen": 1}, "pen", 5)


def test_total_value():
    assert total_value({"pen": 4, "book": 2}, {"pen": 2.5, "book": 10}) == 30


def test_low_stock_sorted():
    assert low_stock({"b": 1, "a": 2, "c": 50}, 5) == ["a", "b"]


def test_apply_discount_zero_percent():
    assert apply_discount(200, 0) == 200


def test_apply_discount_ten_percent():
    # 10% off 200 should be 180. This FAILS until the bug in inventory.py is fixed.
    assert apply_discount(200, 10) == 180
