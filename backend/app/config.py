"""Minimal configuration loaded from environment variables."""

from dataclasses import dataclass, field
import os
from pathlib import Path
import re
from urllib.parse import urlparse

BASE_DIR = Path(__file__).resolve().parent.parent

APP_NAME = "CodeLens AI Backend"
APP_VERSION = "0.1.0"
APP_ENV = os.getenv("APP_ENV", "development")

DEFAULT_ORIGINS = "http://localhost:5173,http://127.0.0.1:5173"
FRONTEND_ORIGINS: list[str] = [
    origin.strip()
    for origin in os.getenv("FRONTEND_ORIGINS", DEFAULT_ORIGINS).split(",")
    if origin.strip()
]

_raw_db_path = Path(os.getenv("DATABASE_PATH", "data/codelens.db"))
DATABASE_PATH: Path = (
    _raw_db_path if _raw_db_path.is_absolute() else BASE_DIR / _raw_db_path
)

# Fly.io Sprites 2 configuration (server-side only; remote execution disabled in Phase 3)
SPRITES_API_BASE_URL = os.getenv(
    "SPRITES_API_BASE_URL", "https://api.sprites.dev"
)
SPRITES_API_VERSION = "2026-12-01"
SPRITES_NAME = os.getenv("SPRITES_NAME") or None
SPRITES_TOKEN_CONFIGURED = bool(os.getenv("SPRITES_TOKEN"))


def _parse_bool(value: str | None, default: bool) -> bool:
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def is_demo_mode() -> bool:
    """Return True when running in hardened public-demo mode (default False)."""
    return _parse_bool(os.getenv("CODELENS_DEMO_MODE"), False)


def get_frontend_dist_dir() -> Path | None:
    """Return configured built frontend dist directory for same-origin serving."""
    raw = os.getenv("FRONTEND_DIST_DIR", "").strip()
    if not raw:
        return None
    return Path(raw)


def _parse_int(value: str | None, default: int, *, minimum: int, maximum: int) -> int:
    if value is None:
        return default
    try:
        parsed = int(value.strip())
    except ValueError:
        return default
    return max(minimum, min(maximum, parsed))


def _parse_float(
    value: str | None,
    default: float,
    *,
    minimum: float,
    maximum: float,
) -> float:
    if value is None:
        return default
    try:
        parsed = float(value.strip())
    except ValueError:
        return default
    return max(minimum, min(maximum, parsed))


@dataclass(frozen=True)
class AIRuntimeConfig:
    """Backend-only AI configuration read dynamically from environment vars.

    NOTE: No platform-funded Groq or OpenRouter backups are read here.
    BYOK keys are supplied at runtime and kept strictly in backend memory.
    """

    gemini_api_key: str | None
    gemini_default_model: str
    gemini_store_interactions: bool
    allow_deterministic_fallback: bool
    request_timeout_sec: float
    max_retries: int
    max_input_chars: int
    max_output_tokens: int
    platform_daily_req_limit: int
    platform_per_minute_limit: int


def get_ai_runtime_config() -> AIRuntimeConfig:
    """Read current AI environment settings (never exposed to frontend)."""
    raw_key = os.getenv("GEMINI_API_KEY", "").strip()
    return AIRuntimeConfig(
        gemini_api_key=raw_key or None,
        gemini_default_model=os.getenv("GEMINI_DEFAULT_MODEL", "gemini-helium").strip()
        or "gemini-helium",
        gemini_store_interactions=_parse_bool(
            os.getenv("GEMINI_STORE_INTERACTIONS"), False
        ),
        allow_deterministic_fallback=_parse_bool(
            os.getenv("AI_ALLOW_DETERMINISTIC_FALLBACK"), True
        ),
        request_timeout_sec=_parse_float(
            os.getenv("AI_REQUEST_TIMEOUT_SEC"), 25.0, minimum=1.0, maximum=60.0
        ),
        max_retries=_parse_int(os.getenv("AI_MAX_RETRIES"), 1, minimum=0, maximum=2),
        max_input_chars=_parse_int(
            os.getenv("AI_MAX_INPUT_CHARS"), 24_000, minimum=1_000, maximum=40_000
        ),
        max_output_tokens=_parse_int(
            os.getenv("AI_MAX_OUTPUT_TOKENS"), 1_024, minimum=64, maximum=2_048
        ),
        platform_daily_req_limit=_parse_int(
            os.getenv("AI_PLATFORM_DAILY_REQ_LIMIT"), 50, minimum=0, maximum=10_000
        ),
        platform_per_minute_limit=_parse_int(
            os.getenv("AI_PLATFORM_PER_MINUTE_LIMIT"), 10, minimum=0, maximum=600
        ),
    )


DEFAULT_SPRITES_API_BASE_URL = "https://api.sprites.dev"
DEFAULT_SPRITES_AGENT_PATH = "/home/sprite/codelens_agent/agent.py"


def _validate_https_base_url(raw: str | None, default: str) -> str:
    """Validate that a configured Sprites API base URL uses HTTPS cleanly."""
    candidate = (raw or "").strip().rstrip("/") or default
    parsed = urlparse(candidate)
    if parsed.scheme != "https" or not parsed.netloc:
        raise ValueError("SPRITES_API_BASE_URL must be a valid https:// URL.")
    if parsed.username is not None or parsed.password is not None:
        raise ValueError("SPRITES_API_BASE_URL must not contain embedded credentials.")
    if parsed.query or parsed.fragment:
        raise ValueError("SPRITES_API_BASE_URL must not contain query or fragment parts.")
    return candidate


_ALLOWED_REPO_SEGMENT_RE = re.compile(r"^[A-Za-z0-9_.\-]{1,100}$")


def _parse_allowed_repos(raw: str | None) -> tuple[str, ...]:
    """Parse strict comma-separated `owner/repo` entries (fail-closed on bad input)."""
    if raw is None or not raw.strip():
        return ()
    entries: set[str] = set()
    for item in raw.split(","):
        cleaned = item.strip()
        if not cleaned:
            continue
        parts = cleaned.split("/")
        if len(parts) != 2:
            raise ValueError(
                "SPRITES_ALLOWED_REPOS entries must use exact 'owner/repo' format."
            )
        owner, repo = parts[0].strip(), parts[1].strip()
        for seg in (owner, repo):
            if (
                seg in ("", ".", "..")
                or ".." in seg
                or not _ALLOWED_REPO_SEGMENT_RE.match(seg)
            ):
                raise ValueError(
                    "SPRITES_ALLOWED_REPOS contains an invalid owner or repository name."
                )
        entries.add(f"{owner.lower()}/{repo.lower()}")
    return tuple(sorted(entries))


@dataclass(frozen=True)
class SpritesRuntimeConfig:
    """Backend-only Fly.io Sprites 2 configuration read dynamically from env.

    Security notes:
    - `_token` uses `repr=False` so it is never printed in tracebacks or logs.
    - `enabled` defaults to False (no remote execution or provisioning).
    - `api_version` is fixed to `2026-12-01` (Sprites 2).
    """

    api_base_url: str
    api_version: str
    sprite_name: str | None
    _token: str | None = field(default=None, repr=False)
    enabled: bool = False
    agent_path: str = DEFAULT_SPRITES_AGENT_PATH
    request_timeout_sec: float = 15.0
    exec_timeout_ms: int = 10_000
    max_response_bytes: int = 524_288
    max_output_bytes: int = 32_768
    max_upload_bytes: int = 65_536
    allowed_repos: tuple[str, ...] = ()

    @property
    def token_configured(self) -> bool:
        return bool(self._token)

    def public_summary(self) -> dict[str, str | int | float | bool | list[str] | None]:
        """Return safe non-secret diagnostics (never includes `_token`)."""
        return {
            "provider": "fly_sprites_2",
            "api_base_url": self.api_base_url,
            "api_version": self.api_version,
            "sprite_name": self.sprite_name,
            "token_configured": self.token_configured,
            "enabled": self.enabled,
            "agent_path": self.agent_path,
            "request_timeout_sec": self.request_timeout_sec,
            "exec_timeout_ms": self.exec_timeout_ms,
            "max_response_bytes": self.max_response_bytes,
            "max_output_bytes": self.max_output_bytes,
            "max_upload_bytes": self.max_upload_bytes,
            "allowed_repos": list(self.allowed_repos),
        }


def get_sprites_runtime_config() -> SpritesRuntimeConfig:
    """Read current Sprites 2 settings dynamically (never exposes credentials)."""
    raw_base_url = os.getenv("SPRITES_API_BASE_URL")
    api_base_url = _validate_https_base_url(raw_base_url, DEFAULT_SPRITES_API_BASE_URL)
    sprite_name = os.getenv("SPRITES_NAME", "").strip() or None
    token = os.getenv("SPRITES_TOKEN", "").strip() or None
    agent_path = os.getenv("SPRITES_AGENT_PATH", "").strip() or DEFAULT_SPRITES_AGENT_PATH
    allowed_repos = _parse_allowed_repos(os.getenv("SPRITES_ALLOWED_REPOS"))

    return SpritesRuntimeConfig(
        api_base_url=api_base_url,
        api_version=SPRITES_API_VERSION,
        sprite_name=sprite_name,
        _token=token,
        enabled=_parse_bool(os.getenv("SPRITES_ENABLED"), False),
        agent_path=agent_path,
        request_timeout_sec=_parse_float(
            os.getenv("SPRITES_REQUEST_TIMEOUT_SEC"), 15.0, minimum=1.0, maximum=30.0
        ),
        exec_timeout_ms=_parse_int(
            os.getenv("SPRITES_EXEC_TIMEOUT_MS"), 10_000, minimum=100, maximum=30_000
        ),
        max_response_bytes=_parse_int(
            os.getenv("SPRITES_MAX_RESPONSE_BYTES"),
            524_288,
            minimum=4_096,
            maximum=2_097_152,
        ),
        max_output_bytes=_parse_int(
            os.getenv("SPRITES_MAX_OUTPUT_BYTES"),
            32_768,
            minimum=1_024,
            maximum=65_536,
        ),
        max_upload_bytes=_parse_int(
            os.getenv("SPRITES_MAX_UPLOAD_BYTES"),
            65_536,
            minimum=1_024,
            maximum=16_777_216,
        ),
        allowed_repos=allowed_repos,
    )
