# Phase 13 — GitHub Authentication Architecture (GitHub App OAuth + PKCE)

## Recommendation: GitHub App User-to-Server OAuth with PKCE (`S256`)
Compared to classic OAuth Apps, a **GitHub App** provides:
- Fine-grained, repository-level read permissions (`Contents: Read-only`, `Metadata: Read-only`).
- Short-lived, expiring user access tokens (8-hour default) instead of indefinite `repo`-scoped tokens.
- Per-user installation selection so users choose exactly which private repositories CodeLens AI may inspect.
- Zero reuse of the demo `codelens-github-ro` PAT (`tsvlohith-eng/test-repo`).

## Implemented Foundation (Offline)
- [github_oauth.py](file:///c:/Users/T%20S%20V%20LOHITH/workers-AGENTS/anti%20gravity/agent%201/CodeLens_AI/backend/app/services/auth/github_oauth.py):
  - `get_github_auth_status()` exposed at `GET /api/agent/auth/status` (`configured: false`, `live_login_enabled: false`, `frontend_token_storage: false`, `uses_demo_pat: false`).
  - `generate_pkce_pair()` implementing RFC 7636 `S256` PKCE.
  - `OAuthStateManager` implementing HMAC-SHA256 signed, expiring, user-bound, single-use `state` tokens (replay protected).

## Security Controls Required Before Enabling Live Login
1. Register a dedicated GitHub App with `Contents: Read-only` and `Metadata: Read-only`, zero write permissions, and exact callback URL.
2. Configure backend-only environment variables (never committed, never in frontend):
   - `GITHUB_APP_CLIENT_ID`
   - `GITHUB_APP_CLIENT_SECRET`
   - `GITHUB_OAUTH_REDIRECT_URI`
   - `OAUTH_STATE_SIGNING_SECRET`
   - Encryption key for server-side token storage (e.g. Fernet/AES-GCM with rotation).
3. Use `HttpOnly; Secure; SameSite=Lax` server-side session cookies — **zero GitHub tokens in `localStorage`, `sessionStorage`, URLs, logs, or API responses**.
4. Enforce per-user repository access checks and user-scoped history tables so User A cannot read User B's repositories or investigations.
5. Expose `POST /api/agent/auth/disconnect` to revoke GitHub grants and purge server-side encrypted tokens immediately.

## Current Status
- Architecture and security primitives are implemented and unit-tested offline.
- Live OAuth login is intentionally **disabled** until GitHub App registration, HTTPS callback setup, and encrypted per-user session DB migrations are completed.
- Arbitrary **public** GitHub repositories already work without login via `POST /api/agent/investigate/public`.
