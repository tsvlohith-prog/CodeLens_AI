"""Minimal configuration loaded from environment variables."""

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
