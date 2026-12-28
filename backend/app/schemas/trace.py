"""Pydantic v2 schemas and strict limits for Python execution traces."""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

EventType = Literal[
    "line",
    "variable_change",
    "call",
    "return",
    "exception",
    "output",
    "complete",
]

ExecutionMode = Literal["trusted_fixture", "mock", "remote_sprites"]
ExecutionStatus = Literal[
    "completed",
    "exception",
    "limit_reached",
    "timeout",
    "cancelled",
]
OutputStream = Literal["stdout", "stderr"]
ChangeKind = Literal["created", "updated"]
SupportedLanguage = Literal["python"]

# Hard upper bounds (requests can tighten limits, never exceed these)
HARD_MAX_EVENTS = 1000
HARD_MAX_OUTPUT_BYTES = 32_768
HARD_MAX_REPR_CHARS = 512
HARD_MAX_TRACE_BYTES = 524_288
HARD_MAX_TIMEOUT_MS = 10_000
HARD_MAX_CODE_CHARS = 16_384


class TraceLimits(BaseModel):
    """Strict resource and payload bounds applied to every trace session."""

    model_config = ConfigDict(extra="forbid")

    max_events: int = Field(default=500, ge=5, le=HARD_MAX_EVENTS)
    max_output_bytes: int = Field(
        default=8_192, ge=64, le=HARD_MAX_OUTPUT_BYTES
    )
    max_repr_chars: int = Field(default=200, ge=16, le=HARD_MAX_REPR_CHARS)
    max_trace_bytes: int = Field(
        default=131_072, ge=1_024, le=HARD_MAX_TRACE_BYTES
    )
    timeout_ms: int = Field(default=2_000, ge=100, le=HARD_MAX_TIMEOUT_MS)


class SafeValue(BaseModel):
    """Bounded, JSON-safe snapshot of a Python value."""

    model_config = ConfigDict(extra="forbid")

    type: str
    repr: str
    truncated: bool = False
    redacted: bool = False


class BaseTraceEvent(BaseModel):
    """Fields shared by every trace event."""

    model_config = ConfigDict(extra="forbid")

    seq: int = Field(ge=1)
    timestamp_ms: float = Field(ge=0.0)
    line: int | None = Field(default=None, ge=1)
    function: str | None = None
    frame_id: int | None = Field(default=None, ge=0)
    depth: int = Field(default=0, ge=0)


class LineEvent(BaseTraceEvent):
    type: Literal["line"] = "line"
    line: int = Field(ge=1)


class VariableChangeEvent(BaseTraceEvent):
    type: Literal["variable_change"] = "variable_change"
    name: str
    change_kind: ChangeKind
    value: SafeValue
    previous_value: SafeValue | None = None


class CallEvent(BaseTraceEvent):
    type: Literal["call"] = "call"
    function: str
    args: dict[str, SafeValue] = Field(default_factory=dict)


class ReturnEvent(BaseTraceEvent):
    type: Literal["return"] = "return"
    function: str
    return_value: SafeValue


class ExceptionEvent(BaseTraceEvent):
    type: Literal["exception"] = "exception"
    exception_type: str
    message: str


class OutputEvent(BaseTraceEvent):
    type: Literal["output"] = "output"
    stream: OutputStream
    text: str
    truncated: bool = False


class CompleteEvent(BaseTraceEvent):
    type: Literal["complete"] = "complete"
    status: ExecutionStatus
    exit_reason: str | None = None
    duration_ms: float = Field(ge=0.0)
    total_events: int = Field(ge=0)
    truncated: bool = False


TraceEvent = Annotated[
    LineEvent
    | VariableChangeEvent
    | CallEvent
    | ReturnEvent
    | ExceptionEvent
    | OutputEvent
    | CompleteEvent,
    Field(discriminator="type"),
]


class TraceSession(BaseModel):
    """Complete structured response for a traced or simulated execution."""

    model_config = ConfigDict(extra="forbid")

    session_id: str
    language: SupportedLanguage = "python"
    execution_mode: ExecutionMode
    is_simulated: bool
    executed_submitted_code: bool
    status: ExecutionStatus
    source_id: str | None = None
    source_code: str | None = None
    events: list[TraceEvent] = Field(default_factory=list)
    stdout: str = ""
    stderr: str = ""
    duration_ms: float = Field(ge=0.0)
    truncated: bool = False
    truncation_reasons: list[str] = Field(default_factory=list)
    limits_applied: TraceLimits
    warnings: list[str] = Field(default_factory=list)


class FixtureSummary(BaseModel):
    """Public metadata for a hardcoded trusted fixture program."""

    model_config = ConfigDict(extra="forbid")

    fixture_id: str
    title: str
    category: str
    filename: str
    description: str
    source_code: str


class FixtureTraceRequest(BaseModel):
    """Request to trace an allowlisted hardcoded fixture (never raw code)."""

    model_config = ConfigDict(extra="forbid")

    fixture_id: str = Field(min_length=1, max_length=64, pattern=r"^[a-z0-9_]+$")
    limits: TraceLimits = Field(default_factory=TraceLimits)


class MockExecutionRequest(BaseModel):
    """Request for a simulated mock trace (submitted code is NEVER executed)."""

    model_config = ConfigDict(extra="forbid")

    language: SupportedLanguage = "python"
    code: str = Field(default="", max_length=HARD_MAX_CODE_CHARS)
    scenario: str = Field(
        default="variables_demo",
        min_length=1,
        max_length=64,
        pattern=r"^[a-z0-9_]+$",
    )
    limits: TraceLimits = Field(default_factory=TraceLimits)


class RemoteExecutionRequest(BaseModel):
    """Request contract reserved for the Fly.io Sprites 2 remote adapter."""

    model_config = ConfigDict(extra="forbid")

    language: SupportedLanguage = "python"
    code: str = Field(min_length=1, max_length=HARD_MAX_CODE_CHARS)
    limits: TraceLimits = Field(default_factory=TraceLimits)
