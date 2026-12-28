"""Allowlisted registry of hardcoded, trusted Python fixture programs.

No arbitrary code is ever compiled, eval()'d, or exec()'d.
"""

from collections.abc import Callable
from dataclasses import dataclass
import inspect
import textwrap

from app.schemas.trace import FixtureSummary
from app.services.tracing.fixture_programs import (
    basics,
    data_structures,
    exceptions,
    functions,
)


@dataclass(frozen=True)
class TrustedFixture:
    fixture_id: str
    title: str
    category: str
    filename: str
    description: str
    runner: Callable[[], None]
    source_file: str
    start_line: int
    end_line: int
    source_code: str


def _register(
    fixture_id: str,
    title: str,
    category: str,
    filename: str,
    description: str,
    runner: Callable[[], None],
) -> TrustedFixture:
    lines, start_line = inspect.getsourcelines(runner)
    source_file = inspect.getsourcefile(runner) or ""
    end_line = start_line + len(lines) - 1
    dedented = textwrap.dedent("".join(lines)).rstrip("\n")
    return TrustedFixture(
        fixture_id=fixture_id,
        title=title,
        category=category,
        filename=filename,
        description=description,
        runner=runner,
        source_file=source_file,
        start_line=start_line,
        end_line=end_line,
        source_code=dedented,
    )


_FIXTURE_LIST: tuple[TrustedFixture, ...] = (
    _register(
        fixture_id="variables_basic",
        title="Variables & Repeated Updates",
        category="Variables",
        filename="variables.py",
        description="Assignments, arithmetic, and repeated reassignment of x.",
        runner=basics.run_variables,
    ),
    _register(
        fixture_id="conditions_branching",
        title="Conditional Grading",
        category="Conditions",
        filename="conditions.py",
        description="if / elif / else branching inside a loop.",
        runner=basics.run_conditions,
    ),
    _register(
        fixture_id="loop_sum",
        title="For Loop Accumulation",
        category="Loops",
        filename="loop_sum.py",
        description="Iterative sum accumulator over a small list.",
        runner=basics.run_loop_sum,
    ),
    _register(
        fixture_id="nested_functions",
        title="Nested Functions",
        category="Functions",
        filename="nested_functions.py",
        description="Nested helper calls with arguments and return values.",
        runner=functions.run_nested_functions,
    ),
    _register(
        fixture_id="recursion_factorial",
        title="Recursive Factorial",
        category="Recursion",
        filename="factorial.py",
        description="Recursive call stack computing factorial(4).",
        runner=functions.run_recursion_factorial,
    ),
    _register(
        fixture_id="collections_refs",
        title="Lists & Dictionaries",
        category="Collections",
        filename="collections.py",
        description="List aliasing, mutation, and dictionary creation.",
        runner=data_structures.run_collections,
    ),
    _register(
        fixture_id="exception_unhandled",
        title="Unhandled ZeroDivisionError",
        category="Exceptions",
        filename="zero_division.py",
        description="Captures an unhandled runtime exception cleanly.",
        runner=exceptions.run_zero_division,
    ),
    _register(
        fixture_id="exception_caught",
        title="Caught KeyError",
        category="Exceptions",
        filename="caught_exception.py",
        description="Captures a handled exception and recovery branch.",
        runner=exceptions.run_caught_exception,
    ),
)

TRUSTED_FIXTURES: dict[str, TrustedFixture] = {
    fixture.fixture_id: fixture for fixture in _FIXTURE_LIST
}

# Internal test-only fixtures (not exposed in the public API catalog)
INTERNAL_TEST_FIXTURES: dict[str, TrustedFixture] = {
    "large_output_loop": _register(
        fixture_id="large_output_loop",
        title="Large Output Loop",
        category="Limits",
        filename="large_output.py",
        description="Internal fixture to verify output truncation.",
        runner=basics.run_large_output_loop,
    ),
    "many_events_loop": _register(
        fixture_id="many_events_loop",
        title="Many Events Loop",
        category="Limits",
        filename="many_events.py",
        description="Internal fixture to verify event count limits.",
        runner=basics.run_many_events_loop,
    ),
    "safety_check": _register(
        fixture_id="safety_check",
        title="Safety & Redaction Check",
        category="Security",
        filename="safety_check.py",
        description="Internal fixture to verify secret redaction and cycle handling.",
        runner=data_structures.run_safety_check,
    ),
}


def list_fixture_summaries() -> list[FixtureSummary]:
    """Return public metadata for all allowlisted trusted fixtures."""
    return [
        FixtureSummary(
            fixture_id=item.fixture_id,
            title=item.title,
            category=item.category,
            filename=item.filename,
            description=item.description,
            source_code=item.source_code,
        )
        for item in _FIXTURE_LIST
    ]


def get_trusted_fixture(fixture_id: str) -> TrustedFixture | None:
    """Look up a public allowlisted trusted fixture by ID."""
    return TRUSTED_FIXTURES.get(fixture_id)
