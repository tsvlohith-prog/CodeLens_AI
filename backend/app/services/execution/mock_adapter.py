"""Development mock execution adapter returning predefined simulated traces.

IMPORTANT:
- NEVER parses, compiles, eval()'s, or exec()'s submitted user code.
- Always marks responses with is_simulated=True and executed_submitted_code=False.
"""

from uuid import uuid4

from app.schemas.trace import (
    CallEvent,
    CompleteEvent,
    LineEvent,
    OutputEvent,
    ReturnEvent,
    SafeValue,
    TraceEvent,
    TraceSession,
    VariableChangeEvent,
)
from app.services.execution.base import (
    CancellationToken,
    ExecutionAdapter,
    ExecutionCancelledError,
    ExecutionRequest,
    ScenarioNotFoundError,
)


def _variables_demo_events() -> tuple[str, list[TraceEvent], str]:
    source = "x = 10\ny = 20\nz = x + y\nprint(z)"
    events: list[TraceEvent] = [
        LineEvent(seq=1, timestamp_ms=0.0, line=1, function="<mock>", frame_id=1, depth=1),
        VariableChangeEvent(
            seq=2,
            timestamp_ms=0.5,
            line=1,
            function="<mock>",
            frame_id=1,
            depth=1,
            name="x",
            change_kind="created",
            value=SafeValue(type="int", repr="10"),
        ),
        LineEvent(seq=3, timestamp_ms=1.0, line=2, function="<mock>", frame_id=1, depth=1),
        VariableChangeEvent(
            seq=4,
            timestamp_ms=1.4,
            line=2,
            function="<mock>",
            frame_id=1,
            depth=1,
            name="y",
            change_kind="created",
            value=SafeValue(type="int", repr="20"),
        ),
        LineEvent(seq=5, timestamp_ms=1.8, line=3, function="<mock>", frame_id=1, depth=1),
        VariableChangeEvent(
            seq=6,
            timestamp_ms=2.1,
            line=3,
            function="<mock>",
            frame_id=1,
            depth=1,
            name="z",
            change_kind="created",
            value=SafeValue(type="int", repr="30"),
        ),
        LineEvent(seq=7, timestamp_ms=2.4, line=4, function="<mock>", frame_id=1, depth=1),
        OutputEvent(
            seq=8,
            timestamp_ms=2.8,
            line=4,
            function="<mock>",
            frame_id=1,
            depth=1,
            stream="stdout",
            text="30\n",
        ),
    ]
    return source, events, "30\n"


def _recursion_demo_events() -> tuple[str, list[TraceEvent], str]:
    source = (
        "def countdown(n):\n"
        "    if n <= 0:\n"
        "        return 0\n"
        "    return countdown(n - 1)\n"
        "print(countdown(2))"
    )
    events: list[TraceEvent] = [
        CallEvent(
            seq=1,
            timestamp_ms=0.0,
            line=1,
            function="countdown",
            frame_id=1,
            depth=1,
            args={"n": SafeValue(type="int", repr="2")},
        ),
        CallEvent(
            seq=2,
            timestamp_ms=0.5,
            line=1,
            function="countdown",
            frame_id=2,
            depth=2,
            args={"n": SafeValue(type="int", repr="1")},
        ),
        CallEvent(
            seq=3,
            timestamp_ms=1.0,
            line=1,
            function="countdown",
            frame_id=3,
            depth=3,
            args={"n": SafeValue(type="int", repr="0")},
        ),
        ReturnEvent(
            seq=4,
            timestamp_ms=1.5,
            line=3,
            function="countdown",
            frame_id=3,
            depth=3,
            return_value=SafeValue(type="int", repr="0"),
        ),
        ReturnEvent(
            seq=5,
            timestamp_ms=1.9,
            line=4,
            function="countdown",
            frame_id=2,
            depth=2,
            return_value=SafeValue(type="int", repr="0"),
        ),
        ReturnEvent(
            seq=6,
            timestamp_ms=2.3,
            line=4,
            function="countdown",
            frame_id=1,
            depth=1,
            return_value=SafeValue(type="int", repr="0"),
        ),
        OutputEvent(
            seq=7,
            timestamp_ms=2.7,
            line=5,
            function="<mock>",
            frame_id=0,
            depth=0,
            stream="stdout",
            text="0\n",
        ),
    ]
    return source, events, "0\n"


_MOCK_SCENARIOS = {
    "variables_demo": _variables_demo_events,
    "recursion_demo": _recursion_demo_events,
}


class MockExecutionAdapter(ExecutionAdapter):
    """Returns predefined simulated TraceSession objects without running code."""

    @property
    def adapter_name(self) -> str:
        return "mock"

    @staticmethod
    def list_scenarios() -> list[str]:
        return sorted(_MOCK_SCENARIOS.keys())

    def execute(
        self,
        request: ExecutionRequest,
        cancellation: CancellationToken | None = None,
    ) -> TraceSession:
        # Submitted request.code is intentionally ignored and never executed.
        if cancellation is not None and cancellation.is_cancelled:
            raise ExecutionCancelledError("Mock execution was cancelled.")

        scenario_id = request.scenario or "variables_demo"
        builder = _MOCK_SCENARIOS.get(scenario_id)
        if builder is None:
            raise ScenarioNotFoundError(scenario_id)

        source, raw_events, stdout = builder()
        truncation_reasons: list[str] = []

        max_non_terminal = max(0, request.limits.max_events - 1)
        events = raw_events[:max_non_terminal]
        if len(raw_events) > max_non_terminal:
            truncation_reasons.append("max_events")

        if len(stdout.encode("utf-8")) > request.limits.max_output_bytes:
            stdout = stdout.encode("utf-8")[
                : request.limits.max_output_bytes
            ].decode("utf-8", errors="ignore")
            truncation_reasons.append("max_output_bytes")

        duration_ms = 2.8
        complete_status = "limit_reached" if truncation_reasons else "completed"
        events.append(
            CompleteEvent(
                seq=len(events) + 1,
                timestamp_ms=duration_ms,
                line=None,
                function=None,
                frame_id=None,
                depth=0,
                status=complete_status,
                exit_reason="simulated",
                duration_ms=duration_ms,
                total_events=len(events) + 1,
                truncated=bool(truncation_reasons),
            )
        )

        return TraceSession(
            session_id=f"mock-{uuid4().hex}",
            language=request.language,
            execution_mode="mock",
            is_simulated=True,
            executed_submitted_code=False,
            status=complete_status,
            source_id=scenario_id,
            source_code=source,
            events=events,
            stdout=stdout,
            stderr="",
            duration_ms=duration_ms,
            truncated=bool(truncation_reasons),
            truncation_reasons=truncation_reasons,
            limits_applied=request.limits,
            warnings=[
                "SIMULATED TRACE: predefined development mock data. "
                "Submitted editor code was NOT executed locally."
            ],
        )

    def cancel(self, session_id: str) -> bool:
        del session_id
        return False
