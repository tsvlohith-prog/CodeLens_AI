"""Self-contained Sprite-hosted static-analysis agent entrypoint.

Usage inside the Sprite:
  python3 -I -B /home/sprite/codelens_agent/agent.py /tmp/codelens_jobs/<job_id>/task.json

Guarantees:
- Uses only Python standard library.
- Performs read-only GitHub GET requests strictly via the dynamically discovered
  connector gateway (`sprite-env connectors list`).
- Never executes, imports, or installs repository code/scripts/dependencies.
- Never emits connector gateway URLs or credentials to stdout.
- Safely deletes only its validated `task.json` file (no `rm -rf` / shell).
"""

import base64
from collections.abc import Callable
import json
import os
from pathlib import Path
import re
import stat
import sys
import time
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode
from urllib.request import HTTPRedirectHandler, Request, build_opener

# Ensure sibling modules resolve cleanly under `python3 -I -B`
_BUNDLE_PARENT = str(Path(__file__).resolve().parent.parent)
if _BUNDLE_PARENT not in sys.path:
    sys.path.insert(0, _BUNDLE_PARENT)

from codelens_agent.connector_discovery import (  # noqa: E402
    CommandRunner,
    DiscoveryResult,
    TrustedConnectorPin,
    build_trusted_connector_pin,
    discover_connectors,
)
from codelens_agent.static_analyzer import analyze_python_source  # noqa: E402
from codelens_agent.validators import (  # noqa: E402
    MAX_FILE_BYTES,
    MAX_OUTPUT_BYTES,
    MAX_RUNTIME_SEC,
    MAX_TASK_BYTES,
    MAX_TOTAL_SOURCE_BYTES,
    MAX_TREE_ENTRIES,
    ValidationError,
    detect_prompt_injection_markers,
    sanitize_untrusted_text,
    validate_repo_allowlist,
    validate_repo_segment,
    validate_task_envelope,
)

GatewayTransport = Callable[[str, float, int], tuple[int, bytes]]

_JOB_DIR_PREFIX = Path("/tmp/codelens_jobs")
_ALLOWED_REPOS_PATH = Path(__file__).parent / "allowed_repos.json"
_CONNECTOR_CONFIG_PATH = Path(__file__).parent / "connector_config.json"
_MAX_ALLOWLIST_BYTES = 8_192
_MAX_CONNECTOR_CONFIG_BYTES = 4_096
_HEX_JOB_RE = re.compile(r"^[a-f0-9]{8,64}$")
_MAX_GATEWAY_JSON_BYTES = 524_288
_SCHEMELESS_GATEWAY_RE = re.compile(
    r"(?i)(?:https?://)?[A-Za-z0-9._:\-\[\]]*/v1/gateway/[^\s\"'<>]*"
)
_EXTRA_SENSITIVE_PARTS = (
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
    "gateway",
    "secret",
    "token",
    "manageurl",
    "setupurl",
)


def _is_sensitive_key(key: str) -> bool:
    normalized = key.lower().replace("-", "").replace("_", "")
    return any(part in normalized for part in _EXTRA_SENSITIVE_PARTS)


class _NoRedirectHandler(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):  # type: ignore[override]
        return None


def _default_gateway_get(url: str, timeout_sec: float, max_bytes: int) -> tuple[int, bytes]:
    req = Request(
        url=url,
        headers={
            "Accept": "application/vnd.github+json",
            "User-Agent": "CodeLens-AI-Sprite-Agent/0.7",
        },
        method="GET",
    )
    opener = build_opener(_NoRedirectHandler)
    try:
        with opener.open(req, timeout=timeout_sec) as resp:
            status = int(getattr(resp, "status", resp.getcode()))
            data = resp.read(max_bytes + 1)
            return status, data
    except HTTPError as exc:
        data = exc.read(min(max_bytes, 4_096)) if hasattr(exc, "read") else b""
        return int(exc.code), data


def _gateway_get_json(
    url: str,
    *,
    transport: GatewayTransport,
    deadline: float,
    max_bytes: int = _MAX_GATEWAY_JSON_BYTES,
    allowed_prefix: str | None = None,
) -> dict[str, Any]:
    if allowed_prefix is not None and not (
        url == allowed_prefix
        or url.startswith(f"{allowed_prefix}/")
        or url.startswith(f"{allowed_prefix}?")
    ):
        raise RuntimeError("Blocked gateway request outside approved repository scope.")
    remaining = deadline - time.monotonic()
    if remaining <= 0.1:
        raise TimeoutError("Agent runtime deadline exceeded.")
    timeout_sec = max(0.5, min(5.0, remaining))
    status, raw = transport(url, timeout_sec, max_bytes)
    if 300 <= status <= 399:
        raise RuntimeError(f"Blocked HTTP {status} redirect from connector gateway.")
    if status == 404:
        raise FileNotFoundError("Repository or requested path was not found.")
    if status == 403 or status == 401:
        raise PermissionError(f"GitHub connector denied request (HTTP {status}).")
    if status == 429:
        raise RuntimeError("GitHub rate limit reached via connector (HTTP 429).")
    if status >= 400:
        raise RuntimeError(f"GitHub API request failed (HTTP {status}).")
    if len(raw) > max_bytes:
        raise ValueError("GitHub response exceeded agent byte limit.")
    parsed = json.loads(raw.decode("utf-8"))
    if not isinstance(parsed, dict):
        raise ValueError("Unexpected non-object GitHub API response.")
    return parsed


def _decode_github_file(payload: dict[str, Any], *, max_bytes: int) -> tuple[str | None, bool]:
    size = payload.get("size")
    if isinstance(size, int) and size > max_bytes:
        return None, True
    encoding = payload.get("encoding")
    raw_content = payload.get("content")
    if encoding != "base64" or not isinstance(raw_content, str):
        return None, False
    decoded = base64.b64decode(raw_content.encode("ascii"), validate=False)
    if len(decoded) > max_bytes:
        return decoded[:max_bytes].decode("utf-8", errors="replace"), True
    return decoded.decode("utf-8", errors="replace"), False


def _scrub_output_strings(obj: Any) -> Any:
    if isinstance(obj, str):
        cleaned = _SCHEMELESS_GATEWAY_RE.sub("[REDACTED_GATEWAY]", obj)
        return sanitize_untrusted_text(cleaned, max_chars=500)
    if isinstance(obj, list):
        return [_scrub_output_strings(item) for item in obj]
    if isinstance(obj, dict):
        return {
            k: _scrub_output_strings(v)
            for k, v in obj.items()
            if isinstance(k, str) and not _is_sensitive_key(k)
        }
    return obj


def _base_response(task: str, *, ok: bool, discovery: DiscoveryResult) -> dict[str, Any]:
    summary = discovery.public_summary()
    return {
        "ok": ok,
        "task": task,
        "static_analysis_only": True,
        "executed_repo_code": False,
        "connector_configured": summary["connector_configured"],
        "discovery_available": summary["discovery_available"],
        "partial_discovery": summary["partial_discovery"],
        "discovery_truncated": summary["discovery_truncated"],
        "discovery_reason_code": summary["reason_code"],
        "connectors": summary["connectors"],
        "available_providers": summary["available_providers"],
        "owner": None,
        "repo": None,
        "ref": None,
        "default_branch": None,
        "description": None,
        "tree_preview": [],
        "tree_truncated": False,
        "files_analyzed": [],
        "readme_injection_flags": [],
        "truncated": False,
        "warnings": [],
        "error": None,
    }


def run_task_dict(
    raw_task: Any,
    *,
    connector_runner: CommandRunner | None = None,
    gateway_transport: GatewayTransport | None = None,
    max_runtime_sec: float = MAX_RUNTIME_SEC,
    allowed_repos: tuple[str, ...] | list[str] | frozenset[str] | None = None,
    trusted_connector: TrustedConnectorPin | None = None,
) -> dict[str, Any]:
    """Validate and execute a single bounded static-analysis agent task."""
    deadline = time.monotonic() + min(max(1.0, max_runtime_sec), MAX_RUNTIME_SEC)
    transport = gateway_transport or _default_gateway_get

    try:
        task_cfg = validate_task_envelope(raw_task)
    except ValidationError as exc:
        return {
            "ok": False,
            "task": "unknown",
            "static_analysis_only": True,
            "executed_repo_code": False,
            "connector_configured": False,
            "discovery_available": False,
            "partial_discovery": False,
            "discovery_truncated": False,
            "discovery_reason_code": None,
            "connectors": [],
            "available_providers": [],
            "owner": None,
            "repo": None,
            "ref": None,
            "default_branch": None,
            "description": None,
            "tree_preview": [],
            "tree_truncated": False,
            "files_analyzed": [],
            "readme_injection_flags": [],
            "truncated": False,
            "warnings": [],
            "error": sanitize_untrusted_text(str(exc), 200),
        }

    task = task_cfg["task"]
    if task != "discover_connectors":
        try:
            validate_repo_allowlist(task_cfg["owner"], task_cfg["repo"], allowed_repos)
        except ValidationError as exc:
            return {
                "ok": False,
                "task": task,
                "static_analysis_only": True,
                "executed_repo_code": False,
                "connector_configured": False,
                "discovery_available": False,
                "partial_discovery": False,
                "discovery_truncated": False,
                "discovery_reason_code": None,
                "connectors": [],
                "available_providers": [],
                "owner": task_cfg["owner"],
                "repo": task_cfg["repo"],
                "ref": task_cfg["ref"],
                "default_branch": None,
                "description": None,
                "tree_preview": [],
                "tree_truncated": False,
                "files_analyzed": [],
                "readme_injection_flags": [],
                "truncated": False,
                "warnings": [],
                "error": sanitize_untrusted_text(str(exc), 200),
            }

    discovery = discover_connectors(
        runner=connector_runner,
        trusted_connector=trusted_connector,
    )
    if task == "discover_connectors":
        out = _base_response(task, ok=discovery.discovery_available, discovery=discovery)
        if discovery.truncated:
            out["truncated"] = True
        if discovery.diagnostic:
            out["warnings"].append(discovery.diagnostic)
            if not discovery.discovery_available:
                out["error"] = discovery.diagnostic
        return _enforce_output_budget(_scrub_output_strings(out))

    out = _base_response(task, ok=False, discovery=discovery)
    out["owner"] = task_cfg["owner"]
    out["repo"] = task_cfg["repo"]
    out["ref"] = task_cfg["ref"]

    if discovery.github_handle is None:
        out["error"] = discovery.diagnostic or "No authorized GitHub connector available."
        return _enforce_output_budget(out)

    gw_base = discovery.github_handle.gateway_base_url
    owner_seg = quote(task_cfg["owner"], safe="")
    repo_seg = quote(task_cfg["repo"], safe="")
    allowed_repo_prefix = f"{gw_base}/repos/{owner_seg}/{repo_seg}"

    try:
        repo_meta = _gateway_get_json(
            allowed_repo_prefix,
            transport=transport,
            deadline=deadline,
            allowed_prefix=allowed_repo_prefix,
        )
        default_branch = repo_meta.get("default_branch")
        if isinstance(default_branch, str) and default_branch.strip():
            out["default_branch"] = sanitize_untrusted_text(default_branch, 100)
        desc = repo_meta.get("description")
        if isinstance(desc, str) and desc.strip():
            out["description"] = sanitize_untrusted_text(desc, 240)
            out["readme_injection_flags"].extend(detect_prompt_injection_markers(desc))

        active_ref = task_cfg["ref"] or (default_branch if isinstance(default_branch, str) else "main")
        out["ref"] = sanitize_untrusted_text(active_ref, 128)
        ref_seg = quote(active_ref, safe="")

        if task == "inspect_file":
            rel_path = task_cfg["target_path"]
            path_seg = quote(rel_path, safe="/")
            query = urlencode({"ref": active_ref})
            file_json = _gateway_get_json(
                f"{allowed_repo_prefix}/contents/{path_seg}?{query}",
                transport=transport,
                deadline=deadline,
                allowed_prefix=allowed_repo_prefix,
            )
            content, was_clipped = _decode_github_file(file_json, max_bytes=MAX_FILE_BYTES)
            if was_clipped:
                out["truncated"] = True
                out["warnings"].append(f"File '{rel_path}' exceeded {MAX_FILE_BYTES} bytes.")
            if content is None:
                out["warnings"].append(f"File '{rel_path}' could not be decoded as UTF-8 text.")
            elif rel_path.endswith(".py"):
                out["files_analyzed"].append(analyze_python_source(content, rel_path))
            else:
                out["readme_injection_flags"].extend(detect_prompt_injection_markers(content))
                out["warnings"].append(
                    f"Inspected non-Python file '{rel_path}' as inert text only."
                )
            out["readme_injection_flags"] = sorted(set(out["readme_injection_flags"]))
            out["ok"] = True
            return _enforce_output_budget(_scrub_output_strings(out))

        # investigate_repo
        tree_json = _gateway_get_json(
            f"{allowed_repo_prefix}/git/trees/{ref_seg}?recursive=1",
            transport=transport,
            deadline=deadline,
            allowed_prefix=allowed_repo_prefix,
        )
        raw_tree = tree_json.get("tree")
        if tree_json.get("truncated"):
            out["tree_truncated"] = True
            out["truncated"] = True

        py_candidates: list[str] = []
        readme_path: str | None = None
        if isinstance(raw_tree, list):
            if len(raw_tree) > MAX_TREE_ENTRIES:
                out["tree_truncated"] = True
                out["truncated"] = True
            for entry in raw_tree[:MAX_TREE_ENTRIES]:
                if not isinstance(entry, dict):
                    continue
                p = entry.get("path")
                t = entry.get("type")
                sz = entry.get("size")
                if not isinstance(p, str) or not p:
                    continue
                out["tree_preview"].append(sanitize_untrusted_text(p, 160))
                if t == "blob":
                    if p.lower() in ("readme.md", "readme.txt", "readme"):
                        readme_path = p
                    elif p.endswith(".py") and (not isinstance(sz, int) or sz <= MAX_FILE_BYTES):
                        py_candidates.append(p)

        if readme_path and (deadline - time.monotonic()) > 1.0:
            try:
                r_seg = quote(readme_path, safe="/")
                r_json = _gateway_get_json(
                    f"{allowed_repo_prefix}/contents/{r_seg}?{urlencode({'ref': active_ref})}",
                    transport=transport,
                    deadline=deadline,
                    max_bytes=131_072,
                    allowed_prefix=allowed_repo_prefix,
                )
                r_text, _ = _decode_github_file(r_json, max_bytes=32_768)
                if r_text:
                    out["readme_injection_flags"].extend(
                        detect_prompt_injection_markers(r_text)
                    )
            except Exception:
                out["warnings"].append("README scan skipped due to fetch error or limit.")

        total_bytes = 0
        for rel_path in py_candidates[: task_cfg["max_files"]]:
            if (deadline - time.monotonic()) <= 0.5:
                out["truncated"] = True
                out["warnings"].append("Stopped file analysis at runtime deadline.")
                break
            p_seg = quote(rel_path, safe="/")
            file_json = _gateway_get_json(
                f"{allowed_repo_prefix}/contents/{p_seg}?{urlencode({'ref': active_ref})}",
                transport=transport,
                deadline=deadline,
                allowed_prefix=allowed_repo_prefix,
            )
            content, was_clipped = _decode_github_file(file_json, max_bytes=MAX_FILE_BYTES)
            if content is None:
                out["warnings"].append(f"Skipped '{rel_path}' (oversized or non-text).")
                out["truncated"] = True
                continue
            byte_len = len(content.encode("utf-8", errors="replace"))
            if total_bytes + byte_len > MAX_TOTAL_SOURCE_BYTES:
                out["truncated"] = True
                out["warnings"].append("Reached total source inspection byte limit.")
                break
            total_bytes += byte_len
            if was_clipped:
                out["truncated"] = True
            out["files_analyzed"].append(analyze_python_source(content, rel_path))

        out["readme_injection_flags"] = sorted(set(out["readme_injection_flags"]))
        out["ok"] = True
    except (TimeoutError, URLError):
        out["error"] = "Timed out or lost connection while querying GitHub connector."
    except (FileNotFoundError, PermissionError, ValueError, RuntimeError) as exc:
        out["error"] = sanitize_untrusted_text(str(exc), 220)
    except (json.JSONDecodeError, UnicodeDecodeError):
        out["error"] = "GitHub connector returned malformed data."

    return _enforce_output_budget(_scrub_output_strings(out))


def _serialized_size(payload: dict[str, Any]) -> int:
    return len(json.dumps(payload, ensure_ascii=False).encode("utf-8"))


def _enforce_output_budget(payload: dict[str, Any]) -> dict[str, Any]:
    if _serialized_size(payload) <= MAX_OUTPUT_BYTES:
        return payload

    payload["truncated"] = True
    warnings = payload.get("warnings")
    if not isinstance(warnings, list):
        warnings = []
        payload["warnings"] = warnings
    warnings = [str(w)[:200] for w in warnings[:20]]
    note = "Output truncated to agent byte limit."
    if note not in warnings:
        warnings.append(note)
    payload["warnings"] = warnings

    # Deterministic priority reduction across every variable-sized field
    for list_field in (
        "files_analyzed",
        "tree_preview",
        "readme_injection_flags",
        "available_providers",
        "connectors",
        "warnings",
    ):
        items = payload.get(list_field)
        while isinstance(items, list) and items and _serialized_size(payload) > MAX_OUTPUT_BYTES:
            items.pop()

    for str_field in ("description", "error", "default_branch", "ref", "owner", "repo"):
        val = payload.get(str_field)
        if isinstance(val, str) and _serialized_size(payload) > MAX_OUTPUT_BYTES:
            payload[str_field] = val[:64]

    if _serialized_size(payload) <= MAX_OUTPUT_BYTES:
        return payload

    # Guaranteed valid minimal envelope strictly within MAX_OUTPUT_BYTES
    return {
        "ok": bool(payload.get("ok", False)),
        "task": str(payload.get("task", "unknown"))[:32],
        "static_analysis_only": True,
        "executed_repo_code": False,
        "connector_configured": bool(payload.get("connector_configured", False)),
        "discovery_available": bool(payload.get("discovery_available", False)),
        "partial_discovery": bool(payload.get("partial_discovery", False)),
        "discovery_truncated": bool(payload.get("discovery_truncated", False)),
        "discovery_reason_code": (
            payload["discovery_reason_code"][:48]
            if isinstance(payload.get("discovery_reason_code"), str)
            else None
        ),
        "connectors": [],
        "available_providers": [],
        "owner": None,
        "repo": None,
        "ref": None,
        "default_branch": None,
        "description": None,
        "tree_preview": [],
        "tree_truncated": True,
        "files_analyzed": [],
        "readme_injection_flags": [],
        "truncated": True,
        "warnings": ["Output exceeded byte budget and was compacted."],
        "error": None,
    }


def _is_valid_job_task_path(task_path: Path) -> bool:
    """Validate task path lexically and via `lstat()` without calling `resolve()`."""
    if not task_path.is_absolute():
        return False
    if ".." in task_path.parts or task_path.name != "task.json":
        return False
    parent = task_path.parent
    if not _HEX_JOB_RE.match(parent.name):
        return False
    if os.path.normpath(str(parent.parent)) != os.path.normpath(str(_JOB_DIR_PREFIX)):
        return False
    try:
        prefix_st = os.lstat(parent.parent)
        parent_st = os.lstat(parent)
        file_st = os.lstat(task_path)
    except OSError:
        return False
    if stat.S_ISLNK(prefix_st.st_mode) or not stat.S_ISDIR(prefix_st.st_mode):
        return False
    if stat.S_ISLNK(parent_st.st_mode) or not stat.S_ISDIR(parent_st.st_mode):
        return False
    if stat.S_ISLNK(file_st.st_mode) or not stat.S_ISREG(file_st.st_mode):
        return False
    return True


def _safe_read_task_file(task_path: Path) -> bytes:
    """Open `task.json` symlink-safely (`O_NOFOLLOW` + `lstat`/`fstat` match)."""
    if not _is_valid_job_task_path(task_path):
        raise ValidationError("Invalid or symlinked task file path.")
    lst = os.lstat(task_path)
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0)
    try:
        fd = os.open(task_path, flags)
    except OSError as exc:
        raise ValidationError("Unable to open task file safely.") from exc
    try:
        fst = os.fstat(fd)
        if not stat.S_ISREG(fst.st_mode):
            raise ValidationError("Task path is not a regular file.")
        if (lst.st_dev, lst.st_ino) != (fst.st_dev, fst.st_ino):
            raise ValidationError("Task file changed during validation.")
        chunks: list[bytes] = []
        total = 0
        while total <= MAX_TASK_BYTES:
            chunk = os.read(fd, min(8_192, MAX_TASK_BYTES + 1 - total))
            if not chunk:
                break
            chunks.append(chunk)
            total += len(chunk)
        data = b"".join(chunks)
        if len(data) > MAX_TASK_BYTES:
            raise ValidationError("Task envelope exceeded maximum allowed byte size.")
        return data
    finally:
        os.close(fd)


def _safe_cleanup_task_file(task_path: Path) -> None:
    """Unlink only a verified non-symlink `task.json` and empty job dir."""
    if not _is_valid_job_task_path(task_path):
        return
    try:
        os.unlink(task_path)
        os.rmdir(task_path.parent)
    except OSError:
        return


def _load_trusted_allowed_repos(
    allowlist_path: Path | None = None,
) -> tuple[str, ...]:
    """Load optional agent-side `allowed_repos.json` safely (missing -> empty tuple)."""
    target = _ALLOWED_REPOS_PATH if allowlist_path is None else allowlist_path
    if not target.is_absolute() or ".." in target.parts:
        raise ValidationError("Invalid allowlist configuration path.")
    try:
        parent_st = os.lstat(target.parent)
    except OSError as exc:
        raise ValidationError("Allowlist directory is inaccessible.") from exc
    if stat.S_ISLNK(parent_st.st_mode) or not stat.S_ISDIR(parent_st.st_mode):
        raise ValidationError("Allowlist directory is symlinked or invalid.")

    try:
        lst = os.lstat(target)
    except FileNotFoundError:
        return ()
    except OSError as exc:
        raise ValidationError("Unable to inspect allowlist configuration.") from exc
    if stat.S_ISLNK(lst.st_mode) or not stat.S_ISREG(lst.st_mode):
        raise ValidationError("Allowlist configuration must be a regular non-symlink file.")

    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0)
    try:
        fd = os.open(target, flags)
    except OSError as exc:
        raise ValidationError("Unable to open allowlist configuration safely.") from exc
    try:
        fst = os.fstat(fd)
        if not stat.S_ISREG(fst.st_mode):
            raise ValidationError("Allowlist configuration is not a regular file.")
        if (lst.st_dev, lst.st_ino) != (fst.st_dev, fst.st_ino):
            raise ValidationError("Allowlist configuration changed during validation.")
        chunks: list[bytes] = []
        total = 0
        while total <= _MAX_ALLOWLIST_BYTES:
            chunk = os.read(fd, min(4_096, _MAX_ALLOWLIST_BYTES + 1 - total))
            if not chunk:
                break
            chunks.append(chunk)
            total += len(chunk)
        raw = b"".join(chunks)
        if len(raw) > _MAX_ALLOWLIST_BYTES:
            raise ValidationError("Allowlist configuration exceeded allowed byte size.")
    finally:
        os.close(fd)

    try:
        parsed = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError, ValueError) as exc:
        raise ValidationError("Allowlist configuration is malformed JSON.") from exc

    if not isinstance(parsed, dict) or set(parsed.keys()) != {"allowed_repos"}:
        raise ValidationError("Allowlist configuration has an invalid schema.")
    raw_entries = parsed["allowed_repos"]
    if not isinstance(raw_entries, list):
        raise ValidationError("Allowlist 'allowed_repos' must be a list.")

    normalized: set[str] = set()
    for entry in raw_entries:
        if not isinstance(entry, str):
            raise ValidationError("Allowlist contains a non-string entry.")
        parts = entry.strip().split("/")
        if len(parts) != 2:
            raise ValidationError("Allowlist entries must use exact 'owner/repo' format.")
        owner = validate_repo_segment(parts[0], "owner").lower()
        repo = validate_repo_segment(parts[1], "repo").lower()
        normalized.add(f"{owner}/{repo}")
    return tuple(sorted(normalized))


def _load_trusted_connector_pin(
    config_path: Path | None = None,
) -> TrustedConnectorPin | None:
    """Load optional agent-side `connector_config.json` safely (missing -> None)."""
    target = _CONNECTOR_CONFIG_PATH if config_path is None else config_path
    if not target.is_absolute() or ".." in target.parts:
        raise ValidationError("Invalid connector configuration path.")
    try:
        parent_st = os.lstat(target.parent)
    except OSError as exc:
        raise ValidationError("Connector configuration directory is inaccessible.") from exc
    if stat.S_ISLNK(parent_st.st_mode) or not stat.S_ISDIR(parent_st.st_mode):
        raise ValidationError("Connector configuration directory is symlinked or invalid.")

    try:
        lst = os.lstat(target)
    except FileNotFoundError:
        return None
    except OSError as exc:
        raise ValidationError("Unable to inspect connector configuration.") from exc
    if stat.S_ISLNK(lst.st_mode) or not stat.S_ISREG(lst.st_mode):
        raise ValidationError("Connector configuration must be a regular non-symlink file.")

    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0)
    try:
        fd = os.open(target, flags)
    except OSError as exc:
        raise ValidationError("Unable to open connector configuration safely.") from exc
    try:
        fst = os.fstat(fd)
        if not stat.S_ISREG(fst.st_mode):
            raise ValidationError("Connector configuration is not a regular file.")
        if (lst.st_dev, lst.st_ino) != (fst.st_dev, fst.st_ino):
            raise ValidationError("Connector configuration changed during validation.")
        chunks: list[bytes] = []
        total = 0
        while total <= _MAX_CONNECTOR_CONFIG_BYTES:
            chunk = os.read(fd, min(4_096, _MAX_CONNECTOR_CONFIG_BYTES + 1 - total))
            if not chunk:
                break
            chunks.append(chunk)
            total += len(chunk)
        raw = b"".join(chunks)
        if len(raw) > _MAX_CONNECTOR_CONFIG_BYTES:
            raise ValidationError("Connector configuration exceeded allowed byte size.")
    finally:
        os.close(fd)

    try:
        parsed = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError, ValueError) as exc:
        raise ValidationError("Connector configuration is malformed JSON.") from exc

    try:
        return build_trusted_connector_pin(parsed)
    except ValueError as exc:
        raise ValidationError(str(exc)) from exc


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    if len(args) != 1:
        sys.stdout.write(json.dumps({"ok": False, "error": "Expected exactly one task JSON path."}))
        return 2

    task_path = Path(args[0])
    try:
        raw_bytes = _safe_read_task_file(task_path)
        raw_task = json.loads(raw_bytes.decode("utf-8"))
        trusted_allowlist = _load_trusted_allowed_repos()
        trusted_connector = _load_trusted_connector_pin()
        result = run_task_dict(
            raw_task,
            allowed_repos=trusted_allowlist,
            trusted_connector=trusted_connector,
        )
    except (OSError, UnicodeDecodeError, json.JSONDecodeError, ValidationError) as exc:
        result = {
            "ok": False,
            "task": "unknown",
            "static_analysis_only": True,
            "executed_repo_code": False,
            "connector_configured": False,
            "discovery_available": False,
            "partial_discovery": False,
            "discovery_truncated": False,
            "discovery_reason_code": None,
            "connectors": [],
            "available_providers": [],
            "error": sanitize_untrusted_text(str(exc), 200),
            "warnings": [],
        }
    finally:
        _safe_cleanup_task_file(task_path)

    sys.stdout.write(json.dumps(result, ensure_ascii=False))
    return 0 if result.get("ok") else 1


if __name__ == "__main__":
    raise SystemExit(main())
