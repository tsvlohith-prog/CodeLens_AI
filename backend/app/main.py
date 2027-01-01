"""FastAPI entry point for CodeLens AI (supports optional hardened demo mode)."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
import os
from pathlib import Path
import stat

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse

from app.api.agent import router as agent_router
from app.api.ai import router as ai_router
from app.api.executions import router as executions_router
from app.config import (
    APP_ENV,
    APP_NAME,
    APP_VERSION,
    FRONTEND_ORIGINS,
    get_frontend_dist_dir,
    is_demo_mode,
)
from app.db import check_db_health, init_db


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    """Initialize SQLite storage when the server starts."""
    init_db()
    yield


_DEMO_MODE = is_demo_mode()

app = FastAPI(
    title=APP_NAME,
    version=APP_VERSION,
    lifespan=lifespan,
    docs_url=None if _DEMO_MODE else "/docs",
    redoc_url=None if _DEMO_MODE else "/redoc",
    openapi_url=None if _DEMO_MODE else "/openapi.json",
)

app.add_middleware(GZipMiddleware, minimum_size=1_024)
app.add_middleware(
    CORSMiddleware,
    allow_origins=FRONTEND_ORIGINS,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type"],
)


class _SecurityHeadersMiddleware:
    """Pure ASGI middleware attaching strict security and no-store headers."""

    def __init__(self, asgi_app) -> None:
        self._app = asgi_app

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] != "http":
            await self._app(scope, receive, send)
            return
        req_path = scope.get("path", "")

        async def _send_with_headers(message) -> None:
            if message["type"] == "http.response.start":
                raw_headers = list(message.get("headers", []))
                existing = {k.lower() for k, _ in raw_headers}
                defaults = [
                    (b"x-content-type-options", b"nosniff"),
                    (b"x-frame-options", b"DENY"),
                    (b"referrer-policy", b"no-referrer"),
                ]
                if req_path.startswith("/api/") or req_path == "/health":
                    defaults.append((b"cache-control", b"no-store"))
                for name, val in defaults:
                    if name not in existing:
                        raw_headers.append((name, val))
                message = {**message, "headers": raw_headers}
            await send(message)

        await self._app(scope, receive, _send_with_headers)


app.add_middleware(_SecurityHeadersMiddleware)


app.include_router(executions_router)
app.include_router(ai_router)
app.include_router(agent_router)


def _resolve_safe_dist_file(dist_dir: Path, raw_path: str) -> Path | None:
    """Resolve a path strictly inside `dist_dir` (reject traversal, dotfiles, symlinks)."""
    if (
        not raw_path
        or "\\" in raw_path
        or "\x00" in raw_path
        or raw_path.startswith("/")
    ):
        return None
    parts = raw_path.split("/")
    if any(seg in ("", ".", "..") or seg.startswith(".") for seg in parts):
        return None
    try:
        root_resolved = dist_dir.resolve(strict=True)
        candidate = root_resolved.joinpath(*parts)
        st = os.lstat(candidate)
        if stat.S_ISLNK(st.st_mode) or not stat.S_ISREG(st.st_mode):
            return None
        resolved = candidate.resolve(strict=True)
        if not resolved.is_relative_to(root_resolved):
            return None
        return resolved
    except OSError:
        return None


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


@app.get("/")
def root():
    """Serve built frontend index.html when configured, else JSON service info."""
    dist_dir = get_frontend_dist_dir()
    if dist_dir is not None:
        index_file = _resolve_safe_dist_file(dist_dir, "index.html")
        if index_file is not None:
            return FileResponse(index_file, headers={"Cache-Control": "no-store"})
    return {
        "service": APP_NAME,
        "version": APP_VERSION,
        "health": "/health",
    }


@app.get("/{full_path:path}", include_in_schema=False)
def serve_spa(full_path: str):
    """Serve static frontend assets safely when FRONTEND_DIST_DIR is configured."""
    dist_dir = get_frontend_dist_dir()
    if dist_dir is None:
        return JSONResponse(status_code=404, content={"detail": "Not found"})
    if full_path == "api" or full_path.startswith("api/") or full_path == "health":
        return JSONResponse(status_code=404, content={"detail": "Not found"})
    if is_demo_mode() and (
        full_path in ("docs", "redoc", "openapi.json")
        or full_path.startswith(("docs/", "redoc/"))
    ):
        return JSONResponse(status_code=404, content={"detail": "Not found"})

    asset = _resolve_safe_dist_file(dist_dir, full_path)
    if asset is not None:
        return FileResponse(asset)

    # Never return index.html for paths containing dots/extensions (blocks probing
    # /connector_config.json, /allowed_repos.json, /.env, /agent.py, etc.).
    last_seg = full_path.rsplit("/", 1)[-1]
    if (
        ".." in full_path
        or "\\" in full_path
        or "\x00" in full_path
        or "." in last_seg
        or any(seg.startswith(".") for seg in full_path.split("/") if seg)
    ):
        return JSONResponse(status_code=404, content={"detail": "Not found"})

    index_file = _resolve_safe_dist_file(dist_dir, "index.html")
    if index_file is None:
        return JSONResponse(status_code=404, content={"detail": "Not found"})
    return FileResponse(index_file, headers={"Cache-Control": "no-store"})
