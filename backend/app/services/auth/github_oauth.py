"""Phase 13 GitHub App / OAuth security foundation (offline, not yet live).

Design choice: GitHub App user-to-server OAuth with PKCE (S256) is recommended
over classic OAuth Apps because GitHub Apps support fine-grained, repository-
scoped, short-lived expiring user access tokens without broad `repo` scope.

This module intentionally exposes NO live token exchange until GitHub App
credentials (`GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET`, and a
dedicated session signing secret) are registered by the operator. It NEVER
reuses the single-repo `codelens-github-ro` PAT.
"""

import base64
from dataclasses import dataclass
import hashlib
import hmac
import os
import secrets
import threading
import time


@dataclass(frozen=True)
class GitHubAuthStatus:
    """Non-secret readiness summary for per-user GitHub authentication."""

    recommended_model: str = "github_app_oauth_pkce"
    configured: bool = False
    live_login_enabled: bool = False
    token_storage_policy: str = "server_side_encrypted_per_user_session"
    frontend_token_storage: bool = False
    uses_demo_pat: bool = False
    required_env_vars: tuple[str, ...] = (
        "GITHUB_APP_CLIENT_ID",
        "GITHUB_APP_CLIENT_SECRET",
        "GITHUB_OAUTH_REDIRECT_URI",
        "OAUTH_STATE_SIGNING_SECRET",
    )
    message: str = (
        "Per-user GitHub App OAuth is architected but not configured yet. "
        "Public repositories work without login via the unauthenticated public API."
    )

    def to_dict(self) -> dict[str, object]:
        return {
            "recommended_model": self.recommended_model,
            "configured": self.configured,
            "live_login_enabled": self.live_login_enabled,
            "token_storage_policy": self.token_storage_policy,
            "frontend_token_storage": self.frontend_token_storage,
            "uses_demo_pat": self.uses_demo_pat,
            "required_env_vars": list(self.required_env_vars),
            "message": self.message,
        }


def get_github_auth_status() -> GitHubAuthStatus:
    """Report honest readiness without ever exposing credential values."""
    configured = all(
        bool(os.getenv(name, "").strip())
        for name in (
            "GITHUB_APP_CLIENT_ID",
            "GITHUB_APP_CLIENT_SECRET",
            "GITHUB_OAUTH_REDIRECT_URI",
            "OAUTH_STATE_SIGNING_SECRET",
        )
    )
    if configured:
        return GitHubAuthStatus(
            configured=True,
            live_login_enabled=False,
            message=(
                "OAuth env variables are present, but live token exchange and "
                "encrypted per-user session persistence are intentionally gated "
                "until HTTPS deployment and auth DB migrations are completed."
            ),
        )
    return GitHubAuthStatus()


def generate_pkce_pair() -> tuple[str, str]:
    """Generate an RFC 7636 S256 PKCE `(code_verifier, code_challenge)` pair."""
    verifier = secrets.token_urlsafe(48)
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    challenge = base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")
    return verifier, challenge


class OAuthStateManager:
    """HMAC-SHA256 signed, expiring, single-use OAuth `state` validator."""

    def __init__(self, signing_secret: str, *, ttl_sec: float = 300.0) -> None:
        cleaned = signing_secret.strip()
        if len(cleaned) < 16:
            raise ValueError("OAUTH_STATE_SIGNING_SECRET must be at least 16 characters.")
        self._key = cleaned.encode("utf-8")
        self._ttl_sec = max(30.0, min(900.0, ttl_sec))
        self._lock = threading.Lock()
        self._used_nonces: dict[str, float] = {}

    def issue(self, user_session_id: str, *, now: float | None = None) -> str:
        if not user_session_id or ":" in user_session_id or len(user_session_id) > 128:
            raise ValueError("Invalid user_session_id.")
        ts = int(time.time() if now is None else now)
        nonce = secrets.token_hex(16)
        payload = f"{user_session_id}:{ts}:{nonce}"
        sig = hmac.new(self._key, payload.encode("utf-8"), hashlib.sha256).hexdigest()
        return f"{payload}:{sig}"

    def verify_and_consume(
        self,
        state: str,
        *,
        expected_user_session_id: str,
        now: float | None = None,
    ) -> bool:
        cur = time.time() if now is None else now
        parts = (state or "").split(":")
        if len(parts) != 4:
            return False
        sess_id, ts_str, nonce, provided_sig = parts
        if not hmac.compare_digest(sess_id, expected_user_session_id):
            return False
        try:
            issued_at = int(ts_str)
        except ValueError:
            return False
        if cur - issued_at > self._ttl_sec or issued_at - cur > 30:
            return False
        payload = f"{sess_id}:{ts_str}:{nonce}"
        expected_sig = hmac.new(self._key, payload.encode("utf-8"), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(provided_sig, expected_sig):
            return False
        with self._lock:
            expired = [n for n, exp in self._used_nonces.items() if exp < cur]
            for n in expired:
                self._used_nonces.pop(n, None)
            if nonce in self._used_nonces:
                return False
            self._used_nonces[nonce] = cur + self._ttl_sec
        return True
