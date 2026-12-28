"""sys.settrace-based Python tracing engine for trusted fixtures only.

Security note:
- sys.settrace is instrumentation, NOT a security sandbox.
- This engine ONLY accepts TrustedFixture entries from the hardcoded allowlist.
- Never pass arbitrary user code to this module or call eval()/exec().
"""

from contextlib import redirect_stderr, redirect_stdout
from dataclasses import dataclass, field
import io
import json
import os
import sys
import threading
import time
from types import FrameType
from typing import Any
from uuid import uuid4

from app.schemas.trace import (
    CallEvent,
    CompleteEvent,
    ExceptionEvent,
    ExecutionStatus,
    LineEvent,
    OutputEvent,
    OutputStream,
    ReturnEvent,
    SafeValue,
    TraceEvent,
    TraceLimits,
    TraceSession,
    VariableChangeEvent,
)
from app.services.tracing.fixtures import TrustedFixture
from app.services.tracing.serializer import sanitize_message, serialize_value

_TRACE_LOCK = threading.Lock()


class _TraceAbort(BaseException):
    """Internal control-flow signal inheriting from BaseException so fixture
    `except Exception:` blocks cannot swallow trace limits or timeouts.
    """

    def __init__(self, reason: str, status: ExecutionStatus) -> None:
        super().__init__(reason)
        self.reason = reason
        self.status = status


class _BoundedOutputBuffer(io.TextIOBase):
    """Captures stdout/stderr up to max_bytes without unbounded memory growth."""

    def __init__(self, max_bytes: int) -> None:
        super().__init__()
        self._max_bytes = max_bytes
        self._chunks: list[str] = []
        self._byte_count = 0
        self._pending: list[str] = []
        self.truncated = False

    def writable(self) -> bool:
        return True

    def write(self, s: str) -> int:
        if not s:
            return 0
        remaining = self._max_bytes - self._byte_count
        if remaining <= 0:
            self.truncated = True
            return len(s)

        encoded = s.encode("utf-8")
        if len(encoded) <= remaining:
            self._chunks.append(s)
            self._pending.append(s)
            self._byte_count += len(encoded)
            return len(s)

        clipped = encoded[:remaining].decode("utf-8", errors="ignore")
        if clipped:
            self._chunks.append(clipped)
            self._pending.append(clipped)
            self._byte_count += len(clipped.encode("utf-8"))
        self.truncated = True
        return len(s)

    def drain_pending(self) -> str:
        if not self._pending:
            return ""
        text = "".join(self._pending)
        self._pending.clear()
        return text

    def getvalue(self) -> str:
        return "".join(self._chunks)


@dataclass
class _FrameState:
    frame_id: int
    function: str
    depth: int
    last_line: int | None = None
    snapshot: dict[str, tuple[str, str, SafeValue]] = field(default_factory=dict)


def _normalize_path(path: str) -> str:
    return os.path.normcase(os.path.abspath(path))


def _snapshot_locals(
    frame_locals: dict[str, Any],
    max_repr_chars: int,
) -> dict[str, tuple[str, str, SafeValue]]:
    result: dict[str, tuple[str, str, SafeValue]] = {}
    for name, value in frame_locals.items():
        if name.startswith("__") and name.endswith("__"):
            continue
        safe = serialize_value(value, max_chars=max_repr_chars, name=name)
        result[name] = (safe.type, safe.repr, safe)
    return result


def trace_trusted_fixture(
    fixture: TrustedFixture,
    limits: TraceLimits | None = None,
) -> TraceSession:
    """Execute a hardcoded TrustedFixture under sys.settrace with strict limits."""
    active_limits = limits or TraceLimits()
    target_file = _normalize_path(fixture.source_file)
    start_line = fixture.start_line
    end_line = fixture.end_line

    events: list[TraceEvent] = []
    truncation_reasons: list[str] = []
    seq_counter = 0
    frame_counter = 0
    frame_states: dict[int, _FrameState] = {}
    active_depth = 0
    approx_bytes = 256
    stdout_buf = _BoundedOutputBuffer(active_limits.max_output_bytes)
    stderr_buf = _BoundedOutputBuffer(active_limits.max_output_bytes)

    def _add_reason(reason: str) -> None:
        if reason not in truncation_reasons:
            truncation_reasons.append(reason)

    def _elapsed_ms(start_ts: float) -> float:
        return round((time.monotonic() - start_ts) * 1000.0, 3)

    def _can_append_event() -> bool:
        # Reserve 1 slot for the terminal 'complete' event
        return len(events) < (active_limits.max_events - 1)

    def _append_event(event: TraceEvent, start_ts: float) -> None:
        nonlocal approx_bytes
        if not _can_append_event():
            _add_reason("max_events")
            raise _TraceAbort("max_events", "limit_reached")
        event_size = len(event.model_dump_json().encode("utf-8"))
        # Reserve budget for session envelope + complete event
        if approx_bytes + event_size + 512 > active_limits.max_trace_bytes:
            _add_reason("max_trace_bytes")
            raise _TraceAbort("max_trace_bytes", "limit_reached")
        events.append(event)
        approx_bytes += event_size

    def _next_seq() -> int:
        nonlocal seq_counter
        seq_counter += 1
        return seq_counter

    def _to_relative_line(abs_line: int) -> int:
        rel = abs_line - start_line + 1
        return rel if rel >= 1 else 1

    def _is_fixture_frame(frame: FrameType) -> bool:
        if _normalize_path(frame.f_code.co_filename) != target_file:
            return False
        first_line = frame.f_code.co_firstlineno
        return start_line <= first_line <= end_line

    def _flush_output(
        stream: OutputStream,
        buf: _BoundedOutputBuffer,
        state: _FrameState | None,
        start_ts: float,
    ) -> None:
        pending = buf.drain_pending()
        if not pending:
            return
        if buf.truncated:
            _add_reason("max_output_bytes")
        _append_event(
            OutputEvent(
                seq=_next_seq(),
                timestamp_ms=_elapsed_ms(start_ts),
                line=state.last_line if state else None,
                function=state.function if state else None,
                frame_id=state.frame_id if state else None,
                depth=state.depth if state else 0,
                stream=stream,
                text=pending,
                truncated=buf.truncated,
            ),
            start_ts,
        )

    def _emit_variable_diffs(
        frame: FrameType,
        state: _FrameState,
        start_ts: float,
    ) -> None:
        current = _snapshot_locals(frame.f_locals, active_limits.max_repr_chars)
        for name, (cur_type, cur_repr, cur_safe) in current.items():
            previous = state.snapshot.get(name)
            if previous is None:
                _append_event(
                    VariableChangeEvent(
                        seq=_next_seq(),
                        timestamp_ms=_elapsed_ms(start_ts),
                        line=state.last_line,
                        function=state.function,
                        frame_id=state.frame_id,
                        depth=state.depth,
                        name=name,
                        change_kind="created",
                        value=cur_safe,
                        previous_value=None,
                    ),
                    start_ts,
                )
            elif previous[0] != cur_type or previous[1] != cur_repr:
                _append_event(
                    VariableChangeEvent(
                        seq=_next_seq(),
                        timestamp_ms=_elapsed_ms(start_ts),
                        line=state.last_line,
                        function=state.function,
                        frame_id=state.frame_id,
                        depth=state.depth,
                        name=name,
                        change_kind="updated",
                        value=cur_safe,
                        previous_value=previous[2],
                    ),
                    start_ts,
                )
        state.snapshot = current

    status: ExecutionStatus = "completed"
    exit_reason: str | None = "finished"
    start_ts = time.monotonic()

    def _check_timeout() -> None:
        if (time.monotonic() - start_ts) * 1000.0 > active_limits.timeout_ms:
            _add_reason("timeout_ms")
            raise _TraceAbort("timeout_ms", "timeout")

    def _local_trace(frame: FrameType, event: str, arg: Any) -> Any:
        nonlocal active_depth
        state = frame_states.get(id(frame))
        if state is None:
            return None

        # Never trace our own internal abort signals
        if event == "exception" and isinstance(arg[1], _TraceAbort):
            return None

        _check_timeout()

        if event == "line":
            if state.last_line is not None:
                _emit_variable_diffs(frame, state, start_ts)
                _flush_output("stdout", stdout_buf, state, start_ts)
                _flush_output("stderr", stderr_buf, state, start_ts)
            rel_line = _to_relative_line(frame.f_lineno)
            state.last_line = rel_line
            _append_event(
                LineEvent(
                    seq=_next_seq(),
                    timestamp_ms=_elapsed_ms(start_ts),
                    line=rel_line,
                    function=state.function,
                    frame_id=state.frame_id,
                    depth=state.depth,
                ),
                start_ts,
            )
            return _local_trace

        if event == "exception":
            exc_type, exc_value, _ = arg
            if state.last_line is not None:
                _emit_variable_diffs(frame, state, start_ts)
            _flush_output("stdout", stdout_buf, state, start_ts)
            _flush_output("stderr", stderr_buf, state, start_ts)
            _append_event(
                ExceptionEvent(
                    seq=_next_seq(),
                    timestamp_ms=_elapsed_ms(start_ts),
                    line=_to_relative_line(frame.f_lineno),
                    function=state.function,
                    frame_id=state.frame_id,
                    depth=state.depth,
                    exception_type=exc_type.__name__,
                    message=sanitize_message(str(exc_value)),
                ),
                start_ts,
            )
            return _local_trace

        if event == "return":
            if state.last_line is not None:
                _emit_variable_diffs(frame, state, start_ts)
            _flush_output("stdout", stdout_buf, state, start_ts)
            _flush_output("stderr", stderr_buf, state, start_ts)
            _append_event(
                ReturnEvent(
                    seq=_next_seq(),
                    timestamp_ms=_elapsed_ms(start_ts),
                    line=state.last_line or _to_relative_line(frame.f_lineno),
                    function=state.function,
                    frame_id=state.frame_id,
                    depth=state.depth,
                    return_value=serialize_value(
                        arg, max_chars=active_limits.max_repr_chars
                    ),
                ),
                start_ts,
            )
            frame_states.pop(id(frame), None)
            active_depth = max(0, active_depth - 1)
            return None

        return _local_trace

    def _global_trace(frame: FrameType, event: str, arg: Any) -> Any:
        nonlocal active_depth, frame_counter
        del arg
        if event != "call" or not _is_fixture_frame(frame):
            return None

        _check_timeout()

        frame_counter += 1
        active_depth += 1
        state = _FrameState(
            frame_id=frame_counter,
            function=frame.f_code.co_name,
            depth=active_depth,
            last_line=None,
            snapshot=_snapshot_locals(
                frame.f_locals, active_limits.max_repr_chars
            ),
        )
        frame_states[id(frame)] = state

        safe_args = {
            name: safe_tuple[2] for name, safe_tuple in state.snapshot.items()
        }
        _append_event(
            CallEvent(
                seq=_next_seq(),
                timestamp_ms=_elapsed_ms(start_ts),
                line=_to_relative_line(frame.f_code.co_firstlineno),
                function=state.function,
                frame_id=state.frame_id,
                depth=state.depth,
                args=safe_args,
            ),
            start_ts,
        )
        return _local_trace

    with _TRACE_LOCK:
        previous_trace = sys.gettrace()
        start_ts = time.monotonic()
        try:
            with redirect_stdout(stdout_buf), redirect_stderr(stderr_buf):
                sys.settrace(_global_trace)
                try:
                    fixture.runner()
                finally:
                    sys.settrace(previous_trace)
        except _TraceAbort as abort:
            status = abort.status
            exit_reason = abort.reason
        except Exception as exc:
            status = "exception"
            exit_reason = f"{type(exc).__name__}: {sanitize_message(str(exc))}"
        finally:
            # Guarantee previous trace hook is always restored even on unexpected BaseException
            sys.settrace(previous_trace)

    # Flush any output written after the last traced event if limits allow
    if stdout_buf.truncated or stderr_buf.truncated:
        _add_reason("max_output_bytes")
    if status == "completed":
        for stream_name, buf in (("stdout", stdout_buf), ("stderr", stderr_buf)):
            pending = buf.drain_pending()
            if pending and _can_append_event():
                events.append(
                    OutputEvent(
                        seq=_next_seq(),
                        timestamp_ms=_elapsed_ms(start_ts),
                        line=None,
                        function=None,
                        frame_id=None,
                        depth=0,
                        stream=stream_name,
                        text=pending,
                        truncated=buf.truncated,
                    )
                )

    duration_ms = _elapsed_ms(start_ts)
    events.append(
        CompleteEvent(
            seq=_next_seq(),
            timestamp_ms=duration_ms,
            line=None,
            function=None,
            frame_id=None,
            depth=0,
            status=status,
            exit_reason=exit_reason,
            duration_ms=duration_ms,
            total_events=len(events) + 1,
            truncated=bool(truncation_reasons),
        )
    )

    session = TraceSession(
        session_id=uuid4().hex,
        language="python",
        execution_mode="trusted_fixture",
        is_simulated=False,
        executed_submitted_code=False,
        status=status,
        source_id=fixture.fixture_id,
        source_code=fixture.source_code,
        events=events,
        stdout=stdout_buf.getvalue(),
        stderr=stderr_buf.getvalue(),
        duration_ms=duration_ms,
        truncated=bool(truncation_reasons),
        truncation_reasons=truncation_reasons,
        limits_applied=active_limits,
        warnings=[],
    )

    # Enforce hard JSON payload byte budget cleanly without dropping 'complete'
    serialized_bytes = len(session.model_dump_json().encode("utf-8"))
    if serialized_bytes > active_limits.max_trace_bytes:
        _add_reason("max_trace_bytes")
        trimmed_events = session.events[:-1]
        while trimmed_events and serialized_bytes > active_limits.max_trace_bytes:
            trimmed_events.pop()
            complete_event = CompleteEvent(
                seq=len(trimmed_events) + 1,
                timestamp_ms=duration_ms,
                line=None,
                function=None,
                frame_id=None,
                depth=0,
                status=status if status != "completed" else "limit_reached",
                exit_reason="max_trace_bytes",
                duration_ms=duration_ms,
                total_events=len(trimmed_events) + 1,
                truncated=True,
            )
            session = session.model_copy(
                update={
                    "events": [*trimmed_events, complete_event],
                    "status": complete_event.status,
                    "truncated": True,
                    "truncation_reasons": truncation_reasons,
                }
            )
            serialized_bytes = len(session.model_dump_json().encode("utf-8"))

        if serialized_bytes > active_limits.max_trace_bytes:
            # Last-resort stdout/stderr trim while keeping complete event intact
            session = session.model_copy(
                update={
                    "stdout": session.stdout[:256],
                    "stderr": session.stderr[:256],
                    "truncated": True,
                    "truncation_reasons": truncation_reasons,
                }
            )

    return session
