"""Fly.io Sprites 2 (API version 2026-12-01) remote execution adapter.

Phase 7.2 status:
- Preserves the Phase 3 public interface (`SpritesConfig`, `SpritesExecutionAdapter`).
- Arbitrary submitted-code execution (`execute`) REMAINS DISABLED (HTTP 503) on
  the single connector-enabled Sprite until separate isolation is approved.
- Never enables Sprites automatically just because `SPRITES_TOKEN` is set.
- `run_trusted_agent_task()` is restricted strictly to the configured trusted
  `agent.py` entrypoint with a JSON task file (zero arbitrary shell/code).
"""

from dataclasses import dataclass, field
import re
from typing import Any

from app.config import (
    DEFAULT_SPRITES_AGENT_PATH,
    DEFAULT_SPRITES_API_BASE_URL,
    SpritesRuntimeConfig,
    get_sprites_runtime_config,
)
from app.schemas.trace import TraceSession
from app.services.execution.base import (
    CancellationToken,
    ExecutionAdapter,
    ExecutionCancelledError,
    ExecutionRequest,
)
from app.services.execution.sprites_client import SpritesClient, SpritesExecResult
from app.services.execution.sprites_errors import (
    SpritesError,
    SpritesUnavailableError,
)

SPRITES_DEFAULT_BASE_URL = DEFAULT_SPRITES_API_BASE_URL
SPRITES_API_VERSION = "2026-12-01"
SPRITES_MAX_TIMEOUT_MS = 600_000
_JOB_ID_RE = re.compile(r"^[a-f0-9]{8,64}$")


@dataclass(frozen=True)
class SpritesConfig:
    """Server-side configuration snapshot for Fly.io Sprites 2."""

    api_base_url: str = SPRITES_DEFAULT_BASE_URL
    api_version: str = SPRITES_API_VERSION
    sprite_name: str | None = None
    # Secret token stays private on the server; never serialize or log it.
    _token: str | None = field(default=None, repr=False)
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
    """Preserves Phase 3 contract while exposing safe trusted-agent helpers.

    Verified Sprites 2 (`2026-12-01`) endpoints used via `SpritesClient`:
    - Upload:      PUT  /v1/sprites/{name}/fs/write
    - Execute:     POST /v1/sprites/{name}/exec
    - Cancel:      POST /v1/sprites/{name}/exec/{session_id}/kill
    - Connectors:  GET  /v1/oauth/connections
    """

    def __init__(
        self,
        config: SpritesConfig | None = None,
        *,
        client: SpritesClient | None = None,
    ) -> None:
        self._config = config or SpritesConfig()
        self._client = client

    @property
    def adapter_name(self) -> str:
        return "remote_sprites"

    @property
    def config(self) -> SpritesConfig:
        return self._config

    def _effective_client(self) -> SpritesClient:
        if self._client is not None:
            return self._client
        return SpritesClient(config_provider=get_sprites_runtime_config)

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
        """Keep arbitrary submitted-code remote execution DISABLED (HTTP 503)."""
        if cancellation is not None and cancellation.is_cancelled:
            raise ExecutionCancelledError(
                "Remote execution cancelled before dispatch."
            )
        _ = self.build_exec_payload(request)
        raise SpritesUnavailableError(
            "Arbitrary remote code execution on Fly.io Sprites 2 is disabled "
            "to protect connector isolation. Submitted code was NOT executed.",
            code="sprites_disabled_phase_3",
        )

    def cancel(self, session_id: str) -> bool:
        """Keep arbitrary remote execution cancellation disabled (HTTP 503)."""
        raise SpritesUnavailableError(
            f"Cannot cancel remote session '{session_id}': arbitrary Fly.io "
            "Sprites 2 code execution is disabled.",
            code="sprites_disabled_phase_3",
        )

    def run_trusted_agent_task(
        self,
        *,
        job_id: str,
        task_payload_bytes: bytes,
        runtime_config: SpritesRuntimeConfig | None = None,
    ) -> SpritesExecResult:
        """Upload a JSON task file and invoke ONLY the trusted `agent.py`."""
        if not _JOB_ID_RE.match(job_id):
            raise SpritesError(
                "Invalid agent job identifier.",
                code="invalid_job_id",
                status_code=400,
            )
        cfg = runtime_config or get_sprites_runtime_config()
        if not cfg.enabled:
            raise SpritesUnavailableError(
                "Fly.io Sprites integration is disabled (SPRITES_ENABLED=false).",
                code="sprites_disabled",
            )
        agent_path = (cfg.agent_path or DEFAULT_SPRITES_AGENT_PATH).strip()
        if not agent_path.startswith("/") or not agent_path.endswith(".py") or ".." in agent_path:
            raise SpritesError(
                "Configured SPRITES_AGENT_PATH must be a clean absolute .py path.",
                code="invalid_agent_path",
                status_code=500,
            )

        client = self._effective_client()
        task_path = f"/tmp/codelens_jobs/{job_id}/task.json"
        client.write_file(task_path, task_payload_bytes)
        return client.exec_command(
            ["python3", "-I", "-B", agent_path, task_path],
            env={"PYTHONDONTWRITEBYTECODE": "1"},
            timeout_ms=cfg.exec_timeout_ms,
            max_output_bytes=cfg.max_output_bytes,
            stream=True,
            job_id=job_id,
        )

    def cancel_agent_session(self, session_id: str) -> dict[str, Any]:
        """Cancel a tracked trusted-agent exec session via Sprites 2 kill API."""
        return self._effective_client().kill_exec(session_id, signal="TERM")
