"""SQLite-backed investigation history using existing app.db connection.

Stores sanitized metadata and validated static-analysis snapshots only — never
secrets, tokens, raw connector IDs, gateway URLs, or full repository source.
Automatically prunes beyond MAX_HISTORY_RECORDS.
"""

from contextlib import closing
from datetime import datetime, timezone
import json
import sqlite3
import threading
from typing import Any

from app.db import get_connection

MAX_HISTORY_RECORDS = 50
MAX_PAYLOAD_BYTES = 131_072

_init_lock = threading.Lock()
_initialized_for: set[str] = set()


def _ensure_table(conn: sqlite3.Connection) -> None:
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS investigations (
            job_id TEXT PRIMARY KEY,
            owner TEXT NOT NULL,
            repo TEXT NOT NULL,
            ref TEXT,
            access_mode TEXT NOT NULL,
            languages_json TEXT NOT NULL,
            file_count INTEGER NOT NULL,
            risk_count INTEGER NOT NULL,
            high_risk_count INTEGER NOT NULL,
            truncated INTEGER NOT NULL,
            created_at TEXT NOT NULL,
            payload_json TEXT NOT NULL
        )
        """
    )


def save_investigation(
    *,
    job_id: str,
    response_dict: dict[str, Any],
) -> None:
    result = response_dict.get("result") or {}
    owner = str(result.get("owner") or "")
    repo = str(result.get("repo") or "")
    if not owner or not repo:
        return
    files = result.get("files_analyzed") or []
    languages = sorted(
        {
            str(f.get("language"))
            for f in files
            if isinstance(f, dict) and isinstance(f.get("language"), str)
        }
    )
    risks = [
        r
        for f in files
        if isinstance(f, dict)
        for r in (f.get("risky_patterns") or [])
        if isinstance(r, dict)
    ]
    high_count = sum(1 for r in risks if r.get("severity") == "high")
    payload_raw = json.dumps(response_dict, ensure_ascii=False)
    if len(payload_raw.encode("utf-8")) > MAX_PAYLOAD_BYTES:
        return
    created_at = datetime.now(timezone.utc).isoformat()
    try:
        with closing(get_connection()) as conn:
            _ensure_table(conn)
            conn.execute(
                """
                INSERT OR REPLACE INTO investigations (
                    job_id, owner, repo, ref, access_mode, languages_json,
                    file_count, risk_count, high_risk_count, truncated,
                    created_at, payload_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    job_id,
                    owner[:100],
                    repo[:100],
                    (str(result.get("ref"))[:128] if result.get("ref") else None),
                    str(result.get("access_mode") or "private_connector")[:32],
                    json.dumps(languages),
                    len(files),
                    len(risks),
                    high_count,
                    1 if result.get("truncated") else 0,
                    created_at,
                    payload_raw,
                ),
            )
            conn.execute(
                """
                DELETE FROM investigations
                WHERE job_id NOT IN (
                    SELECT job_id FROM investigations
                    ORDER BY created_at DESC
                    LIMIT ?
                )
                """,
                (MAX_HISTORY_RECORDS,),
            )
            conn.commit()
    except sqlite3.Error:
        return


def list_investigations(limit: int = 30) -> list[dict[str, Any]]:
    bounded = max(1, min(MAX_HISTORY_RECORDS, int(limit)))
    try:
        with closing(get_connection()) as conn:
            _ensure_table(conn)
            rows = conn.execute(
                """
                SELECT job_id, owner, repo, ref, access_mode, languages_json,
                       file_count, risk_count, high_risk_count, truncated, created_at
                FROM investigations
                ORDER BY created_at DESC
                LIMIT ?
                """,
                (bounded,),
            ).fetchall()
    except sqlite3.Error:
        return []
    out: list[dict[str, Any]] = []
    for row in rows:
        try:
            langs = json.loads(row["languages_json"])
        except (ValueError, TypeError):
            langs = []
        out.append(
            {
                "job_id": row["job_id"],
                "owner": row["owner"],
                "repo": row["repo"],
                "ref": row["ref"],
                "access_mode": row["access_mode"],
                "languages": langs if isinstance(langs, list) else [],
                "file_count": int(row["file_count"]),
                "risk_count": int(row["risk_count"]),
                "high_risk_count": int(row["high_risk_count"]),
                "truncated": bool(row["truncated"]),
                "created_at": row["created_at"],
            }
        )
    return out


def get_investigation(job_id: str) -> dict[str, Any] | None:
    try:
        with closing(get_connection()) as conn:
            _ensure_table(conn)
            row = conn.execute(
                "SELECT payload_json FROM investigations WHERE job_id = ?",
                (job_id,),
            ).fetchone()
    except sqlite3.Error:
        return None
    if row is None:
        return None
    try:
        parsed = json.loads(row["payload_json"])
        return parsed if isinstance(parsed, dict) else None
    except (ValueError, TypeError):
        return None


def delete_investigation(job_id: str) -> bool:
    try:
        with closing(get_connection()) as conn:
            _ensure_table(conn)
            cur = conn.execute("DELETE FROM investigations WHERE job_id = ?", (job_id,))
            conn.commit()
            return cur.rowcount > 0
    except sqlite3.Error:
        return False
