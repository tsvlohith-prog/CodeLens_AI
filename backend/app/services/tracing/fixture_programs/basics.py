"""Trusted fixture programs: variables, conditions, and loops."""


def run_variables() -> None:
    x = 10
    y = 20
    z = x + y
    x = z * 2
    print(x, y, z)


def run_conditions() -> None:
    scores = [92, 68, 35]
    grades: list[str] = []
    for score in scores:
        if score >= 90:
            grade = "A"
        elif score >= 60:
            grade = "B"
        else:
            grade = "F"
        grades.append(grade)
    print(grades)


def run_loop_sum() -> None:
    numbers = [3, 7, 2, 9]
    total = 0
    for value in numbers:
        total += value
    print(f"Total: {total}")


def run_large_output_loop() -> None:
    for i in range(60):
        print(f"line-{i:02d}: " + ("x" * 24))


def run_many_events_loop() -> None:
    total = 0
    for i in range(80):
        total += i
    print(total)
