"""Trusted fixture programs: runtime exception handling."""


def run_zero_division() -> None:
    numerator = 10
    denominator = 0
    result = numerator / denominator
    print(result)


def run_caught_exception() -> None:
    data = {"a": 1}
    try:
        value = data["missing"]
    except KeyError:
        value = -1
    print(value)
