import pytest
from calc_age import calculate_age


@pytest.mark.parametrize("age", [-1, 0, 1, 119, 120, 121, 17, 18, 19])
def test_all_ages(age):
    calculate_age(age)