"""Dynamic Sprites connector discovery using `sprite-env connectors list --json`.

Rules:
- Never hardcodes `sprite.internal` or any guessed gateway URL.
- Validates discovered `gateway_base_url` shape strictly (no userinfo, query,
  fragment, IP literal, or localhost; must include `/v1/gateway/`).
- Keeps `gateway_base_url` strictly inside `InternalConnectorHandle` (`repr=False`);
  `public_summary()` never exposes gateway URLs, manage URLs, or setup URLs.
"""

from collections.abc import Callable
from dataclasses import dataclass, field
import ipaddress
import json
import subprocess
from typing import Any
from urllib.parse import urlparse

from codelens_agent.validators import sanitize_untrusted_text

DISCOVERY_ARGV = ["sprite-env", "connectors", "list", "--json"]
DISCOVERY_TIMEOUT_SEC = 5.0
MAX_DISCOVERY_BYTES = 131_072

CommandRunner = Callable[[list[str], float], tuple[int, str, str]]


def _default_command_runner(argv: list[str], timeout_sec: float) -> tuple[int, str, str]:
    completed = subprocess.run(
        argv,
        shell=False,
        capture_output=True,
        text=True,
        timeout=timeout_sec,
        check=False,
    )
    return completed.returncode, completed.stdout[:MAX_DISCOVERY_BYTES], completed.stderr[:2_048]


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
    - Requires HTTPS (`https://`).
    - Does NOT invent a Fly.io domain allowlist (live origin still unverified).
    - Rejects userinfo, query strings, fragments, backslashes, control chars,
      localhost, alternate/non-public IPv4/IPv6 encodings, and IPv4-mapped IPv6.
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
    if parsed.scheme != "https":
        return None
    if parsed.username is not None or parsed.password is not None:
        return None
    if parsed.query or parsed.fragment:
        return None
    hostname = (parsed.hostname or "").strip().lower().rstrip(".")
    if not hostname or hostname == "localhost" or hostname.endswith(".localhost"):
        return None
    if _is_alternate_ip_hostname(hostname):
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
    github_handle: InternalConnectorHandle | None = field(default=None, repr=False)

    def public_summary(self) -> dict[str, Any]:
        return {
            "discovery_available": self.discovery_available,
            "connector_configured": self.github_configured,
            "connectors": [c.to_dict() for c in self.connectors],
            "available_providers": self.available_providers,
            "diagnostic": self.diagnostic,
        }


def discover_connectors(
    *,
    runner: CommandRunner | None = None,
) -> DiscoveryResult:
    """Inspect Sprites connector buckets via `sprite-env connectors list --json`."""
    exec_fn = runner or _default_command_runner
    try:
        exit_code, stdout, _stderr = exec_fn(list(DISCOVERY_ARGV), DISCOVERY_TIMEOUT_SEC)
    except FileNotFoundError:
        return DiscoveryResult(
            discovery_available=False,
            github_configured=False,
            connectors=[],
            available_providers=[],
            diagnostic="sprite-env CLI is not available in this environment.",
        )
    except subprocess.TimeoutExpired:
        return DiscoveryResult(
            discovery_available=False,
            github_configured=False,
            connectors=[],
            available_providers=[],
            diagnostic="Connector discovery timed out.",
        )
    except OSError:
        return DiscoveryResult(
            discovery_available=False,
            github_configured=False,
            connectors=[],
            available_providers=[],
            diagnostic="Unable to execute sprite-env connector discovery.",
        )

    if exit_code != 0 or not stdout.strip():
        return DiscoveryResult(
            discovery_available=False,
            github_configured=False,
            connectors=[],
            available_providers=[],
            diagnostic="Connector discovery command returned no valid data.",
        )

    try:
        payload = json.loads(stdout)
    except (json.JSONDecodeError, ValueError):
        return DiscoveryResult(
            discovery_available=False,
            github_configured=False,
            connectors=[],
            available_providers=[],
            diagnostic="Connector discovery output was malformed JSON.",
        )

    if not isinstance(payload, dict):
        return DiscoveryResult(
            discovery_available=False,
            github_configured=False,
            connectors=[],
            available_providers=[],
            diagnostic="Connector discovery output was not a JSON object.",
        )

    connectors: list[PublicConnectorInfo] = []
    github_handle: InternalConnectorHandle | None = None
    saw_invalid_github_gw = False

    raw_connections = payload.get("connections")
    if isinstance(raw_connections, list):
        for entry in raw_connections[:50]:
            if not isinstance(entry, dict):
                continue
            provider = str(entry.get("provider") or "").strip().lower()
            if not provider:
                continue
            hint = _mask_connection_id(entry.get("id") or entry.get("connection_id"))
            gw = validate_discovered_gateway_url(
                entry.get("gateway_base_url") or entry.get("gateway_url")
            )
            if provider == "github":
                if gw is not None and github_handle is None:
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

    raw_restricted = payload.get("restricted")
    if isinstance(raw_restricted, list):
        for entry in raw_restricted[:50]:
            if not isinstance(entry, dict):
                continue
            provider = str(entry.get("provider") or "").strip().lower()
            if not provider:
                continue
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

    available_providers: list[str] = []
    raw_available = payload.get("available")
    if isinstance(raw_available, list):
        for entry in raw_available[:50]:
            if isinstance(entry, dict) and isinstance(entry.get("provider"), str):
                prov = entry["provider"].strip().lower()
                if prov:
                    available_providers.append(sanitize_untrusted_text(prov, 48))
            elif isinstance(entry, str) and entry.strip():
                available_providers.append(sanitize_untrusted_text(entry.strip().lower(), 48))
    available_providers = sorted(set(available_providers))

    diagnostic: str | None = None
    if github_handle is None:
        if saw_invalid_github_gw:
            diagnostic = "GitHub connector metadata did not provide a valid gateway URL."
        elif any(c.provider == "github" and c.status == "restricted" for c in connectors):
            diagnostic = "GitHub connector exists but is restricted by access policy for this Sprite."
        else:
            diagnostic = "No authorized GitHub connector was discovered for this Sprite."

    return DiscoveryResult(
        discovery_available=True,
        github_configured=github_handle is not None,
        connectors=connectors,
        available_providers=available_providers,
        diagnostic=diagnostic,
        github_handle=github_handle,
    )
