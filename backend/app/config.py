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
