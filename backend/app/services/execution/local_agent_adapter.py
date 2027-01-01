"""In-Sprite trusted agent adapter for hardened demo mode (zero SPRITES_TOKEN).

Security guarantees:
- Invokes ONLY the configured local trusted `agent.py` via explicit `argv`
  with `python3 -I -B` and `shell=False`.
- Never accepts arbitrary code, commands, or untrusted script paths.
- Writes `task.json` into `/tmp/codelens_jobs/<hex_job_id>/` symlink-safely
  with mode `0o600` (dir `0o700`) and cleans up defensively.
- Enforces strict timeout and stdout/stderr byte caps.
"""

import os
from pathlib import Path
import re
import stat
import subprocess
import threading
from typing import Any

from app.config import (
    DEFAULT_SPRITES_AGENT_PATH,
    SpritesRuntimeConfig,
    get_sprites_runtime_config,
)
from app.services.execution.sprites_client import SpritesExecResult
from app.services.execution.sprites_errors import (
    SpritesError,
    SpritesExecTimeoutError,
    SpritesUnavailableError,
)

_JOB_ID_RE = re.compile(r"^[a-f0-9]{8,64}$")
_JOBS_ROOT = Path("/tmp/codelens_jobs")
_MAX_STDERR_BYTES = 4_096


def _read_stream_capped(stream: Any, limit: int, chunks: list[bytes]) -> bool:
    truncated = False
    total = 0
    if stream is None:
        return False
    try:
        while True:
            data = stream.read(8_192)
            if not data:
                break
            if total < limit:
                take = data[: limit - total]
                chunks.append(take)
                total += len(take)
                if len(data) > len(take):
                    truncated = True
            else:
                truncated = True
    except OSError:
        return truncated
    finally:
        try:
            stream.close()
        except OSError:
            pass
    return truncated


class LocalTrustedAgentAdapter:
    """Runs the trusted Sprite-local `agent.py` without any Fly.io API token."""

    def __init__(self, *, jobs_root: Path = _JOBS_ROOT, python_bin: str = "python3") -> None:
        self._jobs_root = jobs_root
        self._python_bin = python_bin

    def _validate_agent_path(self, raw_path: str | None) -> Path:
        candidate = (raw_path or DEFAULT_SPRITES_AGENT_PATH).strip()
        if not candidate or ".." in candidate or not candidate.endswith(".py"):
            raise SpritesError(
                "Configured SPRITES_AGENT_PATH must be a clean absolute .py path.",
                code="invalid_agent_path",
                status_code=500,
            )
        path = Path(candidate)
        if not path.is_absolute():
            raise SpritesError(
                "Configured SPRITES_AGENT_PATH must be absolute.",
                code="invalid_agent_path",
                status_code=500,
            )
        try:
            st = os.lstat(path)
        except OSError as exc:
            raise SpritesUnavailableError(
                "Trusted static-analysis agent entrypoint is missing.",
                code="agent_bundle_unavailable",
            ) from exc
        if stat.S_ISLNK(st.st_mode) or not stat.S_ISREG(st.st_mode):
            raise SpritesUnavailableError(
                "Trusted static-analysis agent entrypoint must be a regular file.",
                code="agent_bundle_unavailable",
            )
        return path

    def run_trusted_agent_task(
        self,
        *,
        job_id: str,
        task_payload_bytes: bytes,
        runtime_config: SpritesRuntimeConfig | None = None,
    ) -> SpritesExecResult:
        if not _JOB_ID_RE.match(job_id):
            raise SpritesError(
                "Invalid agent job identifier.",
                code="invalid_job_id",
                status_code=400,
            )
        cfg = runtime_config or get_sprites_runtime_config()
        agent_path = self._validate_agent_path(cfg.agent_path)

        os.makedirs(self._jobs_root, mode=0o700, exist_ok=True)
        root_st = os.lstat(self._jobs_root)
        if stat.S_ISLNK(root_st.st_mode) or not stat.S_ISDIR(root_st.st_mode):
            raise SpritesError(
                "Agent job root directory is invalid.",
                code="invalid_job_dir",
                status_code=500,
            )

        job_dir = self._jobs_root / job_id
        task_path = job_dir / "task.json"
        os.mkdir(job_dir, mode=0o700)
        flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0)
        try:
            fd = os.open(task_path, flags, 0o600)
            with os.fdopen(fd, "wb") as handle:
                handle.write(task_payload_bytes)

            timeout_sec = max(1.0, min(30.0, cfg.exec_timeout_ms / 1000.0))
            max_out = max(1_024, min(65_536, cfg.max_output_bytes))
            proc = subprocess.Popen(
                [self._python_bin, "-I", "-B", str(agent_path), str(task_path)],
                shell=False,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
            )
            stdout_chunks: list[bytes] = []
            stderr_chunks: list[bytes] = []
            out_flag = [False]

            def _read_out() -> None:
                out_flag[0] = _read_stream_capped(proc.stdout, max_out, stdout_chunks)

            def _read_err() -> None:
                _read_stream_capped(proc.stderr, _MAX_STDERR_BYTES, stderr_chunks)

            t_out = threading.Thread(target=_read_out, daemon=True)
            t_err = threading.Thread(target=_read_err, daemon=True)
            t_out.start()
            t_err.start()

            try:
                exit_status = proc.wait(timeout=timeout_sec)
            except subprocess.TimeoutExpired as exc:
                try:
                    proc.kill()
                except OSError:
                    pass
                try:
                    proc.wait(timeout=1.0)
                except subprocess.TimeoutExpired:
                    pass
                t_out.join(timeout=0.5)
                t_err.join(timeout=0.5)
                raise SpritesExecTimeoutError(
                    "Local static-analysis agent timed out."
                ) from exc

            t_out.join(timeout=1.0)
            t_err.join(timeout=1.0)
            return SpritesExecResult(
                session_id=job_id,
                exit_status=exit_status,
                stdout=b"".join(stdout_chunks).decode("utf-8", errors="replace"),
                stderr=b"".join(stderr_chunks).decode("utf-8", errors="replace"),
                output_truncated=out_flag[0],
            )
        finally:
            try:
                if task_path.exists() and not os.path.islink(task_path):
                    os.unlink(task_path)
            except OSError:
                pass
            try:
                if job_dir.exists() and not os.path.islink(job_dir):
                    os.rmdir(job_dir)
            except OSError:
                pass

    def cancel_agent_session(self, _session_id: str) -> dict[str, Any]:
        return {"cancelled": False, "reason": "local_process_self_terminates"}
