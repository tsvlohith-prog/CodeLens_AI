"""Minimal configuration loaded from environment variables."""

from dataclasses import dataclass
import os
from pathlib import Path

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
