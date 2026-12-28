"""Tests for the sys.settrace engine, value sanitizer, and trusted fixtures."""

import ast
import io
import json
import os
from pathlib import Path
import sys
import unittest

from app.schemas.trace import TraceLimits
from app.services.tracing.engine import trace_trusted_fixture
from app.services.tracing.fixtures import (
    INTERNAL_TEST_FIXTURES,
    TRUSTED_FIXTURES,
    get_trusted_fixture,
)
from app.services.tracing.serializer import REDACTED_TEXT, serialize_value


class TraceEngineTests(unittest.TestCase):
    def test_variables_and_repeated_updates(self) -> None:
        fixture = TRUSTED_FIXTURES["variables_basic"]
        prev_trace = sys.gettrace()
        session = trace_trusted_fixture(fixture)
        self.assertIs(sys.gettrace(), prev_trace)

        self.assertEqual(session.status, "completed")
        self.assertEqual(session.execution_mode, "trusted_fixture")
        self.assertFalse(session.is_simulated)
        self.assertFalse(session.executed_submitted_code)
        self.assertEqual(session.stdout, "60 20 30\n")

        seqs = [event.seq for event in session.events]
        self.assertEqual(seqs, list(range(1, len(session.events) + 1)))

        types = {event.type for event in session.events}
        self.assertTrue(
            {"call", "line", "variable_change", "output", "return", "complete"}.issubset(
                types
            )
        )

        x_changes = [
            e
            for e in session.events
            if e.type == "variable_change" and e.name == "x"
        ]
        self.assertGreaterEqual(len(x_changes), 2)
        self.assertEqual(x_changes[0].change_kind, "created")
        self.assertEqual(x_changes[0].value.repr, "10")
        self.assertEqual(x_changes[1].change_kind, "updated")
        self.assertEqual(x_changes[1].previous_value.repr, "10")
        self.assertEqual(x_changes[1].value.repr, "60")

        self.assertEqual(session.events[-1].type, "complete")

    def test_conditions_and_loop_iterations(self) -> None:
        cond_session = trace_trusted_fixture(TRUSTED_FIXTURES["conditions_branching"])
        self.assertEqual(cond_session.status, "completed")
        self.assertEqual(cond_session.stdout, "['A', 'B', 'F']\n")
        grade_values = [
            e.value.repr
            for e in cond_session.events
            if e.type == "variable_change" and e.name == "grade"
        ]
        self.assertEqual(grade_values, ["'A'", "'B'", "'F'"])

        loop_session = trace_trusted_fixture(TRUSTED_FIXTURES["loop_sum"])
        self.assertEqual(loop_session.status, "completed")
        self.assertEqual(loop_session.stdout, "Total: 21\n")
        totals = [
            e.value.repr
            for e in loop_session.events
            if e.type == "variable_change" and e.name == "total"
        ]
        self.assertEqual(totals, ["0", "3", "10", "12", "21"])

    def test_nested_functions_calls_and_returns(self) -> None:
        session = trace_trusted_fixture(TRUSTED_FIXTURES["nested_functions"])
        self.assertEqual(session.status, "completed")
        self.assertEqual(session.stdout, "212.4\n")

        calls = [e for e in session.events if e.type == "call"]
        call_names = [e.function for e in calls]
        self.assertIn("run_nested_functions", call_names)
        self.assertIn("total_with_tax", call_names)
        self.assertIn("apply_discount", call_names)

        discount_call = next(e for e in calls if e.function == "apply_discount")
        self.assertEqual(discount_call.args["price"].repr, "200.0")
        self.assertEqual(discount_call.args["percent"].repr, "10.0")

        discount_return = next(
            e
            for e in session.events
            if e.type == "return" and e.function == "apply_discount"
        )
        self.assertEqual(discount_return.return_value.repr, "180.0")

    def test_recursion_factorial(self) -> None:
        session = trace_trusted_fixture(TRUSTED_FIXTURES["recursion_factorial"])
        self.assertEqual(session.status, "completed")
        self.assertEqual(session.stdout, "24\n")

        fact_calls = [
            e
            for e in session.events
            if e.type == "call" and e.function == "factorial"
        ]
        self.assertEqual(
            [e.args["n"].repr for e in fact_calls],
            ["4", "3", "2", "1"],
        )
        self.assertGreater(max(e.depth for e in fact_calls), 3)

        fact_returns = [
            e
            for e in session.events
            if e.type == "return" and e.function == "factorial"
        ]
        self.assertEqual(
            [e.return_value.repr for e in fact_returns],
            ["1", "2", "6", "24"],
        )

    def test_collections_and_in_place_mutation(self) -> None:
        session = trace_trusted_fixture(TRUSTED_FIXTURES["collections_refs"])
        self.assertEqual(session.status, "completed")
        self.assertEqual(session.stdout, "4\n")

        item_updates = [
            e
            for e in session.events
            if e.type == "variable_change" and e.name == "items"
        ]
        self.assertGreaterEqual(len(item_updates), 2)
        self.assertEqual(item_updates[-1].value.repr, "[10, 20, 30, 40]")

    def test_unhandled_exception_and_cleanup(self) -> None:
        prev_trace = sys.gettrace()
        prev_stdout = sys.stdout
        prev_stderr = sys.stderr

        session = trace_trusted_fixture(TRUSTED_FIXTURES["exception_unhandled"])

        self.assertIs(sys.gettrace(), prev_trace)
        self.assertIs(sys.stdout, prev_stdout)
        self.assertIs(sys.stderr, prev_stderr)

        self.assertEqual(session.status, "exception")
        exc_events = [e for e in session.events if e.type == "exception"]
        self.assertGreaterEqual(len(exc_events), 1)
        self.assertEqual(exc_events[0].exception_type, "ZeroDivisionError")
        self.assertEqual(session.events[-1].type, "complete")
        self.assertEqual(session.events[-1].status, "exception")

    def test_caught_exception_recovers(self) -> None:
        session = trace_trusted_fixture(TRUSTED_FIXTURES["exception_caught"])
        self.assertEqual(session.status, "completed")
        self.assertEqual(session.stdout, "-1\n")

        exc_events = [e for e in session.events if e.type == "exception"]
        self.assertGreaterEqual(len(exc_events), 1)
        self.assertEqual(exc_events[0].exception_type, "KeyError")

    def test_event_limit_and_cleanup(self) -> None:
        prev_trace = sys.gettrace()
        limits = TraceLimits(max_events=25)
        session = trace_trusted_fixture(
            INTERNAL_TEST_FIXTURES["many_events_loop"],
            limits=limits,
        )
        self.assertIs(sys.gettrace(), prev_trace)

        self.assertEqual(session.status, "limit_reached")
        self.assertTrue(session.truncated)
        self.assertIn("max_events", session.truncation_reasons)
        self.assertLessEqual(len(session.events), limits.max_events)
        self.assertEqual(session.events[-1].type, "complete")

    def test_output_truncation_limit(self) -> None:
        prev_stdout = sys.stdout
        limits = TraceLimits(max_events=1000, max_output_bytes=128)
        session = trace_trusted_fixture(
            INTERNAL_TEST_FIXTURES["large_output_loop"],
            limits=limits,
        )
        self.assertIs(sys.stdout, prev_stdout)

        self.assertTrue(session.truncated)
        self.assertIn("max_output_bytes", session.truncation_reasons)
        self.assertLessEqual(len(session.stdout.encode("utf-8")), 128)

    def test_trace_payload_byte_limit(self) -> None:
        limits = TraceLimits(max_events=500, max_trace_bytes=1500)
        session = trace_trusted_fixture(
            INTERNAL_TEST_FIXTURES["many_events_loop"],
            limits=limits,
        )
        payload_bytes = len(session.model_dump_json().encode("utf-8"))
        self.assertLessEqual(payload_bytes, limits.max_trace_bytes)
        self.assertTrue(session.truncated)
        self.assertIn("max_trace_bytes", session.truncation_reasons)
        self.assertEqual(session.events[-1].type, "complete")

    def test_restores_previous_trace_hook(self) -> None:
        captured: list[str] = []

        def sentinel(frame, event, arg):
            del frame, arg
            captured.append(event)
            return sentinel

        sys.settrace(sentinel)
        try:
            trace_trusted_fixture(TRUSTED_FIXTURES["exception_unhandled"])
            self.assertIs(sys.gettrace(), sentinel)
        finally:
            sys.settrace(None)

    def test_secret_redaction_and_safe_serialization(self) -> None:
        session = trace_trusted_fixture(INTERNAL_TEST_FIXTURES["safety_check"])
        events_json = json.dumps([e.model_dump() for e in session.events])
        raw_json = session.model_dump_json()

        self.assertNotIn("should-never-appear-in-trace", events_json)
        self.assertNotIn("abc-123", events_json)
        self.assertNotIn("hidden", events_json)
        self.assertNotIn("should-never-appear-in-trace", session.stdout)
        self.assertNotIn("should-never-appear-in-trace", session.stderr)
        self.assertIn(REDACTED_TEXT, events_json)
        self.assertIn("<CustomBox object>", events_json)
        self.assertIn("circular", events_json)

        # Direct serializer checks
        self.assertEqual(serialize_value(os.environ).repr, REDACTED_TEXT)
        self.assertEqual(serialize_value(float("nan")).repr, "NaN")
        self.assertEqual(serialize_value(float("inf")).repr, "Infinity")
        self.assertEqual(serialize_value(io.StringIO).repr, "<type omitted>")
        long_val = serialize_value("a" * 300, max_chars=40)
        self.assertTrue(long_val.truncated)
        self.assertLessEqual(len(long_val.repr), 40)

        # Valid strict JSON (no NaN/Infinity tokens)
        parsed = json.loads(raw_json, parse_constant=self._forbid_json_constant)
        self.assertEqual(parsed["execution_mode"], "trusted_fixture")

    @staticmethod
    def _forbid_json_constant(value: str) -> None:
        raise AssertionError(f"Non-standard JSON constant found: {value}")

    def test_internal_fixtures_not_in_public_allowlist(self) -> None:
        self.assertIsNone(get_trusted_fixture("large_output_loop"))
        self.assertIsNone(get_trusted_fixture("safety_check"))
        self.assertIsNotNone(get_trusted_fixture("recursion_factorial"))

    def test_no_eval_or_exec_in_backend_app(self) -> None:
        app_root = Path(__file__).resolve().parent.parent / "app"
        for py_file in app_root.rglob("*.py"):
            tree = ast.parse(py_file.read_text(encoding="utf-8"), filename=str(py_file))
            for node in ast.walk(tree):
                if isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
                    self.assertNotIn(
                        node.func.id,
                        {"eval", "exec"},
                        msg=f"Forbidden call {node.func.id}() in {py_file}",
                    )


if __name__ == "__main__":
    unittest.main()
