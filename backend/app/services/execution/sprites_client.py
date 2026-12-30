"""Standard-library HTTPS client for Fly.io Sprites 2 (`2026-12-01`).

Security constraints:
- Uses `get_sprites_runtime_config()` dynamically on every operation.
- Never enables Sprites automatically just because `SPRITES_TOKEN` exists.
- Enforces HTTPS (no userinfo/query/fragment), blocks HTTP 3xx redirects so
  `Authorization` headers are never forwarded, enforces request timeouts and
  strict response/upload byte limits before JSON parsing.
- Never logs or exposes `SPRITES_TOKEN`, raw upstream bodies, or internal
  gateway URLs.
- Does NOT implement HTTP `fs/read`, `fs/list`, or `fs/delete` endpoints
  (removed/unsupported under Sprites 2 `2026-12-01`).
- Does NOT implement `PUT /v1/oauth/connections/{id}` because its exact
  policy JSON sub-schema has not been verified against a live response.
"""

from collections.abc import Callable, Mapping
from dataclasses import dataclass
import json
import logging
import re
import threading
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode, urlparse
from urllib.request import HTTPRedirectHandler, Request, build_opener

from app.config import (
    SPRITES_API_VERSION,
    SpritesRuntimeConfig,
    get_sprites_runtime_config,
)
from app.services.ai.base import SecretRedactingFilter, redact_secrets
from app.services.execution.sprites_errors import (
    SpritesError,
    SpritesInvalidResponseError,
    SpritesRedirectBlockedError,
    SpritesRequestTimeoutError,
    SpritesSizeLimitError,
    SpritesUnavailableError,
    map_sprites_exec_error,
    map_sprites_http_error,
)

_logger = logging.getLogger("app.services.execution.sprites_client")
if not any(isinstance(f, SecretRedactingFilter) for f in _logger.filters):
    _logger.addFilter(SecretRedactingFilter())

SPRITES_HARD_MAX_UPLOAD_BYTES = 16_777_216
SPRITES_HARD_MAX_EXEC_TIMEOUT_MS = 600_000
SPRITES_HARD_MAX_ARGV = 128
SPRITES_HARD_MAX_ENV_VARS = 64
ALLOWED_KILL_SIGNALS = frozenset({"TERM", "HUP", "INT", "QUIT", "KILL"})

_SAFE_SEGMENT_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._\-]{0,127}$")
_CONTROL_CHAR_RE = re.compile(r"[\x00-\x1f\x7f]")

HttpTransport = Callable[
    [str, str, dict[str, str], bytes | None, float, int],
    tuple[int, dict[str, str], bytes],
]


class _NoRedirectHandler(HTTPRedirectHandler):
    """Refuse all 3xx redirects so Bearer credentials cannot leak cross-host."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):  # type: ignore[override]
        return None


def _default_transport(
    method: str,
    url: str,
    headers: dict[str, str],
    body: bytes | None,
    timeout_sec: float,
    max_response_bytes: int,
) -> tuple[int, dict[str, str], bytes]:
    parsed = urlparse(url)
    if parsed.scheme != "https" or not parsed.netloc:
        raise SpritesError(
            "Sprites API requests must use HTTPS.",
            code="insecure_endpoint",
            status_code=500,
        )
    req = Request(url=url, data=body, headers=headers, method=method)
    opener = build_opener(_NoRedirectHandler)
    try:
        with opener.open(req, timeout=timeout_sec) as resp:
            status = int(getattr(resp, "status", resp.getcode()))
            resp_headers = {k.lower(): v for k, v in resp.headers.items()}
            data = resp.read(max_response_bytes + 1)
            return status, resp_headers, data
    except HTTPError as exc:
        resp_headers = {
            k.lower(): v for k, v in (exc.headers.items() if exc.headers else [])
        }
        # Read a bounded slice only for allowlisted error-code inspection.
        err_cap = min(max_response_bytes, 16_384)
        data = exc.read(err_cap) if hasattr(exc, "read") else b""
        return int(exc.code), resp_headers, data


def _validate_segment(value: str, label: str) -> str:
    cleaned = value.strip()
    if (
        not cleaned
        or ".." in cleaned
        or not _SAFE_SEGMENT_RE.match(cleaned)
    ):
        raise SpritesError(
            f"Invalid {label} identifier.",
            code="invalid_identifier",
            status_code=400,
        )
    return quote(cleaned, safe="")


def _validate_remote_path(path: str) -> str:
    cleaned = path.strip()
    if (
        not cleaned
        or not cleaned.startswith("/")
        or "\\" in cleaned
        or "\x00" in cleaned
        or _CONTROL_CHAR_RE.search(cleaned)
    ):
        raise SpritesError(
            "Remote Sprite path must be a clean absolute POSIX path.",
            code="invalid_remote_path",
            status_code=400,
        )
    parts = cleaned.split("/")
    if any(part == ".." for part in parts):
        raise SpritesError(
            "Remote Sprite path must not contain traversal segments.",
            code="invalid_remote_path",
            status_code=400,
        )
    return cleaned


def _validate_https_url(url: str) -> str:
    parsed = urlparse(url)
    if (
        parsed.scheme != "https"
        or not parsed.netloc
        or parsed.username is not None
        or parsed.password is not None
        or parsed.query
        or parsed.fragment
    ):
        raise SpritesError(
            "Sprites API base URL must be a clean https:// origin.",
            code="insecure_endpoint",
            status_code=500,
        )
    return url.rstrip("/")


_SENSITIVE_KEY_PARTS = (
    "apikey",
    "cookie",
    "setcookie",
    "credential",
    "clientsecret",
    "accesstoken",
    "refreshtoken",
    "privatekey",
    "sessiontoken",
    "oauthtoken",
    "authorization",
    "password",
    "secret",
    "token",
    "gateway",
    "manageurl",
    "setupurl",
)


def _is_sensitive_connector_key(key: str) -> bool:
    normalized = key.lower().replace("-", "").replace("_", "")
    return any(part in normalized for part in _SENSITIVE_KEY_PARTS)


def _sanitize_connector_value(value: Any, *, depth: int = 0) -> Any:
    if depth >= 12:
        return None
    if isinstance(value, Mapping):
        return {
            k: _sanitize_connector_value(v, depth=depth + 1)
            for k, v in value.items()
            if isinstance(k, str) and not _is_sensitive_connector_key(k)
        }
    if isinstance(value, list):
        return [_sanitize_connector_value(item, depth=depth + 1) for item in value]
    return value


def _sanitize_connector_dict(item: Mapping[str, Any]) -> dict[str, Any]:
    """Recursively strip credential-bearing and gateway/management URL fields."""
    sanitized = _sanitize_connector_value(item)
    return sanitized if isinstance(sanitized, dict) else {}


@dataclass(frozen=True)
class SpritesExecResult:
    """Bounded, normalized result from `POST /v1/sprites/{name}/exec`."""

    session_id: str | None
    exit_status: int | None
    stdout: str
    stderr: str
    output_truncated: bool = False


class SpritesClient:
    """Mockable stdlib client for verified Sprites 2 (`2026-12-01`) endpoints."""

    def __init__(
        self,
        *,
        config_provider: Callable[[], SpritesRuntimeConfig] = get_sprites_runtime_config,
        transport: HttpTransport | None = None,
    ) -> None:
        self._config_provider = config_provider
        self._transport = transport or _default_transport
        self._sessions_lock = threading.Lock()
        self._active_sessions: dict[str, str] = {}

    def _require_config(self, *, require_sprite_name: bool) -> tuple[SpritesRuntimeConfig, str]:
        try:
            cfg = self._config_provider()
        except ValueError as exc:
            raise SpritesError(
                str(exc),
                code="invalid_sprites_config",
                status_code=500,
            ) from exc

        base_url = _validate_https_url(cfg.api_base_url)
        if not cfg.enabled:
            raise SpritesUnavailableError(
                "Fly.io Sprites integration is disabled (SPRITES_ENABLED=false).",
                code="sprites_disabled",
            )
        if not cfg._token:
            raise SpritesUnavailableError(
                "SPRITES_TOKEN is not configured on the backend.",
                code="sprites_token_missing",
            )
        if require_sprite_name and not cfg.sprite_name:
            raise SpritesUnavailableError(
                "SPRITES_NAME is not configured on the backend.",
                code="sprites_name_missing",
            )
        if cfg.api_version != SPRITES_API_VERSION:
            raise SpritesError(
                "Sprites API version must remain fixed at 2026-12-01.",
                code="invalid_api_version",
                status_code=500,
            )
        return cfg, base_url

    def _build_headers(
        self,
        token: str,
        *,
        content_type: str = "application/json",
        accept: str = "application/json",
    ) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {token}",
            "Sprites-Api-Version": SPRITES_API_VERSION,
            "Content-Type": content_type,
            "Accept": accept,
        }

    def _request(
        self,
        method: str,
        url: str,
        *,
        cfg: SpritesRuntimeConfig,
        body: bytes | None = None,
        content_type: str = "application/json",
        accept: str = "application/json",
    ) -> tuple[dict[str, str], bytes]:
        token = cfg._token or ""
        headers = self._build_headers(
            token, content_type=content_type, accept=accept
        )
        try:
            status, resp_headers, data = self._transport(
                method,
                url,
                headers,
                body,
                cfg.request_timeout_sec,
                cfg.max_response_bytes,
            )
        except TimeoutError as exc:
            raise SpritesRequestTimeoutError(known_secrets=(token,)) from exc
        except URLError as exc:
            reason = redact_secrets(str(exc.reason), (token,))
            if "timed out" in reason.lower():
                raise SpritesRequestTimeoutError(known_secrets=(token,)) from exc
            raise SpritesUnavailableError(
                "Unable to reach Fly.io Sprites API.",
                code="sprites_network_error",
                known_secrets=(token,),
            ) from exc

        if 300 <= status <= 399:
            raise SpritesRedirectBlockedError(status, known_secrets=(token,))
        if status >= 400:
            raise map_sprites_http_error(
                status,
                resp_headers,
                data,
                known_secrets=(token,),
            )
        if len(data) > cfg.max_response_bytes:
            raise SpritesSizeLimitError(
                "Fly.io Sprites response exceeded configured max_response_bytes.",
                code="sprites_response_too_large",
                status_code=502,
                known_secrets=(token,),
            )
        return resp_headers, data

    def _parse_json(
        self,
        raw: bytes,
        *,
        known_token: str,
        allow_empty: bool = False,
    ) -> Any:
        if not raw or not raw.strip():
            if allow_empty:
                return None
            raise SpritesInvalidResponseError(known_secrets=(known_token,))
        try:
            return json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError, ValueError) as exc:
            raise SpritesInvalidResponseError(known_secrets=(known_token,)) from exc

    def create_sprite(
        self,
        name: str | None = None,
        *,
        start: bool = False,
    ) -> dict[str, Any]:
        """Create a Sprite via `POST /v1/sprites` (default `start=False`)."""
        cfg, base_url = self._require_config(require_sprite_name=False)
        target_name = name if name is not None else cfg.sprite_name
        if not target_name:
            raise SpritesUnavailableError(
                "SPRITES_NAME is not configured on the backend.",
                code="sprites_name_missing",
            )
        # Validate identifier safely (never pass traversal/special chars)
        _validate_segment(target_name, "sprite_name")
        clean_name = target_name.strip()
        url = f"{base_url}/v1/sprites"
        body = json.dumps({"name": clean_name, "start": bool(start)}).encode("utf-8")
        _, raw = self._request("POST", url, cfg=cfg, body=body)
        parsed = self._parse_json(raw, known_token=cfg._token or "")
        if not isinstance(parsed, dict):
            raise SpritesInvalidResponseError(known_secrets=(cfg._token or "",))
        return _sanitize_connector_dict(parsed)

    def list_sprites(self) -> list[dict[str, Any]]:
        """List Sprites in the token's org via `GET /v1/sprites` (sanitized)."""
        cfg, base_url = self._require_config(require_sprite_name=False)
        url = f"{base_url}/v1/sprites"
        _, raw = self._request("GET", url, cfg=cfg)
        parsed = self._parse_json(raw, known_token=cfg._token or "")
        if isinstance(parsed, list):
            items = parsed
        elif isinstance(parsed, dict) and isinstance(parsed.get("sprites"), list):
            items = parsed["sprites"]
        elif isinstance(parsed, dict) and isinstance(parsed.get("data"), list):
            items = parsed["data"]
        else:
            raise SpritesInvalidResponseError(known_secrets=(cfg._token or "",))
        return [
            _sanitize_connector_dict(item)
            for item in items
            if isinstance(item, dict)
        ]

    def get_sprite(self, name: str | None = None) -> dict[str, Any]:
        """Inspect one Sprite via `GET /v1/sprites/{name}` (sanitized)."""
        cfg, base_url = self._require_config(require_sprite_name=False)
        target_name = name if name is not None else cfg.sprite_name
        if not target_name:
            raise SpritesUnavailableError(
                "SPRITES_NAME is not configured on the backend.",
                code="sprites_name_missing",
            )
        sprite_seg = _validate_segment(target_name, "sprite_name")
        url = f"{base_url}/v1/sprites/{sprite_seg}"
        _, raw = self._request("GET", url, cfg=cfg)
        parsed = self._parse_json(raw, known_token=cfg._token or "")
        if not isinstance(parsed, dict):
            raise SpritesInvalidResponseError(known_secrets=(cfg._token or "",))
        return _sanitize_connector_dict(parsed)

    def _parse_lifecycle_response(
        self,
        raw: bytes,
        *,
        known_token: str,
    ) -> dict[str, Any]:
        """Parse empty, JSON-object, or NDJSON lifecycle responses safely."""
        if not raw or not raw.strip():
            return {}
        try:
            text = raw.decode("utf-8")
        except UnicodeDecodeError as exc:
            raise SpritesInvalidResponseError(known_secrets=(known_token,)) from exc

        try:
            parsed = json.loads(text)
        except json.JSONDecodeError:
            lines = [line for line in text.splitlines() if line.strip()]
            if len(lines) <= 1:
                raise SpritesInvalidResponseError(known_secrets=(known_token,))
            events: list[dict[str, Any]] = []
            for line in lines:
                try:
                    item = json.loads(line)
                except json.JSONDecodeError as exc:
                    raise SpritesInvalidResponseError(known_secrets=(known_token,)) from exc
                if not isinstance(item, dict):
                    raise SpritesInvalidResponseError(known_secrets=(known_token,))
                events.append(_sanitize_connector_dict(item))
            return {"events": events}

        if not isinstance(parsed, dict):
            raise SpritesInvalidResponseError(known_secrets=(known_token,))
        return _sanitize_connector_dict(parsed)

    def start_sprite(self, name: str | None = None) -> dict[str, Any]:
        """Start a Sprite via `POST /v1/sprites/{name}/start` (sanitized)."""
        cfg, base_url = self._require_config(require_sprite_name=False)
        target_name = name if name is not None else cfg.sprite_name
        if not target_name:
            raise SpritesUnavailableError(
                "SPRITES_NAME is not configured on the backend.",
                code="sprites_name_missing",
            )
        sprite_seg = _validate_segment(target_name, "sprite_name")
        url = f"{base_url}/v1/sprites/{sprite_seg}/start"
        _, raw = self._request(
            "POST",
            url,
            cfg=cfg,
            accept="application/x-ndjson, application/json",
        )
        return self._parse_lifecycle_response(raw, known_token=cfg._token or "")

    def stop_sprite(self, name: str | None = None) -> dict[str, Any]:
        """Stop a Sprite via `POST /v1/sprites/{name}/stop` (sanitized)."""
        cfg, base_url = self._require_config(require_sprite_name=False)
        target_name = name if name is not None else cfg.sprite_name
        if not target_name:
            raise SpritesUnavailableError(
                "SPRITES_NAME is not configured on the backend.",
                code="sprites_name_missing",
            )
        sprite_seg = _validate_segment(target_name, "sprite_name")
        url = f"{base_url}/v1/sprites/{sprite_seg}/stop"
        _, raw = self._request(
            "POST",
            url,
            cfg=cfg,
            accept="application/x-ndjson, application/json",
        )
        return self._parse_lifecycle_response(raw, known_token=cfg._token or "")

    def get_active_session_id(self, job_id: str) -> str | None:
        with self._sessions_lock:
            return self._active_sessions.get(job_id)

    def write_file(
        self,
        path: str,
        data: bytes,
        *,
        working_dir: str | None = None,
    ) -> dict[str, Any] | None:
        """Upload raw bytes via `PUT /v1/sprites/{name}/fs/write`."""
        cfg, base_url = self._require_config(require_sprite_name=True)
        safe_path = _validate_remote_path(path)
        if len(data) > min(cfg.max_upload_bytes, SPRITES_HARD_MAX_UPLOAD_BYTES):
            raise SpritesSizeLimitError(
                "File upload exceeds configured max_upload_bytes.",
                code="sprites_upload_too_large",
                status_code=413,
                known_secrets=(cfg._token or "",),
            )
        params: dict[str, str] = {"path": safe_path}
        if working_dir is not None:
            params["workingDir"] = _validate_remote_path(working_dir)
        sprite_seg = _validate_segment(cfg.sprite_name or "", "sprite_name")
        url = f"{base_url}/v1/sprites/{sprite_seg}/fs/write?{urlencode(params)}"
        _, raw = self._request(
            "PUT",
            url,
            cfg=cfg,
            body=data,
            content_type="application/octet-stream",
        )
        parsed = self._parse_json(raw, known_token=cfg._token or "", allow_empty=True)
        if parsed is not None and not isinstance(parsed, dict):
            raise SpritesInvalidResponseError(known_secrets=(cfg._token or "",))
        return parsed

    def exec_command(
        self,
        argv: list[str],
        *,
        cwd: str | None = None,
        env: Mapping[str, str] | None = None,
        user: str | None = None,
        timeout_ms: int | None = None,
        max_output_bytes: int | None = None,
        stream: bool = True,
        job_id: str | None = None,
    ) -> SpritesExecResult:
        """Run an explicit `argv` command via `POST /v1/sprites/{name}/exec`.

        Never accepts shell command strings (`command`); callers must pass an
        explicit argument list.
        """
        cfg, base_url = self._require_config(require_sprite_name=True)
        token = cfg._token or ""
        if not argv or not isinstance(argv, list) or not all(isinstance(a, str) for a in argv):
            raise SpritesError(
                "Exec argv must be a non-empty list of strings.",
                code="invalid_exec_argv",
                status_code=400,
            )
        if len(argv) > SPRITES_HARD_MAX_ARGV:
            raise SpritesError(
                "Exec argv exceeds maximum argument count (128).",
                code="invalid_exec_argv",
                status_code=400,
            )

        effective_timeout = cfg.exec_timeout_ms if timeout_ms is None else timeout_ms
        effective_timeout = max(
            100,
            min(effective_timeout, cfg.exec_timeout_ms, SPRITES_HARD_MAX_EXEC_TIMEOUT_MS),
        )
        effective_output_cap = (
            cfg.max_output_bytes if max_output_bytes is None else max_output_bytes
        )
        effective_output_cap = max(1, min(effective_output_cap, cfg.max_output_bytes))

        payload: dict[str, Any] = {
            "argv": argv,
            "timeout_ms": effective_timeout,
            "max_output_bytes": effective_output_cap,
            "stream": stream,
        }
        if cwd is not None:
            payload["cwd"] = _validate_remote_path(cwd)
        if env is not None:
            if len(env) > SPRITES_HARD_MAX_ENV_VARS:
                raise SpritesError(
                    "Exec env exceeds maximum variable count (64).",
                    code="invalid_exec_env",
                    status_code=400,
                )
            payload["env"] = dict(env)
        if user is not None:
            payload["user"] = user

        sprite_seg = _validate_segment(cfg.sprite_name or "", "sprite_name")
        url = f"{base_url}/v1/sprites/{sprite_seg}/exec"
        body = json.dumps(payload).encode("utf-8")

        try:
            _, raw = self._request(
                "POST",
                url,
                cfg=cfg,
                body=body,
                accept="application/x-ndjson, application/json",
            )
            return self._parse_exec_response(
                raw,
                stream=stream,
                max_output_bytes=effective_output_cap,
                known_token=token,
                job_id=job_id,
            )
        finally:
            if job_id is not None:
                with self._sessions_lock:
                    self._active_sessions.pop(job_id, None)

    def _parse_exec_response(
        self,
        raw: bytes,
        *,
        stream: bool,
        max_output_bytes: int,
        known_token: str,
        job_id: str | None,
    ) -> SpritesExecResult:
        try:
            text = raw.decode("utf-8")
        except UnicodeDecodeError as exc:
            raise SpritesInvalidResponseError(known_secrets=(known_token,)) from exc

        events: list[dict[str, Any]] = []
        if stream:
            lines = [line for line in text.splitlines() if line.strip()]
            if not lines:
                raise SpritesInvalidResponseError(known_secrets=(known_token,))
            for line in lines:
                try:
                    item = json.loads(line)
                except json.JSONDecodeError as exc:
                    raise SpritesInvalidResponseError(known_secrets=(known_token,)) from exc
                if not isinstance(item, dict):
                    raise SpritesInvalidResponseError(known_secrets=(known_token,))
                events.append(item)
        else:
            parsed = self._parse_json(raw, known_token=known_token)
            if not isinstance(parsed, dict):
                raise SpritesInvalidResponseError(known_secrets=(known_token,))
            events.append(parsed)

        session_id: str | None = None
        exit_status: int | None = None
        stdout_parts: list[str] = []
        stderr_parts: list[str] = []
        stdout_bytes = 0
        stderr_bytes = 0
        output_truncated = False
        chunk_stdout_seen = False
        chunk_stderr_seen = False

        for ev in events:
            ev_type = ev.get("type")
            if isinstance(ev.get("session_id"), str) and ev["session_id"].strip():
                session_id = ev["session_id"].strip()
                if job_id is not None:
                    with self._sessions_lock:
                        self._active_sessions[job_id] = session_id

            if ev_type == "stdout" and isinstance(ev.get("data"), str):
                chunk_stdout_seen = True
                chunk, truncated, stdout_bytes = _clip_chunk(
                    ev["data"], stdout_bytes, max_output_bytes
                )
                stdout_parts.append(chunk)
                output_truncated = output_truncated or truncated
            elif ev_type == "stderr" and isinstance(ev.get("data"), str):
                chunk_stderr_seen = True
                chunk, truncated, stderr_bytes = _clip_chunk(
                    ev["data"], stderr_bytes, max_output_bytes
                )
                stderr_parts.append(chunk)
                output_truncated = output_truncated or truncated
            elif ev_type == "exec" or "exit_status" in ev:
                if isinstance(ev.get("stdout"), str):
                    stdout_parts, stdout_bytes, truncated = _merge_terminal_output(
                        stdout_parts,
                        stdout_bytes,
                        ev["stdout"],
                        chunks_seen=chunk_stdout_seen,
                        already_truncated=output_truncated,
                        max_bytes=max_output_bytes,
                    )
                    output_truncated = output_truncated or truncated
                if isinstance(ev.get("stderr"), str):
                    stderr_parts, stderr_bytes, truncated = _merge_terminal_output(
                        stderr_parts,
                        stderr_bytes,
                        ev["stderr"],
                        chunks_seen=chunk_stderr_seen,
                        already_truncated=output_truncated,
                        max_bytes=max_output_bytes,
                    )
                    output_truncated = output_truncated or truncated
                if isinstance(ev.get("exit_status"), int) and not isinstance(
                    ev.get("exit_status"), bool
                ):
                    exit_status = ev["exit_status"]
                err_code = _extract_exec_event_error_code(ev)
                if err_code:
                    exc = map_sprites_exec_error(err_code, known_secrets=(known_token,))
                    if session_id is not None:
                        exc.session_id = session_id  # type: ignore[attr-defined]
                    raise exc
            elif ev_type == "error":
                err_code = _extract_exec_event_error_code(ev)
                exc = map_sprites_exec_error(err_code, known_secrets=(known_token,))
                if session_id is not None:
                    exc.session_id = session_id  # type: ignore[attr-defined]
                raise exc

        return SpritesExecResult(
            session_id=session_id,
            exit_status=exit_status,
            stdout="".join(stdout_parts),
            stderr="".join(stderr_parts),
            output_truncated=output_truncated,
        )

    def kill_exec(
        self,
        session_id: str,
        *,
        signal: str = "TERM",
    ) -> dict[str, Any]:
        """Terminate an exec session via `POST /v1/sprites/{name}/exec/{id}/kill`."""
        cfg, base_url = self._require_config(require_sprite_name=True)
        if signal not in ALLOWED_KILL_SIGNALS:
            raise SpritesError(
                "Invalid kill signal requested.",
                code="invalid_kill_signal",
                status_code=400,
            )
        sprite_seg = _validate_segment(cfg.sprite_name or "", "sprite_name")
        session_seg = _validate_segment(session_id, "session_id")
        url = f"{base_url}/v1/sprites/{sprite_seg}/exec/{session_seg}/kill"
        body = json.dumps({"signal": signal}).encode("utf-8")
        _, raw = self._request("POST", url, cfg=cfg, body=body)
        parsed = self._parse_json(raw, known_token=cfg._token or "")
        if not isinstance(parsed, dict):
            raise SpritesInvalidResponseError(known_secrets=(cfg._token or "",))
        return parsed

    def create_checkpoint(self, checkpoint_id: str | None = None) -> dict[str, Any]:
        """Create a checkpoint via `POST /v1/sprites/{name}/checkpoint`."""
        cfg, base_url = self._require_config(require_sprite_name=True)
        sprite_seg = _validate_segment(cfg.sprite_name or "", "sprite_name")
        payload: dict[str, Any] = {}
        if checkpoint_id is not None:
            _validate_segment(checkpoint_id, "checkpoint_id")
            payload["id"] = checkpoint_id.strip()
        url = f"{base_url}/v1/sprites/{sprite_seg}/checkpoint"
        _, raw = self._request(
            "POST", url, cfg=cfg, body=json.dumps(payload).encode("utf-8")
        )
        parsed = self._parse_json(raw, known_token=cfg._token or "", allow_empty=True)
        if parsed is None:
            return {}
        if not isinstance(parsed, dict):
            raise SpritesInvalidResponseError(known_secrets=(cfg._token or "",))
        return parsed

    def list_checkpoints(self) -> list[Any] | dict[str, Any]:
        """List checkpoints via `GET /v1/sprites/{name}/checkpoints`."""
        cfg, base_url = self._require_config(require_sprite_name=True)
        sprite_seg = _validate_segment(cfg.sprite_name or "", "sprite_name")
        url = f"{base_url}/v1/sprites/{sprite_seg}/checkpoints"
        _, raw = self._request("GET", url, cfg=cfg)
        parsed = self._parse_json(raw, known_token=cfg._token or "")
        if not isinstance(parsed, (list, dict)):
            raise SpritesInvalidResponseError(known_secrets=(cfg._token or "",))
        return parsed

    def restore_checkpoint(self, checkpoint_id: str) -> dict[str, Any]:
        """Restore checkpoint via `POST /v1/sprites/{name}/checkpoints/{id}/restore`."""
        cfg, base_url = self._require_config(require_sprite_name=True)
        sprite_seg = _validate_segment(cfg.sprite_name or "", "sprite_name")
        ckpt_seg = _validate_segment(checkpoint_id, "checkpoint_id")
        url = f"{base_url}/v1/sprites/{sprite_seg}/checkpoints/{ckpt_seg}/restore"
        _, raw = self._request("POST", url, cfg=cfg, body=b"{}")
        parsed = self._parse_json(raw, known_token=cfg._token or "", allow_empty=True)
        if parsed is None:
            return {}
        if not isinstance(parsed, dict):
            raise SpritesInvalidResponseError(known_secrets=(cfg._token or "",))
        return parsed

    def get_network_policy(self) -> dict[str, Any]:
        """Fetch egress rules via `GET /v1/sprites/{name}/policy/network`."""
        cfg, base_url = self._require_config(require_sprite_name=True)
        sprite_seg = _validate_segment(cfg.sprite_name or "", "sprite_name")
        url = f"{base_url}/v1/sprites/{sprite_seg}/policy/network"
        _, raw = self._request("GET", url, cfg=cfg)
        parsed = self._parse_json(raw, known_token=cfg._token or "")
        if not isinstance(parsed, dict):
            raise SpritesInvalidResponseError(known_secrets=(cfg._token or "",))
        return parsed

    def set_network_policy(self, rules: list[dict[str, str]]) -> dict[str, Any]:
        """Replace egress rules via `POST /v1/sprites/{name}/policy/network`."""
        cfg, base_url = self._require_config(require_sprite_name=True)
        if not isinstance(rules, list) or not all(isinstance(r, dict) for r in rules):
            raise SpritesError(
                "Network policy rules must be a list of objects.",
                code="invalid_network_policy",
                status_code=400,
            )
        sprite_seg = _validate_segment(cfg.sprite_name or "", "sprite_name")
        url = f"{base_url}/v1/sprites/{sprite_seg}/policy/network"
        body = json.dumps({"rules": rules}).encode("utf-8")
        _, raw = self._request("POST", url, cfg=cfg, body=body)
        parsed = self._parse_json(raw, known_token=cfg._token or "", allow_empty=True)
        if parsed is None:
            return {"rules": rules}
        if not isinstance(parsed, dict):
            raise SpritesInvalidResponseError(known_secrets=(cfg._token or "",))
        return parsed

    def list_connections(self) -> list[dict[str, Any]]:
        """List org connectors via `GET /v1/oauth/connections` (sanitized)."""
        cfg, base_url = self._require_config(require_sprite_name=False)
        url = f"{base_url}/v1/oauth/connections"
        _, raw = self._request("GET", url, cfg=cfg)
        parsed = self._parse_json(raw, known_token=cfg._token or "")
        if isinstance(parsed, list):
            items = parsed
        elif isinstance(parsed, dict) and isinstance(parsed.get("connections"), list):
            items = parsed["connections"]
        elif isinstance(parsed, dict) and isinstance(parsed.get("data"), list):
            items = parsed["data"]
        else:
            raise SpritesInvalidResponseError(known_secrets=(cfg._token or "",))
        return [
            _sanitize_connector_dict(item)
            for item in items
            if isinstance(item, dict)
        ]

    def get_connection(self, connection_id: str) -> dict[str, Any]:
        """Get one connector via `GET /v1/oauth/connections/{id}` (sanitized)."""
        cfg, base_url = self._require_config(require_sprite_name=False)
        conn_seg = _validate_segment(connection_id, "connection_id")
        url = f"{base_url}/v1/oauth/connections/{conn_seg}"
        _, raw = self._request("GET", url, cfg=cfg)
        parsed = self._parse_json(raw, known_token=cfg._token or "")
        if not isinstance(parsed, dict):
            raise SpritesInvalidResponseError(known_secrets=(cfg._token or "",))
        return _sanitize_connector_dict(parsed)


def _extract_exec_event_error_code(event: Mapping[str, Any]) -> str | None:
    """Read error code from nested `error.code`, string `error`, or top-level `code`."""
    err_val = event.get("error")
    if isinstance(err_val, dict):
        nested = err_val.get("code")
        if isinstance(nested, str) and nested.strip():
            return nested.strip()
    elif isinstance(err_val, str) and err_val.strip():
        return err_val.strip()
    top_code = event.get("code")
    if isinstance(top_code, str) and top_code.strip():
        return top_code.strip()
    return None


def _merge_terminal_output(
    parts: list[str],
    current_bytes: int,
    terminal_text: str,
    *,
    chunks_seen: bool,
    already_truncated: bool,
    max_bytes: int,
) -> tuple[list[str], int, bool]:
    """Avoid duplicating stdout/stderr when terminal `exec` repeats chunks.

    Conservative policy (confirm live Sprites 2 semantics in Phase 7.4):
    - If no streaming chunks were seen, keep terminal output as-is.
    - If terminal text equals accumulated chunks (or is a prefix already
      covered when output was clipped), skip the duplicate.
    - If terminal text starts with accumulated chunks, append only the suffix.
    - Otherwise treat terminal text as distinct trailing output and append.
    """
    if not chunks_seen:
        chunk, truncated, new_bytes = _clip_chunk(terminal_text, current_bytes, max_bytes)
        parts.append(chunk)
        return parts, new_bytes, truncated

    accumulated = "".join(parts)
    if terminal_text == accumulated or (already_truncated and accumulated.startswith(terminal_text)):
        return parts, current_bytes, already_truncated
    if terminal_text.startswith(accumulated):
        suffix = terminal_text[len(accumulated):]
        chunk, truncated, new_bytes = _clip_chunk(suffix, current_bytes, max_bytes)
        if chunk:
            parts.append(chunk)
        return parts, new_bytes, truncated
    chunk, truncated, new_bytes = _clip_chunk(terminal_text, current_bytes, max_bytes)
    if chunk:
        parts.append(chunk)
    return parts, new_bytes, truncated


def _clip_chunk(
    text: str,
    current_bytes: int,
    max_bytes: int,
) -> tuple[str, bool, int]:
    remaining = max_bytes - current_bytes
    if remaining <= 0:
        return "", True, current_bytes
    encoded = text.encode("utf-8")
    if len(encoded) <= remaining:
        return text, False, current_bytes + len(encoded)
    clipped = encoded[:remaining].decode("utf-8", errors="ignore")
    return clipped, True, current_bytes + len(clipped.encode("utf-8"))
