"""Abstract remote execution adapter interface and error contracts."""

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
import threading

from app.schemas.trace import SupportedLanguage, TraceLimits, TraceSession


@dataclass(frozen=True)
class ExecutionRequest:
    """Normalized request passed to execution adapters."""

    code: str
    language: SupportedLanguage = "python"
    limits: TraceLimits = field(default_factory=TraceLimits)
    scenario: str | None = None


class CancellationToken:
    """Thread-safe cooperative cancellation signal for remote runs."""

    def __init__(self) -> None:
        self._event = threading.Event()

    def cancel(self) -> None:
        self._event.set()

    @property
    def is_cancelled(self) -> bool:
        return self._event.is_set()


class ExecutionAdapterError(Exception):
    """Base error raised by execution adapters."""

    def __init__(
        self,
        message: str,
        *,
        code: str = "execution_error",
        status_code: int = 500,
    ) -> None:
        super().__init__(message)
        self.message = message
        self.code = code
        self.status_code = status_code


class ExecutionTimeoutError(ExecutionAdapterError):
    def __init__(self, message: str = "Execution timed out.") -> None:
        super().__init__(message, code="execution_timeout", status_code=504)


class ExecutionCancelledError(ExecutionAdapterError):
    def __init__(self, message: str = "Execution was cancelled.") -> None:
        super().__init__(message, code="execution_cancelled", status_code=499)


class RemoteExecutionUnavailableError(ExecutionAdapterError):
    def __init__(
        self,
        message: str,
        *,
        code: str = "remote_execution_unavailable",
    ) -> None:
        super().__init__(message, code=code, status_code=503)


class ScenarioNotFoundError(ExecutionAdapterError):
    def __init__(self, scenario: str) -> None:
        super().__init__(
            f"Unknown mock scenario: {scenario}",
            code="scenario_not_found",
            status_code=404,
        )


class ExecutionAdapter(ABC):
    """Contract shared by mock, Fly.io Sprites 2, and future adapters."""

    @property
    @abstractmethod
    def adapter_name(self) -> str:
        """Short identifier for this adapter."""

    @abstractmethod
    def execute(
        self,
        request: ExecutionRequest,
        cancellation: CancellationToken | None = None,
    ) -> TraceSession:
        """Execute (or simulate) code and return a validated TraceSession."""

    @abstractmethod
    def cancel(self, session_id: str) -> bool:
        """Request cancellation of a running session if supported."""
