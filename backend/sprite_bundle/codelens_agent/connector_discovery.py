"""Dynamic Sprites connector discovery using `sprite-env connectors list`.

Rules:
- Uses argv `["sprite-env", "connectors", "list"]` with `shell=False` (the live
  CLI rejects flags such as `--json` and `--help`).
- Bounds local stdout capture inside the Sprite VM (`MAX_DISCOVERY_BYTES`) and
  kills/flags overflowing output explicitly instead of silently parsing
  clipped JSON.
- Never hardcodes `sprite.internal` or any guessed gateway URL.
- Validates discovered `gateway_base_url` shape strictly (HTTPS required for
  all hosts except the live-verified exact `http://sprite.internal` host with
  no port; no userinfo, query, params, fragment, IP literal, or localhost; must
  include `/v1/gateway/`).
- Supports optional agent-side pinning of a `custom_api` connector by exact
  `connection_id`, `provider_account_name`, and optional `upstream_host`;
  unpinned `custom_api` connections are never selected as the GitHub connector.
- Keeps `gateway_base_url` strictly inside `InternalConnectorHandle` (`repr=False`);
  `public_summary()` never exposes gateway URLs, manage URLs, setup URLs,
  descriptions, OAuth scopes, or credentials.
"""

from collections.abc import Callable
from dataclasses import dataclass, field
import hmac
import ipaddress
import json
import os
import re
import shutil
import subprocess
import threading
from typing import Any
from urllib.parse import urlparse

from codelens_agent.validators import sanitize_untrusted_text

DISCOVERY_ARGV = ["sprite-env", "connectors", "list"]
FALLBACK_SPRITE_ENV_PATH = "/.sprite/bin/sprite-env"
DISCOVERY_TIMEOUT_SEC = 5.0
MAX_DISCOVERY_BYTES = 524_288
MAX_STDERR_BYTES = 2_048
MAX_CONNECTIONS_SCAN = 50
MAX_RESTRICTED_SCAN = 50
MAX_AVAILABLE_SCAN = 500
_SAFE_PROVIDER_RE = re.compile(r"^[a-z0-9][a-z0-9._\-]{0,47}$")
_SAFE_CONN_ID_RE = re.compile(r"^[A-Za-z0-9._\-]{1,128}$")
_SAFE_HOST_RE = re.compile(
    r"^[a-z0-9](?:[a-z0-9\-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9\-]{0,61}[a-z0-9])?)*$"
)
_TRUSTED_GATEWAY_HTTP_HOST = "sprite.internal"

CommandRunnerResult = tuple[int, str, str] | tuple[int, str, str, bool]
CommandRunner = Callable[[list[str], float], CommandRunnerResult]


def _read_bounded_stream(
    stream: Any,
    limit: int,
    chunks: list[bytes],
    *,
    overflow_event: threading.Event | None = None,
    proc: subprocess.Popen[bytes] | None = None,
) -> None:
    """Read raw bytes up to `limit` (+1 sentinel byte when detecting overflow)."""
    if stream is None:
        return
    total = 0
    max_keep = limit + 1 if overflow_event is not None else limit
    try:
        while True:
            data = stream.read(8_192)
            if not data:
                break
            if total < max_keep:
                take = data[: max_keep - total]
                chunks.append(take)
                total += len(take)
            if overflow_event is not None and total > limit:
                overflow_event.set()
                if proc is not None and proc.poll() is None:
                    try:
                        proc.kill()
                    except OSError:
                        pass
                break
    except OSError:
        return
    finally:
        try:
            stream.close()
        except OSError:
            pass


def _resolve_sprite_env_executable() -> str | None:
    """Resolve `sprite-env` via PATH first, then the verified Sprite fallback."""
    found = shutil.which("sprite-env")
    if found:
        return found
    if os.path.isfile(FALLBACK_SPRITE_ENV_PATH) and os.access(
        FALLBACK_SPRITE_ENV_PATH, os.X_OK
    ):
        return FALLBACK_SPRITE_ENV_PATH
    return None


def _default_command_runner(
    argv: list[str],
    timeout_sec: float,
) -> tuple[int, str, str, bool]:
    """Run discovery with bounded byte capture and explicit overflow detection."""
    resolved_argv = list(argv)
    if resolved_argv and resolved_argv[0] == "sprite-env":
        exe = _resolve_sprite_env_executable()
        if exe is None:
            raise FileNotFoundError("sprite-env executable not found.")
        resolved_argv[0] = exe

    proc = subprocess.Popen(
        resolved_argv,
        shell=False,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    stdout_chunks: list[bytes] = []
    stderr_chunks: list[bytes] = []
    overflow_event = threading.Event()

    stdout_thread = threading.Thread(
        target=_read_bounded_stream,
        args=(proc.stdout, MAX_DISCOVERY_BYTES, stdout_chunks),
        kwargs={"overflow_event": overflow_event, "proc": proc},
        daemon=True,
    )
    stderr_thread = threading.Thread(
        target=_read_bounded_stream,
        args=(proc.stderr, MAX_STDERR_BYTES, stderr_chunks),
        daemon=True,
    )
    stdout_thread.start()
    stderr_thread.start()

    try:
        exit_code = proc.wait(timeout=timeout_sec)
    except subprocess.TimeoutExpired:
        try:
            proc.kill()
        except OSError:
            pass
        try:
            proc.wait(timeout=1.0)
        except subprocess.TimeoutExpired:
            pass
        stdout_thread.join(timeout=0.5)
        stderr_thread.join(timeout=0.5)
        raise

    stdout_thread.join(timeout=1.0)
    stderr_thread.join(timeout=1.0)

    raw_stdout = b"".join(stdout_chunks)
    raw_stderr = b"".join(stderr_chunks)
    truncated = overflow_event.is_set() or len(raw_stdout) > MAX_DISCOVERY_BYTES
    return (
        exit_code,
        raw_stdout[:MAX_DISCOVERY_BYTES].decode("utf-8", errors="replace"),
        raw_stderr[:MAX_STDERR_BYTES].decode("utf-8", errors="replace"),
        truncated,
    )


def _is_truncated_json_error(raw_text: str, exc: json.JSONDecodeError) -> bool:
    """Distinguish likely mid-stream truncation from other malformed JSON."""
    stripped = raw_text.lstrip()
    if not stripped or stripped[0] not in ("{", "["):
        return False
    msg = exc.msg or ""
    if "Unterminated string" in msg:
        return True
    rtrimmed_len = len(raw_text.rstrip())
    return exc.pos >= max(0, rtrimmed_len - 1)


def _normalize_available_provider(raw: Any) -> str | None:
    if not isinstance(raw, str):
        return None
    prov = raw.strip().lower()
    if not prov or not _SAFE_PROVIDER_RE.match(prov):
        return None
    return sanitize_untrusted_text(prov, 48)


def _mask_connection_id(conn_id: Any) -> str | None:
    if not isinstance(conn_id, str) or not conn_id.strip():
        return None
    cleaned = conn_id.strip()
    if len(cleaned) <= 6:
        return "****"
    return f"****{cleaned[-4:]}"


def _is_alternate_ip_hostname(hostname: str) -> bool:
    """Reject decimal, hex, octal, shorthand IPv4, and non-public IP literals."""
    host = hostname.strip("[]").rstrip(".").lower()
    if not host:
        return True
    try:
        ip = ipaddress.ip_address(host)
        if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
            return True
        return not ip.is_global
    except ValueError:
        pass

    # Reject hostnames made purely of decimal/hex/octal numeric labels
    # (catches 2130706433, 0x7f000001, 0177.0.0.1, 127.1, 0x7f.1, etc.).
    labels = host.split(".")
    all_numeric = True
    for label in labels:
        if not label:
            return True
        if label.startswith(("0x", "0X")):
            try:
                int(label, 16)
            except ValueError:
                all_numeric = False
                break
        elif label.isdigit():
            continue
        else:
            all_numeric = False
            break
    return all_numeric


def validate_discovered_gateway_url(raw_url: Any) -> str | None:
    """Validate a gateway_base_url returned dynamically by `sprite-env`.

    Security rules:
    - Requires HTTPS (`https://`) for all hosts except the live-verified exact
      in-Sprite gateway host `http://sprite.internal` (no port, no subdomain,
      no trailing dot, no userinfo).
    - Does NOT invent a Fly.io domain allowlist for HTTPS origins.
    - Rejects userinfo, params, query strings, fragments, backslashes, control
      chars, localhost, alternate/non-public IPv4/IPv6 encodings, and
      IPv4-mapped IPv6.
    - Requires path to start exactly with `/v1/gateway/` with non-empty suffix
      and no traversal/double-slash/encoded path anomalies.
    """
    if not isinstance(raw_url, str):
        return None
    candidate = raw_url.strip().rstrip("/")
    if (
        not candidate
        or "\\" in candidate
        or any(ord(ch) < 0x20 or ord(ch) == 0x7F or ch.isspace() for ch in candidate)
    ):
        return None
    parsed = urlparse(candidate)
    if parsed.username is not None or parsed.password is not None:
        return None
    if parsed.params or parsed.query or parsed.fragment:
        return None
    if parsed.scheme == "http":
        if (
            parsed.netloc.lower() != _TRUSTED_GATEWAY_HTTP_HOST
            or parsed.hostname != _TRUSTED_GATEWAY_HTTP_HOST
            or parsed.port is not None
        ):
            return None
    elif parsed.scheme == "https":
        hostname = (parsed.hostname or "").strip().lower().rstrip(".")
        if not hostname or hostname == "localhost" or hostname.endswith(".localhost"):
            return None
        if _is_alternate_ip_hostname(hostname):
            return None
    else:
        return None
    path = parsed.path
    if (
        not path.startswith("/v1/gateway/")
        or len(path) <= len("/v1/gateway/")
        or "//" in path
        or "%" in path
        or any(seg in ("", ".", "..") for seg in path.lstrip("/").split("/"))
    ):
        return None
    return candidate


@dataclass(frozen=True)
class TrustedConnectorPin:
    """Exact trusted identity pin for a Sprite-side `custom_api` connector."""

    provider: str
    connection_id: str = field(repr=False)
    provider_account_name: str
    upstream_host: str | None = None


def build_trusted_connector_pin(raw: Any) -> TrustedConnectorPin:
    """Validate and construct a `TrustedConnectorPin` strictly (fail-closed)."""
    if not isinstance(raw, dict):
        raise ValueError("Connector configuration must be a JSON object.")
    allowed_keys = {"provider", "connection_id", "provider_account_name", "upstream_host"}
    required_keys = {"provider", "connection_id", "provider_account_name"}
    keys = set(raw.keys())
    if not required_keys.issubset(keys) or not keys.issubset(allowed_keys):
        raise ValueError("Connector configuration has an invalid schema.")

    provider = raw.get("provider")
    if not isinstance(provider, str) or provider.strip().lower() != "custom_api":
        raise ValueError("Connector configuration 'provider' must be 'custom_api'.")

    conn_id = raw.get("connection_id")
    if not isinstance(conn_id, str):
        raise ValueError("Connector configuration 'connection_id' must be a string.")
    conn_id = conn_id.strip()
    if conn_id in ("", ".", "..") or ".." in conn_id or not _SAFE_CONN_ID_RE.match(conn_id):
        raise ValueError("Connector configuration 'connection_id' is invalid.")

    acct_name = raw.get("provider_account_name")
    if not isinstance(acct_name, str):
        raise ValueError("Connector configuration 'provider_account_name' must be a string.")
    acct_name = acct_name.strip()
    if (
        not acct_name
        or len(acct_name) > 100
        or any(ord(ch) < 0x20 or ord(ch) == 0x7F for ch in acct_name)
    ):
        raise ValueError("Connector configuration 'provider_account_name' is invalid.")

    upstream_host: str | None = None
    if "upstream_host" in raw and raw.get("upstream_host") is not None:
        raw_host = raw.get("upstream_host")
        if not isinstance(raw_host, str):
            raise ValueError("Connector configuration 'upstream_host' must be a string.")
        cleaned_host = raw_host.strip().lower()
        if (
            not cleaned_host
            or len(cleaned_host) > 253
            or ".." in cleaned_host
            or not _SAFE_HOST_RE.match(cleaned_host)
            or cleaned_host == "localhost"
            or cleaned_host.endswith(".localhost")
            or _is_alternate_ip_hostname(cleaned_host)
        ):
            raise ValueError("Connector configuration 'upstream_host' is invalid.")
        upstream_host = cleaned_host

    return TrustedConnectorPin(
        provider="custom_api",
        connection_id=conn_id,
        provider_account_name=acct_name,
        upstream_host=upstream_host,
    )


def _matches_pinned_custom_api(
    entry: dict[str, Any],
    pin: TrustedConnectorPin,
) -> bool:
    """Return True iff `entry` matches every configured identity constraint."""
    raw_id = entry.get("id") or entry.get("connection_id")
    if not isinstance(raw_id, str):
        return False
    entry_id = raw_id.strip()
    if not hmac.compare_digest(entry_id, pin.connection_id):
        return False

    raw_acct = entry.get("provider_account_name")
    if not isinstance(raw_acct, str) or raw_acct.strip() != pin.provider_account_name:
        return False

    if pin.upstream_host is not None:
        raw_upstream = entry.get("upstream_host")
        if not isinstance(raw_upstream, str) or raw_upstream.strip().lower() != pin.upstream_host:
            return False

    return True


@dataclass(frozen=True)
class PublicConnectorInfo:
    """Non-sensitive connector summary safe to return to backend/frontend."""

    provider: str
    connection_id_hint: str | None
    status: str
    allowed_for_sprite: bool
    reason_code: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "provider": self.provider,
            "connection_id_hint": self.connection_id_hint,
            "status": self.status,
            "allowed_for_sprite": self.allowed_for_sprite,
            "reason_code": self.reason_code,
        }


@dataclass(frozen=True)
class InternalConnectorHandle:
    """In-memory handle holding the discovered gateway URL for read-only calls."""

    provider: str
    connection_id_hint: str | None
    _gateway_base_url: str = field(repr=False)

    @property
    def gateway_base_url(self) -> str:
        return self._gateway_base_url


@dataclass(frozen=True)
class DiscoveryResult:
    """Combined public summary plus optional private GitHub gateway handle."""

    discovery_available: bool
    github_configured: bool
    connectors: list[PublicConnectorInfo]
    available_providers: list[str]
    diagnostic: str | None
    partial_discovery: bool = False
    truncated: bool = False
    reason_code: str | None = None
    github_handle: InternalConnectorHandle | None = field(default=None, repr=False)

    def public_summary(self) -> dict[str, Any]:
        return {
            "discovery_available": self.discovery_available,
            "connector_configured": self.github_configured,
            "partial_discovery": self.partial_discovery,
            "discovery_truncated": self.truncated,
            "reason_code": self.reason_code,
            "connectors": [c.to_dict() for c in self.connectors],
            "available_providers": self.available_providers,
            "diagnostic": self.diagnostic,
        }


def discover_connectors(
    *,
    runner: CommandRunner | None = None,
    trusted_connector: TrustedConnectorPin | None = None,
) -> DiscoveryResult:
    """Inspect Sprites connector buckets via `sprite-env connectors list`."""
    exec_fn = runner or _default_command_runner
    try:
        raw_result = exec_fn(list(DISCOVERY_ARGV), DISCOVERY_TIMEOUT_SEC)
    except FileNotFoundError:
        return DiscoveryResult(
            discovery_available=False,
            github_configured=False,
            connectors=[],
            available_providers=[],
            diagnostic="sprite-env CLI is not available in this environment.",
            reason_code="cli_unavailable",
        )
    except subprocess.TimeoutExpired:
        return DiscoveryResult(
            discovery_available=False,
            github_configured=False,
            connectors=[],
            available_providers=[],
            diagnostic="Connector discovery timed out.",
            reason_code="timeout",
        )
    except OSError:
        return DiscoveryResult(
            discovery_available=False,
            github_configured=False,
            connectors=[],
            available_providers=[],
            diagnostic="Unable to execute sprite-env connector discovery.",
            reason_code="os_error",
        )

    if len(raw_result) == 4:
        exit_code, stdout, _stderr, runner_truncated = raw_result
    elif len(raw_result) == 3:
        exit_code, stdout, _stderr = raw_result
        runner_truncated = False
    else:
        return DiscoveryResult(
            discovery_available=False,
            github_configured=False,
            connectors=[],
            available_providers=[],
            diagnostic="Connector discovery runner returned an invalid result.",
            reason_code="invalid_runner_result",
        )

    if not isinstance(stdout, str):
        return DiscoveryResult(
            discovery_available=False,
            github_configured=False,
            connectors=[],
            available_providers=[],
            diagnostic="Connector discovery command returned non-text output.",
            reason_code="malformed_output",
        )

    if runner_truncated or len(stdout.encode("utf-8", errors="replace")) > MAX_DISCOVERY_BYTES:
        return DiscoveryResult(
            discovery_available=False,
            github_configured=False,
            connectors=[],
            available_providers=[],
            diagnostic=(
                f"Connector discovery output exceeded {MAX_DISCOVERY_BYTES} bytes "
                "and was truncated; partial catalog was not parsed."
            ),
            partial_discovery=True,
            truncated=True,
            reason_code="output_truncated",
        )

    if exit_code != 0:
        return DiscoveryResult(
            discovery_available=False,
            github_configured=False,
            connectors=[],
            available_providers=[],
            diagnostic="Connector discovery command exited with an error.",
            reason_code="command_failed",
        )

    if not stdout.strip():
        return DiscoveryResult(
            discovery_available=False,
            github_configured=False,
            connectors=[],
            available_providers=[],
            diagnostic="Connector discovery command returned no data.",
            reason_code="empty_output",
        )

    try:
        payload = json.loads(stdout)
    except json.JSONDecodeError as exc:
        if _is_truncated_json_error(stdout, exc):
            return DiscoveryResult(
                discovery_available=False,
                github_configured=False,
                connectors=[],
                available_providers=[],
                diagnostic=(
                    "Connector discovery output was truncated before valid JSON "
                    "completed; partial catalog was not parsed."
                ),
                partial_discovery=True,
                truncated=True,
                reason_code="truncated_json",
            )
        return DiscoveryResult(
            discovery_available=False,
            github_configured=False,
            connectors=[],
            available_providers=[],
            diagnostic="Connector discovery output was malformed JSON.",
            reason_code="malformed_json",
        )
    except ValueError:
        return DiscoveryResult(
            discovery_available=False,
            github_configured=False,
            connectors=[],
            available_providers=[],
            diagnostic="Connector discovery output was malformed JSON.",
            reason_code="malformed_json",
        )

    if not isinstance(payload, dict):
        return DiscoveryResult(
            discovery_available=False,
            github_configured=False,
            connectors=[],
            available_providers=[],
            diagnostic="Connector discovery output was not a JSON object.",
            reason_code="invalid_root",
        )

    connectors: list[PublicConnectorInfo] = []
    github_handle: InternalConnectorHandle | None = None
    saw_invalid_github_gw = False
    saw_restricted_target = False
    partial_discovery = False
    truncated = False
    partial_notes: list[str] = []
    reason_code: str | None = None

    raw_connections = payload.get("connections")
    if isinstance(raw_connections, list):
        if len(raw_connections) > MAX_CONNECTIONS_SCAN:
            partial_discovery = True
            truncated = True
            reason_code = reason_code or "catalog_limit_reached"
            partial_notes.append(
                f"Configured connections list exceeded scan limit ({MAX_CONNECTIONS_SCAN})."
            )
        for entry in raw_connections[:MAX_CONNECTIONS_SCAN]:
            if not isinstance(entry, dict):
                continue
            provider = str(entry.get("provider") or "").strip().lower()
            if not provider:
                continue
            raw_entry_id = entry.get("id") or entry.get("connection_id")
            hint = _mask_connection_id(raw_entry_id)
            gw = validate_discovered_gateway_url(
                entry.get("gateway_base_url") or entry.get("gateway_url")
            )
            if provider == "github":
                if trusted_connector is not None:
                    connectors.append(
                        PublicConnectorInfo(
                            provider="github",
                            connection_id_hint=hint,
                            status="ignored",
                            allowed_for_sprite=False,
                            reason_code="not_pinned_connector",
                        )
                    )
                elif gw is not None and github_handle is None:
                    github_handle = InternalConnectorHandle(
                        provider="github",
                        connection_id_hint=hint,
                        _gateway_base_url=gw,
                    )
                    connectors.append(
                        PublicConnectorInfo(
                            provider="github",
                            connection_id_hint=hint,
                            status="connected",
                            allowed_for_sprite=True,
                        )
                    )
                elif gw is None:
                    saw_invalid_github_gw = True
                    connectors.append(
                        PublicConnectorInfo(
                            provider="github",
                            connection_id_hint=hint,
                            status="invalid_metadata",
                            allowed_for_sprite=False,
                            reason_code="invalid_gateway_metadata",
                        )
                    )
            elif provider == "custom_api":
                if trusted_connector is not None and _matches_pinned_custom_api(
                    entry, trusted_connector
                ):
                    expected_path = f"/v1/gateway/custom_api/{trusted_connector.connection_id}"
                    path_ok = gw is not None and urlparse(gw).path == expected_path
                    if gw is not None and path_ok and github_handle is None:
                        github_handle = InternalConnectorHandle(
                            provider="custom_api",
                            connection_id_hint=hint,
                            _gateway_base_url=gw,
                        )
                        connectors.append(
                            PublicConnectorInfo(
                                provider="custom_api",
                                connection_id_hint=hint,
                                status="connected",
                                allowed_for_sprite=True,
                            )
                        )
                    elif not path_ok:
                        saw_invalid_github_gw = True
                        connectors.append(
                            PublicConnectorInfo(
                                provider="custom_api",
                                connection_id_hint=hint,
                                status="invalid_metadata",
                                allowed_for_sprite=False,
                                reason_code="invalid_gateway_metadata",
                            )
                        )
                else:
                    connectors.append(
                        PublicConnectorInfo(
                            provider="custom_api",
                            connection_id_hint=hint,
                            status="unpinned" if gw else "invalid_metadata",
                            allowed_for_sprite=False,
                            reason_code=(
                                "untrusted_custom_api"
                                if trusted_connector is not None and gw
                                else ("unpinned_custom_api" if gw else "invalid_gateway_metadata")
                            ),
                        )
                    )
            else:
                connectors.append(
                    PublicConnectorInfo(
                        provider=sanitize_untrusted_text(provider, 48),
                        connection_id_hint=hint,
                        status="connected" if gw else "invalid_metadata",
                        allowed_for_sprite=bool(gw),
                        reason_code=None if gw else "invalid_gateway_metadata",
                    )
                )
    elif raw_connections is not None:
        partial_discovery = True
        reason_code = reason_code or "invalid_connections_field"
        partial_notes.append("Discovery 'connections' field was not a list.")

    raw_restricted = payload.get("restricted")
    if isinstance(raw_restricted, list):
        if len(raw_restricted) > MAX_RESTRICTED_SCAN:
            partial_discovery = True
            truncated = True
            reason_code = reason_code or "catalog_limit_reached"
            partial_notes.append(
                f"Restricted connections list exceeded scan limit ({MAX_RESTRICTED_SCAN})."
            )
        for entry in raw_restricted[:MAX_RESTRICTED_SCAN]:
            if not isinstance(entry, dict):
                continue
            provider = str(entry.get("provider") or "").strip().lower()
            if not provider:
                continue
            if trusted_connector is None and provider == "github":
                saw_restricted_target = True
            elif (
                trusted_connector is not None
                and provider == "custom_api"
                and _matches_pinned_custom_api(entry, trusted_connector)
            ):
                saw_restricted_target = True
            connectors.append(
                PublicConnectorInfo(
                    provider=sanitize_untrusted_text(provider, 48),
                    connection_id_hint=_mask_connection_id(
                        entry.get("id") or entry.get("connection_id")
                    ),
                    status="restricted",
                    allowed_for_sprite=False,
                    reason_code="access_policy_denied",
                )
            )
    elif raw_restricted is not None:
        partial_discovery = True
        reason_code = reason_code or "invalid_restricted_field"
        partial_notes.append("Discovery 'restricted' field was not a list.")

    available_providers: list[str] = []
    raw_available = payload.get("available")
    if isinstance(raw_available, list):
        if len(raw_available) > MAX_AVAILABLE_SCAN:
            partial_discovery = True
            truncated = True
            reason_code = reason_code or "catalog_limit_reached"
            partial_notes.append(
                f"Available providers catalog exceeded scan limit ({MAX_AVAILABLE_SCAN})."
            )
        for entry in raw_available[:MAX_AVAILABLE_SCAN]:
            candidate: str | None = None
            if isinstance(entry, dict):
                candidate = _normalize_available_provider(entry.get("provider"))
            elif isinstance(entry, str):
                candidate = _normalize_available_provider(entry)
            if candidate is not None:
                available_providers.append(candidate)
    elif raw_available is not None:
        partial_discovery = True
        reason_code = reason_code or "invalid_available_field"
        partial_notes.append("Discovery 'available' field was not a list.")
    available_providers = sorted(set(available_providers))

    diagnostic_parts: list[str] = list(partial_notes)
    if github_handle is None:
        if saw_invalid_github_gw:
            reason_code = reason_code or "invalid_gateway_metadata"
            diagnostic_parts.append(
                "GitHub connector metadata did not provide a valid gateway URL."
            )
        elif saw_restricted_target:
            reason_code = reason_code or "github_restricted"
            diagnostic_parts.append(
                "GitHub connector exists but is restricted by access policy for this Sprite."
            )
        else:
            reason_code = reason_code or "no_github_connection"
            diagnostic_parts.append(
                "No authorized GitHub connector was discovered for this Sprite."
            )

    diagnostic = " ".join(diagnostic_parts) if diagnostic_parts else None

    return DiscoveryResult(
        discovery_available=True,
        github_configured=github_handle is not None,
        connectors=connectors,
        available_providers=available_providers,
        diagnostic=diagnostic,
        partial_discovery=partial_discovery,
        truncated=truncated,
        reason_code=reason_code,
        github_handle=github_handle,
    )
