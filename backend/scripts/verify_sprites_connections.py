"""Stage 1 fail-closed verification script for Fly.io Sprites connectors.

Offline-safe design:
- Makes ZERO network calls unless `--approve-read-only` is passed explicitly.
- Reads `backend/.env` strictly in memory (never modifies `.env` or `os.environ`).
- Requires `SPRITES_ENABLED=false` as the expected baseline and rejects `true`.
- Requires API version `2026-12-01`.
- Permits ONLY `GET <api_base_url>/v1/oauth/connections` (15s timeout max).
- Never calls any Sprite lifecycle, exec, upload, discovery, or gateway endpoint.
- Redacts tokens, auth headers, raw connection IDs, secrets, and gateway URLs.
"""

import argparse
from collections.abc import Iterable, Mapping
import json
from pathlib import Path
import re
import sys
from typing import Any
from urllib.parse import urlparse

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.config import (  # noqa: E402
    DEFAULT_SPRITES_API_BASE_URL,
    SPRITES_API_VERSION,
    SpritesRuntimeConfig,
    _validate_https_base_url,
)
from app.services.ai.base import redact_secrets  # noqa: E402
from app.services.execution.sprites_client import (  # noqa: E402
    HttpTransport,
    SpritesClient,
    _default_transport,
    _sanitize_connector_dict,
)
from app.services.execution.sprites_errors import SpritesError  # noqa: E402

EXPECTED_API_VERSION = "2026-12-01"
ALLOWED_PATH = "/v1/oauth/connections"
STRICT_TIMEOUT_SEC = 15.0
MAX_RESPONSE_BYTES = 524_288
DEFAULT_ENV_FILE = BACKEND_DIR / ".env"

_GATEWAY_URL_RE = re.compile(
    r"(?i)(?:https?://)?[A-Za-z0-9._:\-\[\]]*/v1/gateway/[^\s\"'<>]*"
)
_FM2_TOKEN_RE = re.compile(r"(?<![A-Za-z0-9_])fm2_[A-Za-z0-9_\-]{12,}")
_GITHUB_TOKEN_RE = re.compile(
    r"(?:gh[opusr]_[A-Za-z0-9]{12,}|github_pat_[A-Za-z0-9_]{12,})"
)
_URL_USERINFO_RE = re.compile(r"(?i)https?://[^/\s:@\"']+:[^/\s@\"']+@[^\s\"'<>]*")
_CONTROL_CHAR_RE = re.compile(r"[\x00-\x1f\x7f]")


def _sanitize_text(text: str, known_secrets: Iterable[str] = ()) -> str:
    cleaned = _CONTROL_CHAR_RE.sub("", text)
    cleaned = redact_secrets(cleaned, known_secrets)
    cleaned = _FM2_TOKEN_RE.sub("[REDACTED]", cleaned)
    cleaned = _GITHUB_TOKEN_RE.sub("[REDACTED]", cleaned)
    cleaned = _URL_USERINFO_RE.sub("[REDACTED_URL]", cleaned)
    cleaned = _GATEWAY_URL_RE.sub("[REDACTED_GATEWAY]", cleaned)
    return cleaned


def _sanitize_value(value: Any, known_secrets: tuple[str, ...], *, depth: int = 0) -> Any:
    if depth >= 10:
        return None
    if isinstance(value, str):
        return _sanitize_text(value, known_secrets)[:200]
    if isinstance(value, bool) or value is None or isinstance(value, (int, float)):
        return value
    if isinstance(value, list):
        return [_sanitize_value(item, known_secrets, depth=depth + 1) for item in value[:50]]
    if isinstance(value, Mapping):
        sanitized_dict = _sanitize_connector_dict(value)
        return {
            _sanitize_text(str(k), known_secrets)[:64]: _sanitize_value(
                v, known_secrets, depth=depth + 1
            )
            for k, v in sanitized_dict.items()
            if isinstance(k, str)
        }
    return _sanitize_text(str(value), known_secrets)[:200]


def _mask_connection_id(conn_id: Any) -> str | None:
    if not isinstance(conn_id, str) or not conn_id.strip():
        return None
    cleaned = conn_id.strip()
    if len(cleaned) <= 6:
        return "****"
    return f"****{cleaned[-4:]}"


def _redact_connection_name(raw_name: Any, known_secrets: tuple[str, ...]) -> str | None:
    if not isinstance(raw_name, str) or not raw_name.strip():
        return None
    cleaned = raw_name.strip()
    redacted = _sanitize_text(cleaned, known_secrets)[:64]
    if not redacted:
        return None
    return redacted


def _load_env_file(env_path: Path) -> dict[str, str]:
    """Read `.env` strictly into memory without modifying files or `os.environ`."""
    if not env_path.is_file():
        raise ValueError("Expected backend/.env file does not exist.")
    values: dict[str, str] = {}
    for line in env_path.read_text(encoding="utf-8").splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#") or "=" not in stripped:
            continue
        key, raw_val = stripped.split("=", 1)
        val = raw_val.strip()
        if len(val) >= 2 and val[0] == val[-1] and val[0] in ("'", '"'):
            val = val[1:-1]
        values[key.strip()] = val
    return values


def _build_verified_config(env_map: Mapping[str, str]) -> SpritesRuntimeConfig:
    """Validate `.env` baseline strictly before any approved GET request."""
    enabled_raw = env_map.get("SPRITES_ENABLED", "").strip().lower()
    if enabled_raw != "false":
        raise ValueError(
            "Expected SPRITES_ENABLED=false baseline in backend/.env; refusing to run."
        )

    api_version = env_map.get("SPRITES_API_VERSION", SPRITES_API_VERSION).strip()
    if api_version != EXPECTED_API_VERSION or SPRITES_API_VERSION != EXPECTED_API_VERSION:
        raise ValueError(
            f"Sprites API version must equal {EXPECTED_API_VERSION}."
        )

    token = env_map.get("SPRITES_TOKEN", "").strip()
    if not token:
        raise ValueError("SPRITES_TOKEN is missing or empty in backend/.env.")
    if any(ch.isspace() for ch in token):
        raise ValueError("SPRITES_TOKEN contains invalid whitespace.")

    api_base_url = _validate_https_base_url(
        env_map.get("SPRITES_API_BASE_URL"), DEFAULT_SPRITES_API_BASE_URL
    )
    sprite_name = env_map.get("SPRITES_NAME", "").strip() or None

    return SpritesRuntimeConfig(
        api_base_url=api_base_url,
        api_version=EXPECTED_API_VERSION,
        sprite_name=sprite_name,
        _token=token,
        enabled=True,  # In-memory only after explicit --approve-read-only gate
        request_timeout_sec=STRICT_TIMEOUT_SEC,
        max_response_bytes=MAX_RESPONSE_BYTES,
    )


def run_stage_1_verification(
    *,
    env_file: Path = DEFAULT_ENV_FILE,
    transport: HttpTransport | None = None,
) -> tuple[int, dict[str, Any], tuple[str, ...]]:
    """Execute one guarded `GET /v1/oauth/connections` and return sanitized output."""
    env_map = _load_env_file(env_file)
    cfg = _build_verified_config(env_map)
    token = cfg._token or ""
    base_url = cfg.api_base_url.rstrip("/")
    base_transport = transport or _default_transport
    status_box: dict[str, int | None] = {"http_status": None}

    def guarded_transport(
        method: str,
        url: str,
        headers: dict[str, str],
        body: bytes | None,
        timeout_sec: float,
        max_response_bytes: int,
    ) -> tuple[int, dict[str, str], bytes]:
        parsed = urlparse(url)
        origin = f"{parsed.scheme}://{parsed.netloc}".rstrip("/")
        if (
            method != "GET"
            or parsed.scheme != "https"
            or origin != base_url
            or parsed.path != ALLOWED_PATH
            or parsed.query != ""
            or parsed.fragment != ""
            or parsed.username is not None
            or parsed.password is not None
            or body is not None
        ):
            raise SpritesError(
                "Blocked request outside approved GET /v1/oauth/connections endpoint.",
                code="endpoint_not_allowed",
                status_code=403,
                known_secrets=(token,),
            )
        clamped_timeout = max(1.0, min(timeout_sec, STRICT_TIMEOUT_SEC))
        status, resp_headers, data = base_transport(
            method, url, headers, None, clamped_timeout, max_response_bytes
        )
        status_box["http_status"] = status
        return status, resp_headers, data

    client = SpritesClient(config_provider=lambda: cfg, transport=guarded_transport)
    connections = client.list_connections()

    raw_ids = [
        str(c.get("id") or c.get("connection_id")).strip()
        for c in connections
        if isinstance(c, dict)
        and isinstance(c.get("id") or c.get("connection_id"), str)
        and str(c.get("id") or c.get("connection_id")).strip()
    ]
    known_secrets = tuple(s for s in (token, *raw_ids) if len(s) >= 6)

    sanitized_items: list[dict[str, Any]] = []
    for entry in connections:
        if not isinstance(entry, dict):
            continue
        raw_id = entry.get("id") or entry.get("connection_id")
        raw_auth = entry.get("auth_kind") or entry.get("auth_type") or entry.get("type")
        raw_policy = entry.get("access_policy")
        sanitized_items.append(
            {
                "id_hint": _mask_connection_id(raw_id),
                "provider": _sanitize_value(entry.get("provider"), known_secrets),
                "name": _redact_connection_name(entry.get("name"), known_secrets),
                "auth_kind": _sanitize_value(raw_auth, known_secrets),
                "status": _sanitize_value(entry.get("status"), known_secrets),
                "keys_present": sorted(
                    _sanitize_text(str(k), known_secrets)[:64]
                    for k in entry.keys()
                    if isinstance(k, str)
                ),
                "access_policy": (
                    _sanitize_value(raw_policy, known_secrets)
                    if raw_policy is not None
                    else None
                ),
            }
        )

    payload = {
        "ok": True,
        "http_status": status_box["http_status"],
        "connection_count": len(sanitized_items),
        "connections": sanitized_items,
    }
    return 0, payload, known_secrets


def _emit_json(payload: Mapping[str, Any], known_secrets: Iterable[str] = ()) -> None:
    rendered = json.dumps(payload, ensure_ascii=False)
    sys.stdout.write(_sanitize_text(rendered, known_secrets) + "\n")


def main(
    argv: list[str] | None = None,
    *,
    transport: HttpTransport | None = None,
) -> int:
    parser = argparse.ArgumentParser(
        description=(
            "Stage 1 read-only Fly.io Sprites connector metadata check "
            "(GET /v1/oauth/connections)."
        )
    )
    parser.add_argument(
        "--approve-read-only",
        action="store_true",
        help="Explicitly approve one read-only GET /v1/oauth/connections request.",
    )
    parser.add_argument(
        "--env-file",
        type=Path,
        default=DEFAULT_ENV_FILE,
        help="Path to backend/.env (read in memory only, never modified).",
    )
    args = parser.parse_args(argv)

    if not args.approve_read_only:
        _emit_json(
            {
                "ok": False,
                "error_code": "approval_required",
                "message": (
                    "Approval required: pass --approve-read-only to execute "
                    "GET /v1/oauth/connections. Zero network calls were made."
                ),
            }
        )
        return 2

    try:
        rc, payload, secrets_to_scrub = run_stage_1_verification(
            env_file=args.env_file,
            transport=transport,
        )
        _emit_json(payload, secrets_to_scrub)
        return rc
    except SpritesError as exc:
        _emit_json(
            {
                "ok": False,
                "error_code": exc.code,
                "message": _sanitize_text(exc.message),
            }
        )
        return 1
    except (ValueError, OSError) as exc:
        _emit_json(
            {
                "ok": False,
                "error_code": "config_error",
                "message": _sanitize_text(str(exc)),
            }
        )
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
