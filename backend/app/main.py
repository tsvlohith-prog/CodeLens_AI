"""Minimal FastAPI entry point for CodeLens AI (Phase 1)."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.agent import router as agent_router
from app.api.ai import router as ai_router
from app.api.executions import router as executions_router
from app.config import APP_ENV, APP_NAME, APP_VERSION, FRONTEND_ORIGINS
from app.db import check_db_health, init_db


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    """Initialize SQLite storage when the server starts."""
    init_db()
    yield


app = FastAPI(
    title=APP_NAME,
    version=APP_VERSION,
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=FRONTEND_ORIGINS,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type"],
)

app.include_router(executions_router)
app.include_router(ai_router)
app.include_router(agent_router)


@app.get("/")
def root() -> dict[str, str]:
    """Simple message so opening the backend URL directly is clear."""
    return {
        "service": APP_NAME,
        "version": APP_VERSION,
        "health": "/health",
    }


@app.get("/health")
def health_check() -> JSONResponse:
    """Report backend and SQLite database readiness."""
    db_ok = check_db_health()
    payload = {
        "status": "ok" if db_ok else "degraded",
        "service": APP_NAME,
        "version": APP_VERSION,
        "environment": APP_ENV,
        "database": "ok" if db_ok else "error",
    }
    return JSONResponse(status_code=200 if db_ok else 503, content=payload)
