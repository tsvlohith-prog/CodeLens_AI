"""Fly.io Sprites 2 (API version 2026-12-01) remote execution adapter design.

Phase 3 status:
- Structural adapter prepared against the official Sprites 2 HTTP exec contract.
- Makes ZERO outbound network calls, creates NO Sprites, and does NOT read or
  expose credentials outside server-side memory.
"""

from dataclasses import dataclass
from typing import Any

from app.schemas.trace import TraceSession
from app.services.execution.base import (
    CancellationToken,
    ExecutionAdapter,
    ExecutionCancelledError,
    ExecutionRequest,
    RemoteExecutionUnavailableError,
)

SPRITES_DEFAULT_BASE_URL = "https://api.sprites.dev"
SPRITES_API_VERSION = "2026-12-01"
SPRITES_MAX_TIMEOUT_MS = 600_000


@dataclass(frozen=True)
class SpritesConfig:
    """Server-side configuration for Fly.io Sprites 2."""

    api_base_url: str = SPRITES_DEFAULT_BASE_URL
    api_version: str = SPRITES_API_VERSION
    sprite_name: str | None = None
    # Secret token stays private on the server; never serialize or log it.
    _token: str | None = None
    enabled: bool = False

    @property
    def token_configured(self) -> bool:
        return bool(self._token)

    def public_summary(self) -> dict[str, str | bool | None]:
        """Return safe non-secret diagnostics for API/health inspection."""
        return {
            "provider": "fly_sprites_2",
            "api_base_url": self.api_base_url,
            "api_version": self.api_version,
            "sprite_name": self.sprite_name,
            "token_configured": self.token_configured,
            "enabled": self.enabled,
        }


class SpritesExecutionAdapter(ExecutionAdapter):
    """Prepares safe Sprites 2 (`2026-12-01`) execution requests.

    Endpoints targeted for Phase 7 (once approved):
    - Execute: POST /v1/sprites/{name}/exec
    - Cancel:  POST /v1/sprites/{name}/exec/{session_id}/kill
    - Connectors: GET /v1/oauth/connections
    """

    def __init__(self, config: SpritesConfig | None = None) -> None:
        self._config = config or SpritesConfig()

    @property
    def adapter_name(self) -> str:
        return "remote_sprites"

    @property
    def config(self) -> SpritesConfig:
        return self._config

    def build_headers(self, *, include_auth: bool = False) -> dict[str, str]:
        """Build Sprites 2 headers without leaking credentials by default."""
        headers = {
            "Sprites-Api-Version": self._config.api_version,
            "Content-Type": "application/json",
            "Accept": "application/json",
        }
        if include_auth and self._config._token:
            headers["Authorization"] = f"Bearer {self._config._token}"
        return headers

    def build_exec_url(self) -> str:
        sprite_name = self._config.sprite_name or "<sprite-name>"
        base = self._config.api_base_url.rstrip("/")
        return f"{base}/v1/sprites/{sprite_name}/exec"

    def build_kill_url(self, session_id: str) -> str:
        sprite_name = self._config.sprite_name or "<sprite-name>"
        base = self._config.api_base_url.rstrip("/")
        return f"{base}/v1/sprites/{sprite_name}/exec/{session_id}/kill"

    def build_exec_payload(self, request: ExecutionRequest) -> dict[str, Any]:
        """Build a bounded Sprites 2 exec payload forwarding NO host secrets."""
        timeout_ms = min(
            max(100, request.limits.timeout_ms),
            SPRITES_MAX_TIMEOUT_MS,
        )
        # Never forward host os.environ or API keys into the Sprite process.
        return {
            "argv": ["python3", "-I", "-B", "-"],
            "env": {"PYTHONDONTWRITEBYTECODE": "1"},
            "timeout_ms": timeout_ms,
            "max_output_bytes": request.limits.max_output_bytes,
            "stream": False,
        }

    def execute(
        self,
        request: ExecutionRequest,
        cancellation: CancellationToken | None = None,
    ) -> TraceSession:
        if cancellation is not None and cancellation.is_cancelled:
            raise ExecutionCancelledError(
                "Remote execution cancelled before dispatch."
            )
        # Validate payload construction locally; perform zero network calls in Phase 3.
        _ = self.build_exec_payload(request)
        raise RemoteExecutionUnavailableError(
            "Fly.io Sprites 2 remote execution is not enabled in Phase 3. "
            "No cloud resources were created and submitted code was NOT executed.",
            code="sprites_disabled_phase_3",
        )

    def cancel(self, session_id: str) -> bool:
        raise RemoteExecutionUnavailableError(
            f"Cannot cancel remote session '{session_id}': Fly.io Sprites 2 "
            "remote execution is not enabled in Phase 3.",
            code="sprites_disabled_phase_3",
        )
