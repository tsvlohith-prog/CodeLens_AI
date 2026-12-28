"""Typed exceptions and safe error mapping for Fly.io Sprites 2 (`2026-12-01`).

Security rules:
- Never include raw upstream response bodies, headers, or tokens in messages.
- Only allowlisted machine error codes may be extracted from upstream JSON.
- Every message is passed through `redact_secrets` defensively.
"""

from collections.abc import Iterable, Mapping
import json

from app.services.ai.base import redact_secrets
from app.services.execution.base import (
    ExecutionAdapterError,
    ExecutionTimeoutError,
    RemoteExecutionUnavailableError,
)

# Allowlisted upstream machine error codes safe to echo in diagnostics.
_KNOWN_UPSTREAM_CODES = frozenset(
    {
        "unsupported_on_sprites_2",
        "exec_timeout",
        "timeout_ms_too_large",
        "sprite_not_found",
        "session_not_found",
        "rate_limited",
        "unauthorized",
        "forbidden",
        "invalid_request",
    }
)


class SpritesError(ExecutionAdapterError):
    """Base secret-scrubbed exception for Fly.io Sprites 2 operations."""

    def __init__(
        self,
        message: str,
        *,
        code: str = "sprites_error",
        status_code: int = 502,
        upstream_status: int | None = None,
        retryable: bool = False,
        retry_after_sec: float | None = None,
        known_secrets: Iterable[str] = (),
    ) -> None:
        safe_message = redact_secrets(message, known_secrets)
        super().__init__(safe_message, code=code, status_code=status_code)
        self.upstream_status = upstream_status
        self.retryable = retryable
        self.retry_after_sec = retry_after_sec


class SpritesAuthError(SpritesError):
    """Raised when Sprites rejects authentication or authorization (401/403)."""

    def __init__(
        self,
        *,
        upstream_status: int = 401,
        message: str | None = None,
        known_secrets: Iterable[str] = (),
    ) -> None:
        status = 403 if upstream_status == 403 else 401
        default_msg = (
            "Fly.io Sprites denied access (HTTP 403). Check token permissions."
            if status == 403
            else "Fly.io Sprites rejected authentication credentials (HTTP 401)."
        )
        super().__init__(
            message or default_msg,
            code="sprites_forbidden" if status == 403 else "sprites_auth_error",
            status_code=status,
            upstream_status=upstream_status,
            known_secrets=known_secrets,
        )


class SpritesNotFoundError(SpritesError):
    """Raised when the target Sprite or exec session is missing (404)."""

    def __init__(
        self,
        message: str = "Requested Sprite or execution session was not found.",
        *,
        upstream_status: int | None = 404,
        known_secrets: Iterable[str] = (),
    ) -> None:
        super().__init__(
            message,
            code="sprites_not_found",
            status_code=404,
            upstream_status=upstream_status,
            known_secrets=known_secrets,
        )


class SpritesUnsupportedOperationError(SpritesError):
    """Raised for operations unsupported under Sprites 2 (`2026-12-01`) (409)."""

    def __init__(
        self,
        message: str = "Operation is not supported on Sprites 2 (API 2026-12-01).",
        *,
        upstream_status: int | None = 409,
        known_secrets: Iterable[str] = (),
    ) -> None:
        super().__init__(
            message,
            code="unsupported_on_sprites_2",
            status_code=409,
            upstream_status=upstream_status,
            known_secrets=known_secrets,
        )


class SpritesRateLimitError(SpritesError):
    """Raised when Sprites returns HTTP 429 rate limiting."""

    def __init__(
        self,
        message: str = "Fly.io Sprites rate limit reached (HTTP 429).",
        *,
        retry_after_sec: float | None = None,
        known_secrets: Iterable[str] = (),
    ) -> None:
        super().__init__(
            message,
            code="sprites_rate_limited",
            status_code=429,
            upstream_status=429,
            retryable=True,
            retry_after_sec=retry_after_sec,
            known_secrets=known_secrets,
        )


class SpritesUpstreamError(SpritesError):
    """Raised when Sprites returns an upstream 5xx server failure."""

    def __init__(
        self,
        *,
        upstream_status: int = 502,
        message: str | None = None,
        known_secrets: Iterable[str] = (),
    ) -> None:
        super().__init__(
            message or f"Fly.io Sprites upstream error (HTTP {upstream_status}).",
            code="sprites_upstream_error",
            status_code=502,
            upstream_status=upstream_status,
            retryable=True,
            known_secrets=known_secrets,
        )


class SpritesRequestTimeoutError(SpritesError):
    """Raised when the host HTTP request to the Sprites API times out."""

    def __init__(
        self,
        message: str = "Request to Fly.io Sprites API timed out.",
        *,
        known_secrets: Iterable[str] = (),
    ) -> None:
        super().__init__(
            message,
            code="sprites_request_timeout",
            status_code=504,
            retryable=True,
            known_secrets=known_secrets,
        )


class SpritesExecTimeoutError(SpritesError, ExecutionTimeoutError):
    """Raised when a remote Sprite command exceeds its execution timeout."""

    def __init__(
        self,
        message: str = "Remote Sprite command exceeded its execution timeout.",
        *,
        known_secrets: Iterable[str] = (),
    ) -> None:
        safe_message = redact_secrets(message, known_secrets)
        ExecutionAdapterError.__init__(
            self, safe_message, code="exec_timeout", status_code=504
        )
        self.upstream_status = None
        self.retryable = False
        self.retry_after_sec = None


class SpritesInvalidResponseError(SpritesError):
    """Raised when Sprites returns malformed JSON, NDJSON, or unexpected shape."""

    def __init__(
        self,
        message: str = "Fly.io Sprites returned a malformed or unexpected response.",
        *,
        upstream_status: int | None = None,
        known_secrets: Iterable[str] = (),
    ) -> None:
        super().__init__(
            message,
            code="sprites_invalid_response",
            status_code=502,
            upstream_status=upstream_status,
            known_secrets=known_secrets,
        )


class SpritesSizeLimitError(SpritesError):
    """Raised when upload, HTTP response, or command output exceeds byte caps."""

    def __init__(
        self,
        message: str = "Payload exceeded configured Sprites size limit.",
        *,
        code: str = "sprites_size_limit_exceeded",
        status_code: int = 502,
        known_secrets: Iterable[str] = (),
    ) -> None:
        super().__init__(
            message,
            code=code,
            status_code=status_code,
            known_secrets=known_secrets,
        )


class SpritesUnavailableError(SpritesError, RemoteExecutionUnavailableError):
    """Raised when Sprites is disabled, unconfigured, or unreachable."""

    def __init__(
        self,
        message: str = "Fly.io Sprites is disabled or not configured.",
        *,
        code: str = "sprites_unavailable",
        known_secrets: Iterable[str] = (),
    ) -> None:
        safe_message = redact_secrets(message, known_secrets)
        ExecutionAdapterError.__init__(
            self, safe_message, code=code, status_code=503
        )
        self.upstream_status = None
        self.retryable = False
        self.retry_after_sec = None


class SpritesRedirectBlockedError(SpritesError):
    """Raised when a 3xx redirect is blocked to protect Authorization headers."""

    def __init__(
        self,
        upstream_status: int,
        *,
        known_secrets: Iterable[str] = (),
    ) -> None:
        super().__init__(
            f"Blocked HTTP {upstream_status} redirect from Fly.io Sprites API "
            "to prevent credential forwarding.",
            code="sprites_redirect_blocked",
            status_code=502,
            upstream_status=upstream_status,
            known_secrets=known_secrets,
        )


def _parse_retry_after(headers: Mapping[str, str] | None) -> float | None:
    if not headers:
        return None
    for key, value in headers.items():
        if key.lower() == "retry-after":
            try:
                return max(0.0, float(value.strip()))
            except ValueError:
                return None
    return None


def extract_safe_upstream_code(raw_body: bytes | str | None) -> str | None:
    """Extract only an allowlisted machine error code from JSON error bodies."""
    if not raw_body:
        return None
    try:
        text = raw_body.decode("utf-8") if isinstance(raw_body, bytes) else raw_body
        parsed = json.loads(text)
    except (UnicodeDecodeError, json.JSONDecodeError, ValueError):
        return None
    if not isinstance(parsed, dict):
        return None

    for candidate in (
        parsed.get("code"),
        parsed.get("error") if isinstance(parsed.get("error"), str) else None,
        parsed.get("error", {}).get("code")
        if isinstance(parsed.get("error"), dict)
        else None,
    ):
        if isinstance(candidate, str) and candidate in _KNOWN_UPSTREAM_CODES:
            return candidate
    return None


def map_sprites_http_error(
    status: int,
    headers: Mapping[str, str] | None = None,
    raw_body: bytes | str | None = None,
    *,
    known_secrets: Iterable[str] = (),
) -> SpritesError:
    """Map an HTTP status from Sprites 2 to a safe typed exception.

    Raw upstream response bodies are inspected solely for allowlisted machine
    error codes and are never echoed in the returned exception message.
    """
    safe_code = extract_safe_upstream_code(raw_body)

    if 300 <= status <= 399:
        return SpritesRedirectBlockedError(status, known_secrets=known_secrets)
    if status in (401, 403):
        return SpritesAuthError(upstream_status=status, known_secrets=known_secrets)
    if status == 404:
        return SpritesNotFoundError(upstream_status=404, known_secrets=known_secrets)
    if status == 409:
        msg = (
            "Operation is not supported on Sprites 2 (API 2026-12-01)."
            if safe_code == "unsupported_on_sprites_2" or safe_code is None
            else f"Sprites 2 conflict error ({safe_code})."
        )
        return SpritesUnsupportedOperationError(
            msg,
            upstream_status=409,
            known_secrets=known_secrets,
        )
    if status == 429:
        return SpritesRateLimitError(
            retry_after_sec=_parse_retry_after(headers),
            known_secrets=known_secrets,
        )
    if status == 400 and safe_code == "timeout_ms_too_large":
        return SpritesError(
            "Requested Sprite exec timeout exceeded the allowed maximum.",
            code="timeout_ms_too_large",
            status_code=400,
            upstream_status=400,
            known_secrets=known_secrets,
        )
    if 500 <= status <= 599:
        return SpritesUpstreamError(
            upstream_status=status, known_secrets=known_secrets
        )

    suffix = f" ({safe_code})" if safe_code else ""
    return SpritesError(
        f"Fly.io Sprites request failed (HTTP {status}){suffix}.",
        code=safe_code or "sprites_request_error",
        status_code=502,
        upstream_status=status,
        known_secrets=known_secrets,
    )


def map_sprites_exec_error(
    error_code: str | None,
    *,
    known_secrets: Iterable[str] = (),
) -> SpritesError:
    """Map an exec stream terminal error code without exposing guest output."""
    if error_code == "exec_timeout":
        return SpritesExecTimeoutError(known_secrets=known_secrets)
    if error_code == "timeout_ms_too_large":
        return SpritesError(
            "Requested Sprite exec timeout exceeded the allowed maximum.",
            code="timeout_ms_too_large",
            status_code=400,
            known_secrets=known_secrets,
        )
    if error_code == "unsupported_on_sprites_2":
        return SpritesUnsupportedOperationError(known_secrets=known_secrets)
    safe_suffix = f" ({error_code})" if error_code in _KNOWN_UPSTREAM_CODES else ""
    return SpritesError(
        f"Remote Sprite command failed{safe_suffix}.",
        code=error_code if error_code in _KNOWN_UPSTREAM_CODES else "sprites_exec_error",
        status_code=502,
        known_secrets=known_secrets,
    )
