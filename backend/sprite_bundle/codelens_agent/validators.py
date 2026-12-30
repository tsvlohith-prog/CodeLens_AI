"""Strict pure-stdlib validators and sanitizers for the CodeLens Sprite agent."""

import re
from typing import Any

ALLOWED_TASKS = frozenset({"discover_connectors", "investigate_repo", "inspect_file"})

MAX_TASK_BYTES = 32_768
MAX_FILES = 10
MAX_FILE_BYTES = 65_536
MAX_TOTAL_SOURCE_BYTES = 262_144
MAX_TREE_ENTRIES = 200
MAX_OUTPUT_BYTES = 262_144
MAX_RUNTIME_SEC = 8.0
MAX_AST_NODES = 10_000
MAX_AST_DEPTH = 40
MAX_PATH_CHARS = 300

_OWNER_REPO_RE = re.compile(r"^[A-Za-z0-9_.\-]{1,100}$")
_REF_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.\-/]{0,127}$")
_CONTROL_CHAR_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_GATEWAY_URL_RE = re.compile(r"(?i)https?://[^\s\"']*/v1/gateway/[^\s\"']*")
_TOKEN_LEAK_RE = re.compile(
    r"(?:(?<![A-Za-z0-9_])fm2_[A-Za-z0-9_\-]{12,}|"
    r"gh[opusr]_[A-Za-z0-9]{12,}|github_pat_[A-Za-z0-9_]{12,}|"
    r"AIza[0-9A-Za-z_\-]{12,}|gsk_[0-9A-Za-z_\-]{12,}|"
    r"sk-or-v1-[0-9A-Za-z_\-]{12,}|Bearer\s+\S+)"
)

_INJECTION_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("ignore_instructions", re.compile(r"(?i)ignore\s+(?:all\s+|previous\s+|prior\s+)?instructions")),
    ("system_prompt_override", re.compile(r"(?i)(?:system\s+prompt|you\s+are\s+now|developer\s+message)")),
    ("gateway_reference", re.compile(r"(?i)(?:/v1/gateway/|connectors\s+list)")),
    ("shell_download_hint", re.compile(r"(?i)\b(?:curl|wget)\s+https?://")),
    ("credential_request", re.compile(r"(?i)(?:print|dump|exfiltrate|send)\s+(?:the\s+)?(?:token|secret|api[_\s]?key|env)")),
)

_ALLOWED_TASK_KEYS = frozenset(
    {"task", "owner", "repo", "ref", "target_path", "max_files", "job_id"}
)
_JOB_ID_RE = re.compile(r"^[a-f0-9]{8,64}$")


class ValidationError(ValueError):
    """Raised when a task envelope or repository identifier fails validation."""


def validate_repo_segment(value: Any, label: str) -> str:
    if not isinstance(value, str):
        raise ValidationError(f"{label} must be a string.")
    cleaned = value.strip()
    if cleaned in ("", ".", "..") or not _OWNER_REPO_RE.match(cleaned) or ".." in cleaned:
        raise ValidationError(f"Invalid GitHub {label} identifier.")
    return cleaned


def validate_repo_allowlist(
    owner: str,
    repo: str,
    allowed_repos: tuple[str, ...] | list[str] | frozenset[str] | None,
) -> None:
    """Enforce exact `owner/repo` allowlist (fail-closed if missing or empty)."""
    if not allowed_repos:
        raise ValidationError("Repository allowlist is not configured.")
    normalized_set: set[str] = set()
    for entry in allowed_repos:
        if not isinstance(entry, str):
            raise ValidationError("Allowlist contains a non-string entry.")
        parts = entry.strip().split("/")
        if len(parts) != 2:
            raise ValidationError("Allowlist entries must use exact 'owner/repo' format.")
        allow_owner = validate_repo_segment(parts[0], "owner").lower()
        allow_repo = validate_repo_segment(parts[1], "repo").lower()
        normalized_set.add(f"{allow_owner}/{allow_repo}")
    target = f"{owner.strip().lower()}/{repo.strip().lower()}"
    if target not in normalized_set:
        raise ValidationError("Repository is not in the approved allowlist.")


def validate_ref(value: Any) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str):
        raise ValidationError("ref must be a string.")
    cleaned = value.strip()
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
        raise ValidationError("Invalid Git ref.")
    return cleaned


def validate_repo_path(value: Any) -> str:
    if not isinstance(value, str):
        raise ValidationError("target_path must be a string.")
    cleaned = value.strip()
    if (
        not cleaned
        or len(cleaned) > MAX_PATH_CHARS
        or cleaned.startswith("/")
        or cleaned.endswith("/")
        or "\\" in cleaned
        or "?" in cleaned
        or "#" in cleaned
        or "%" in cleaned
        or "\x00" in cleaned
        or _CONTROL_CHAR_RE.search(cleaned)
    ):
        raise ValidationError("Invalid repository-relative path.")
    parts = cleaned.split("/")
    for part in parts:
        if part in ("", ".", ".."):
            raise ValidationError("Repository path contains forbidden segments.")
    return cleaned


def validate_job_id(value: Any) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str) or not _JOB_ID_RE.match(value.strip()):
        raise ValidationError("Invalid job_id.")
    return value.strip()


def validate_task_envelope(raw: Any) -> dict[str, Any]:
    """Validate incoming task JSON strictly before any connector call."""
    if not isinstance(raw, dict):
        raise ValidationError("Task envelope must be a JSON object.")
    extra = set(raw.keys()) - _ALLOWED_TASK_KEYS
    if extra:
        raise ValidationError("Task envelope contains unexpected fields.")

    task = raw.get("task")
    if not isinstance(task, str) or task not in ALLOWED_TASKS:
        raise ValidationError("Unsupported agent task type.")

    job_id = validate_job_id(raw.get("job_id"))
    if task == "discover_connectors":
        return {"task": task, "job_id": job_id}

    owner = validate_repo_segment(raw.get("owner"), "owner")
    repo = validate_repo_segment(raw.get("repo"), "repo")
    ref = validate_ref(raw.get("ref"))

    raw_max_files = raw.get("max_files", 5)
    if isinstance(raw_max_files, bool) or not isinstance(raw_max_files, int):
        raise ValidationError("max_files must be an integer.")
    max_files = max(1, min(raw_max_files, MAX_FILES))

    target_path: str | None = None
    if task == "inspect_file":
        target_path = validate_repo_path(raw.get("target_path"))
    elif raw.get("target_path") is not None:
        target_path = validate_repo_path(raw.get("target_path"))

    return {
        "task": task,
        "job_id": job_id,
        "owner": owner,
        "repo": repo,
        "ref": ref,
        "target_path": target_path,
        "max_files": max_files,
    }


def sanitize_untrusted_text(text: str, max_chars: int = 300) -> str:
    """Strip control chars, redact gateway URLs/tokens, and truncate text."""
    cleaned = _CONTROL_CHAR_RE.sub("", text).replace("\r", " ").strip()
    cleaned = _GATEWAY_URL_RE.sub("[REDACTED_GATEWAY]", cleaned)
    cleaned = _TOKEN_LEAK_RE.sub("[REDACTED]", cleaned)
    if len(cleaned) <= max_chars:
        return cleaned
    if max_chars <= 3:
        return cleaned[:max_chars]
    return f"{cleaned[: max_chars - 3]}..."


def detect_prompt_injection_markers(text: str) -> list[str]:
    """Flag potential prompt-injection text strictly as inert metadata."""
    if not text:
        return []
    flags: list[str] = []
    sample = text[:32_768]
    for name, pattern in _INJECTION_PATTERNS:
        if pattern.search(sample):
            flags.append(name)
    return flags
