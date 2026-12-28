"""Trusted fixture programs: nested functions and recursion."""


def run_nested_functions() -> None:
    def apply_discount(price: float, percent: float) -> float:
        discount = price * (percent / 100.0)
        return round(price - discount, 2)

    def total_with_tax(price: float, tax: float) -> float:
        discounted = apply_discount(price, 10.0)
        return round(discounted * (1.0 + tax), 2)

    final_price = total_with_tax(200.0, 0.18)
    print(final_price)


def run_recursion_factorial() -> None:
    def factorial(n: int) -> int:
        if n <= 1:
            return 1
        return n * factorial(n - 1)

    result = factorial(4)
    print(result)
