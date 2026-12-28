"""Safe, bounded value serializer for Python trace snapshots."""

import math
import os
import re
from types import CodeType, FrameType, FunctionType, ModuleType, TracebackType
from typing import Any

from app.schemas.trace import SafeValue

MAX_COLLECTION_ITEMS = 20
MAX_DEPTH = 4
REDACTED_TEXT = "[REDACTED]"

_SENSITIVE_NAME_PATTERN = re.compile(
    r"(password|passwd|pwd|secret|token|api[_-]?key|authorization|"
    r"cookie|credential|private[_-]?key|access[_-]?key|client[_-]?secret)",
    re.IGNORECASE,
)

_BLOCKED_TYPES = (CodeType, FrameType, FunctionType, ModuleType, TracebackType, type)


def is_sensitive_name(name: str) -> bool:
    """Return True when a variable or dict key name looks secret-bearing."""
    return bool(_SENSITIVE_NAME_PATTERN.search(name))


def _truncate_text(text: str, max_chars: int) -> tuple[str, bool]:
    if len(text) <= max_chars:
        return text, False
    if max_chars <= 3:
        return text[:max_chars], True
    return f"{text[: max_chars - 3]}...", True


def _format_value(
    value: Any,
    max_chars: int,
    depth: int,
    seen: set[int],
) -> tuple[str, bool, bool]:
    """Return (formatted_repr, truncated, redacted)."""
    if value is None:
        return "None", False, False
    if isinstance(value, bool):
        return repr(value), False, False
    if isinstance(value, int):
        return _truncate_text(str(value), max_chars) + (False,)
    if isinstance(value, float):
        if math.isnan(value):
            return "NaN", False, False
        if math.isinf(value):
            return ("Infinity" if value > 0 else "-Infinity"), False, False
        return _truncate_text(repr(value), max_chars) + (False,)
    if isinstance(value, str):
        text, was_truncated = _truncate_text(repr(value), max_chars)
        return text, was_truncated, False
    if isinstance(value, bytes):
        text, was_truncated = _truncate_text(repr(value), max_chars)
        return text, was_truncated, False

    # Never serialize os.environ or runtime introspection / callable objects
    if value is os.environ:
        return REDACTED_TEXT, False, True
    if isinstance(value, _BLOCKED_TYPES):
        return f"<{type(value).__name__} omitted>", False, False

    obj_id = id(value)
    if obj_id in seen:
        return f"<circular {type(value).__name__}>", True, False
    if depth >= MAX_DEPTH:
        return f"<{type(value).__name__} ...>", True, False

    if isinstance(value, (list, tuple, set, frozenset)):
        seen.add(obj_id)
        try:
            items = list(value)
            truncated = len(items) > MAX_COLLECTION_ITEMS
            rendered: list[str] = []
            redacted_any = False
            for item in items[:MAX_COLLECTION_ITEMS]:
                part, part_trunc, part_redacted = _format_value(
                    item, max_chars, depth + 1, seen
                )
                rendered.append(part)
                truncated = truncated or part_trunc
                redacted_any = redacted_any or part_redacted
            if truncated:
                rendered.append("...")
            inner = ", ".join(rendered)
            if isinstance(value, list):
                raw = f"[{inner}]"
            elif isinstance(value, tuple):
                raw = f"({inner}{',' if len(items) == 1 and not truncated else ''})"
            elif isinstance(value, set):
                raw = f"{{{inner}}}" if items else "set()"
            else:
                raw = f"frozenset({{{inner}}})"
            final, len_trunc = _truncate_text(raw, max_chars)
            return final, truncated or len_trunc, redacted_any
        finally:
            seen.remove(obj_id)

    if isinstance(value, dict):
        seen.add(obj_id)
        try:
            entries = list(value.items())
            truncated = len(entries) > MAX_COLLECTION_ITEMS
            rendered_pairs: list[str] = []
            redacted_any = False
            for key, item in entries[:MAX_COLLECTION_ITEMS]:
                key_str = str(key)
                key_repr, key_trunc = _truncate_text(repr(key_str), 48)
                truncated = truncated or key_trunc
                if is_sensitive_name(key_str):
                    rendered_pairs.append(f"{key_repr}: {REDACTED_TEXT!r}")
                    redacted_any = True
                else:
                    val_repr, val_trunc, val_redacted = _format_value(
                        item, max_chars, depth + 1, seen
                    )
                    rendered_pairs.append(f"{key_repr}: {val_repr}")
                    truncated = truncated or val_trunc
                    redacted_any = redacted_any or val_redacted
            if truncated:
                rendered_pairs.append("...")
            raw = "{" + ", ".join(rendered_pairs) + "}"
            final, len_trunc = _truncate_text(raw, max_chars)
            return final, truncated or len_trunc, redacted_any
        finally:
            seen.remove(obj_id)

    # Arbitrary custom objects: type summary only (never invoke custom __repr__ or dump __dict__)
    return f"<{type(value).__name__} object>", False, False


def serialize_value(
    value: Any,
    max_chars: int = 200,
    name: str | None = None,
) -> SafeValue:
    """Convert any Python object into a safe, bounded SafeValue snapshot."""
    type_name = type(value).__name__
    if name is not None and is_sensitive_name(name):
        return SafeValue(
            type=type_name,
            repr=REDACTED_TEXT,
            truncated=False,
            redacted=True,
        )

    safe_repr, truncated, redacted = _format_value(
        value, max_chars=max_chars, depth=0, seen=set()
    )
    return SafeValue(
        type=type_name,
        repr=safe_repr,
        truncated=truncated,
        redacted=redacted,
    )


def sanitize_message(text: str, max_chars: int = 240) -> str:
    """Bound exception messages safely for JSON responses."""
    cleaned = text.replace("\r", " ").replace("\n", " ").strip()
    result, _ = _truncate_text(cleaned, max_chars)
    return result
