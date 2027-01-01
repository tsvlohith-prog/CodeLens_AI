"""Unauthenticated, read-only public GitHub REST API client (Phase 11).

Security guarantees:
- NEVER reads, attaches, or requires any GitHub PAT or Fly.io token.
- HTTPS only; strictly allowlists `api.github.com` (port None, no userinfo).
- Rejects all HTTP 3xx redirects to prevent SSRF / host bypass.
- Strict owner/repo/ref/path validation (blocks traversal, queries, fragments).
- GET-only; zero write operations; zero repository code execution.
- Bounded file count, per-file byte limit, total source byte limit, tree cap,
  request timeout, and in-memory TTL cache to respect GitHub's public quota.
"""

import base64
from collections.abc import Callable
import json
import re
import threading
import time
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode, urlparse
from urllib.request import HTTPRedirectHandler, Request, build_opener

from app.services.analysis.multilang import (
    MAX_ANALYSIS_BYTES,
    analyze_source,
    detect_injection_flags,
    detect_language,
)
from app.services.execution.sprites_errors import SpritesError

GITHUB_API_ORIGIN = "https://api.github.com"
MAX_PUBLIC_FILES = 10
MAX_TOTAL_SOURCE_BYTES = 262_144
MAX_TREE_ENTRIES = 250
MAX_HTTP_RESPONSE_BYTES = 1_048_576
DEFAULT_TIMEOUT_SEC = 8.0
DEFAULT_CACHE_TTL_SEC = 300.0
MAX_CACHE_ENTRIES = 64

_SEG_RE = re.compile(r"^[A-Za-z0-9_.\-]{1,100}$")
_REF_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.\-/]{0,127}$")
_SKIP_DIRS = (
    "node_modules/",
    ".git/",
    "dist/",
    "build/",
    "target/",
    "vendor/",
    "__pycache__/",
    ".venv/",
    "venv/",
)

HttpGetFn = Callable[[str, float, int], tuple[int, dict[str, str], bytes]]


class _NoRedirectHandler(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):  # type: ignore[override]
        return None


def _validate_github_api_url(url: str) -> str:
    parsed = urlparse(url)
    if (
        parsed.scheme != "https"
        or parsed.hostname != "api.github.com"
        or parsed.netloc.lower() != "api.github.com"
        or parsed.port is not None
        or parsed.username is not None
        or parsed.password is not None
        or parsed.fragment
        or "\\" in url
        or any(ord(ch) < 0x20 or ord(ch) == 0x7F for ch in url)
    ):
        raise SpritesError(
            "Blocked non-allowlisted public GitHub API URL.",
            code="blocked_public_url",
            status_code=400,
        )
    if not parsed.path.startswith("/repos/"):
        raise SpritesError(
            "Public GitHub client permits /repos/ GET requests only.",
            code="blocked_public_path",
            status_code=400,
        )
    if any(seg in ("..", ".") for seg in parsed.path.split("/")):
        raise SpritesError(
            "Blocked path traversal in GitHub API request.",
            code="invalid_repo_path",
            status_code=400,
        )
    return url


def _default_http_get(
    url: str,
    timeout_sec: float,
    max_bytes: int,
) -> tuple[int, dict[str, str], bytes]:
    _validate_github_api_url(url)
    req = Request(
        url=url,
        headers={
            "Accept": "application/vnd.github+json",
            "User-Agent": "CodeLens-AI-Public-Analyzer/1.0",
            "X-GitHub-Api-Version": "2022-11-28",
        },
        method="GET",
    )
    opener = build_opener(_NoRedirectHandler)
    try:
        with opener.open(req, timeout=timeout_sec) as resp:
            status = int(getattr(resp, "status", resp.getcode()))
            hdrs = {k.lower(): v for k, v in resp.headers.items()}
            data = resp.read(max_bytes + 1)
            return status, hdrs, data
    except HTTPError as exc:
        hdrs = {k.lower(): v for k, v in (exc.headers.items() if exc.headers else [])}
        data = exc.read(min(max_bytes, 4_096)) if hasattr(exc, "read") else b""
        return int(exc.code), hdrs, data


def validate_public_owner_repo(owner: str, repo: str) -> tuple[str, str]:
    o = (owner or "").strip()
    r = (repo or "").strip()
    for val, label in ((o, "owner"), (r, "repository")):
        if not val or val in (".", "..") or ".." in val or not _SEG_RE.match(val):
            raise SpritesError(
                f"Invalid GitHub {label} identifier.",
                code=f"invalid_{label}",
                status_code=400,
            )
    return o, r


def validate_public_ref(ref: str | None) -> str | None:
    if ref is None:
        return None
    cleaned = ref.strip()
    if not cleaned:
        return None
    if (
        ".." in cleaned
        or "\\" in cleaned
        or "?" in cleaned
        or "#" in cleaned
        or "%" in cleaned
        or "//" in cleaned
        or cleaned.endswith("/")
        or not _REF_RE.match(cleaned)
    ):
        raise SpritesError("Invalid Git branch or ref.", code="invalid_ref", status_code=400)
    return cleaned


def _decode_content(payload: dict[str, Any], max_bytes: int) -> tuple[str | None, bool]:
    size = payload.get("size")
    if isinstance(size, int) and size > max_bytes:
        return None, True
    if payload.get("encoding") != "base64" or not isinstance(payload.get("content"), str):
        return None, False
    try:
        raw = base64.b64decode(payload["content"].encode("ascii"), validate=False)
    except (ValueError, UnicodeEncodeError):
        return None, False
    if len(raw) > max_bytes:
        return raw[:max_bytes].decode("utf-8", errors="replace"), True
    return raw.decode("utf-8", errors="replace"), False


def _is_skipped_path(rel_path: str) -> bool:
    norm = rel_path.replace("\\", "/").lstrip("/")
    return any(norm.startswith(p) or f"/{p}" in norm for p in _SKIP_DIRS)


def _priority_score(rel_path: str) -> tuple[int, int, str]:
    depth = rel_path.count("/")
    name = rel_path.rsplit("/", 1)[-1].lower()
    is_main = 0 if name.startswith(("main.", "index.", "app.", "program.")) else 1
    return (depth, is_main, rel_path.lower())


class PublicGitHubAnalyzer:
    """Bounded unauthenticated public GitHub repository static analyzer."""

    def __init__(
        self,
        *,
        http_get: HttpGetFn | None = None,
        timeout_sec: float = DEFAULT_TIMEOUT_SEC,
        cache_ttl_sec: float = DEFAULT_CACHE_TTL_SEC,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._http_get = http_get or _default_http_get
        self._timeout_sec = max(1.0, min(15.0, timeout_sec))
        self._cache_ttl_sec = max(0.0, cache_ttl_sec)
        self._clock = clock
        self._lock = threading.Lock()
        self._cache: dict[tuple[Any, ...], tuple[float, dict[str, Any]]] = {}

    def _get_json(self, url: str) -> dict[str, Any]:
        safe_url = _validate_github_api_url(url)
        try:
            status, headers, raw = self._http_get(safe_url, self._timeout_sec, MAX_HTTP_RESPONSE_BYTES)
        except TimeoutError as exc:
            raise SpritesError(
                "Timed out contacting public GitHub API.",
                code="github_timeout",
                status_code=504,
                retryable=True,
            ) from exc
        except URLError as exc:
            if "timed out" in str(exc.reason).lower():
                raise SpritesError(
                    "Timed out contacting public GitHub API.",
                    code="github_timeout",
                    status_code=504,
                    retryable=True,
                ) from exc
            raise SpritesError(
                "Unable to reach public GitHub API.",
                code="github_network_error",
                status_code=502,
                retryable=True,
            ) from exc

        if 300 <= status <= 399:
            raise SpritesError(
                f"Blocked HTTP {status} redirect from GitHub API.",
                code="github_redirect_blocked",
                status_code=502,
            )
        if status == 404:
            raise SpritesError(
                "Public repository or path not found (private repositories require authentication).",
                code="repository_not_found_or_private",
                status_code=404,
            )
        if status == 429 or (status == 403 and headers.get("x-ratelimit-remaining") == "0"):
            raise SpritesError(
                "Public GitHub API rate limit reached (60 unauthenticated requests/hour). Try again later.",
                code="github_rate_limited",
                status_code=429,
                retryable=True,
            )
        if status in (401, 403):
            raise SpritesError(
                f"GitHub denied unauthenticated access (HTTP {status}). Repository may be private or restricted.",
                code="github_access_denied",
                status_code=403,
            )
        if status >= 400:
            raise SpritesError(
                f"GitHub API request failed (HTTP {status}).",
                code="github_upstream_error",
                status_code=502,
            )
        if len(raw) > MAX_HTTP_RESPONSE_BYTES:
            raise SpritesError(
                "GitHub API response exceeded allowed byte limit.",
                code="github_response_too_large",
                status_code=502,
            )
        try:
            parsed = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError, ValueError) as exc:
            raise SpritesError(
                "GitHub API returned malformed JSON.",
                code="github_malformed_response",
                status_code=502,
            ) from exc
        if not isinstance(parsed, dict):
            raise SpritesError(
                "GitHub API returned an unexpected non-object response.",
                code="github_malformed_response",
                status_code=502,
            )
        return parsed

    def is_cached(
        self,
        owner: str,
        repo: str,
        *,
        ref: str | None = None,
        max_files: int = 5,
    ) -> bool:
        try:
            clean_owner, clean_repo = validate_public_owner_repo(owner, repo)
            clean_ref = validate_public_ref(ref)
        except SpritesError:
            return False
        bounded_max = max(1, min(MAX_PUBLIC_FILES, int(max_files)))
        cache_key = (clean_owner.lower(), clean_repo.lower(), clean_ref, bounded_max)
        if self._cache_ttl_sec <= 0:
            return False
        now = self._clock()
        with self._lock:
            hit = self._cache.get(cache_key)
            return hit is not None and (now - hit[0]) <= self._cache_ttl_sec

    def investigate(
        self,
        owner: str,
        repo: str,
        *,
        ref: str | None = None,
        max_files: int = 5,
    ) -> dict[str, Any]:
        clean_owner, clean_repo = validate_public_owner_repo(owner, repo)
        clean_ref = validate_public_ref(ref)
        bounded_max = max(1, min(MAX_PUBLIC_FILES, int(max_files)))

        cache_key = (clean_owner.lower(), clean_repo.lower(), clean_ref, bounded_max)
        now = self._clock()
        if self._cache_ttl_sec > 0:
            with self._lock:
                hit = self._cache.get(cache_key)
                if hit is not None and (now - hit[0]) <= self._cache_ttl_sec:
                    return {**hit[1], "cached": True}

        owner_seg = quote(clean_owner, safe="")
        repo_seg = quote(clean_repo, safe="")
        base = f"{GITHUB_API_ORIGIN}/repos/{owner_seg}/{repo_seg}"

        meta = self._get_json(base)
        if meta.get("private") is True:
            raise SpritesError(
                "This repository is private and cannot be accessed through the public GitHub API.",
                code="private_repository_denied",
                status_code=403,
            )
        default_branch = meta.get("default_branch")
        active_ref = clean_ref or (default_branch if isinstance(default_branch, str) and default_branch else "main")
        validate_public_ref(active_ref)
        desc = meta.get("description")
        clean_desc = desc.strip()[:240] if isinstance(desc, str) and desc.strip() else None

        warnings: list[str] = []
        readme_flags = detect_injection_flags(clean_desc or "")
        tree_json = self._get_json(f"{base}/git/trees/{quote(active_ref, safe='')}?recursive=1")
        raw_tree = tree_json.get("tree")
        tree_truncated = bool(tree_json.get("truncated"))
        truncated = tree_truncated

        tree_preview: list[str] = []
        candidates: list[tuple[str, str]] = []
        readme_path: str | None = None
        if isinstance(raw_tree, list):
            if len(raw_tree) > MAX_TREE_ENTRIES:
                tree_truncated = True
                truncated = True
                warnings.append(f"Tree preview capped at {MAX_TREE_ENTRIES} entries.")
            for entry in raw_tree:
                if not isinstance(entry, dict):
                    continue
                p = entry.get("path")
                t = entry.get("type")
                if not isinstance(p, str) or not p or ".." in p.split("/") or p.startswith("/"):
                    continue
                if len(tree_preview) < MAX_TREE_ENTRIES:
                    tree_preview.append(p[:160])
                if t != "blob" or _is_skipped_path(p):
                    continue
                if p.lower() in ("readme.md", "readme.txt", "readme") and readme_path is None:
                    readme_path = p
                    continue
                lang = detect_language(p)
                sz = entry.get("size")
                if lang is not None:
                    if isinstance(sz, int) and sz > MAX_ANALYSIS_BYTES:
                        truncated = True
                        warnings.append(f"Skipped oversized '{p}' ({sz} bytes > {MAX_ANALYSIS_BYTES}).")
                        continue
                    candidates.append((p, lang))

        candidates.sort(key=lambda item: _priority_score(item[0]))
        if len(candidates) > bounded_max:
            truncated = True
            warnings.append(
                f"Analyzed top {bounded_max} of {len(candidates)} detected source files."
            )

        if readme_path:
            try:
                r_url = f"{base}/contents/{quote(readme_path, safe='/')}?{urlencode({'ref': active_ref})}"
                r_json = self._get_json(r_url)
                r_text, _ = _decode_content(r_json, 32_768)
                if r_text:
                    readme_flags.extend(detect_injection_flags(r_text))
            except SpritesError as exc:
                if exc.code == "github_rate_limited":
                    raise
                warnings.append("README scan skipped due to fetch limit or error.")

        files_analyzed: list[dict[str, Any]] = []
        total_bytes = 0
        for rel_path, lang in candidates[:bounded_max]:
            f_url = f"{base}/contents/{quote(rel_path, safe='/')}?{urlencode({'ref': active_ref})}"
            try:
                f_json = self._get_json(f_url)
            except SpritesError as exc:
                if exc.code == "github_rate_limited":
                    raise
                warnings.append(f"Skipped '{rel_path}': {exc.message}")
                truncated = True
                continue
            content, was_clipped = _decode_content(f_json, MAX_ANALYSIS_BYTES)
            if content is None:
                warnings.append(f"Skipped '{rel_path}' (oversized > {MAX_ANALYSIS_BYTES} bytes or binary).")
                truncated = True
                continue
            b_len = len(content.encode("utf-8", errors="replace"))
            if total_bytes + b_len > MAX_TOTAL_SOURCE_BYTES:
                truncated = True
                warnings.append("Reached total source inspection byte limit.")
                break
            total_bytes += b_len
            if was_clipped:
                truncated = True
            files_analyzed.append(analyze_source(content, rel_path, language=lang))

        result = {
            "ok": True,
            "task": "investigate_repo",
            "static_analysis_only": True,
            "executed_repo_code": False,
            "connector_configured": False,
            "discovery_available": False,
            "partial_discovery": False,
            "discovery_truncated": False,
            "discovery_reason_code": "public_unauthenticated_api",
            "connectors": [],
            "available_providers": [],
            "access_mode": "public_api",
            "owner": clean_owner,
            "repo": clean_repo,
            "ref": active_ref,
            "default_branch": default_branch if isinstance(default_branch, str) else active_ref,
            "description": clean_desc,
            "tree_preview": tree_preview,
            "tree_truncated": tree_truncated,
            "files_analyzed": files_analyzed,
            "readme_injection_flags": sorted(set(readme_flags)),
            "truncated": truncated,
            "warnings": warnings,
            "error": None,
            "cached": False,
        }
        if self._cache_ttl_sec > 0:
            with self._lock:
                if len(self._cache) >= MAX_CACHE_ENTRIES:
                    oldest_key = min(self._cache, key=lambda k: self._cache[k][0])
                    self._cache.pop(oldest_key, None)
                self._cache[cache_key] = (self._clock(), result)
        return result
