# Phase 7.9 Security & Verification Checkpoint

> **Security Notice:** Never place real tokens, PATs, API keys, authorization headers, raw credential-bearing URLs, or personal/private configuration values in source code, chat messages, documentation, or committed files. Store local runtime secrets only in Git-ignored `backend/.env`, and enter GitHub PATs directly into the Fly.io Connectors dashboard.

## 1. Phase 7.9.1–7.9.4 Summary

| Phase | Scope | Result |
| --- | --- | --- |
| **7.9.1** | Read-only Fly.io Connectors dashboard inspection | Confirmed **Add Custom API connector** (`?type=custom_api`) supports `https://api.github.com` with `Header` + `Bearer` authentication and deny-by-default `Sprite access` (`Name prefix` + `Labels`). Confirmed GitHub OAuth setup shows no scope text on Fly.io's screen. |
| **7.9.2** | Read-only control-plane connector metadata check | Returned HTTP `200` with `0` configured connections (`[]`); stopped at preconditions gate because no real test repository slug or connector existed. |
| **7.9.2A / 7.9.2B** | Offline readiness check & verification-script safety audit | Audited earlier draft scripts; replaced unconditional `enabled=True` / `stop_sprite()` patterns with explicit approval flags, pre-start identity/state checks, non-masking cleanup handling, and bounded redaction. |
| **7.9.3** | Offline Stage 1 verification script + mocked unit tests | Added `backend/scripts/verify_sprites_connections.py` and `backend/tests/test_verify_sprites_connections.py` (`68/68` backend tests passed). Script was **not** executed live. |
| **7.9.4** | Final review, documentation, validation, and local commit | Documented checkpoint and committed strictly the three Phase 7.9 files. |

## 2. Repository Allowlist Enforcement (Baseline `79fb56b`)

- **Backend (`backend/app/config.py`, `backend/app/services/agent_service.py`):**
  - `SPRITES_ALLOWED_REPOS` accepts exact comma-separated `owner/repo` entries only; wildcards (`*`), traversal (`..`), extra slashes, and invalid characters fail closed with `ValueError` (HTTP `500`, `invalid_sprites_config`).
  - Missing or empty `SPRITES_ALLOWED_REPOS` fails closed with HTTP `403` (`repository_allowlist_not_configured`).
  - Non-approved repositories fail closed with HTTP `403` (`repository_not_allowed`).
  - Both `AgentService.investigate()` and `AgentService._execute_agent_task()` enforce the allowlist before acquiring the concurrency semaphore or dispatching any Sprite call.
- **Sprite Agent (`backend/sprite_bundle/codelens_agent/validators.py`, `agent.py`):**
  - `validate_repo_allowlist()` rejects `None` and empty allowlists for investigation tasks (`investigate_repo`, `inspect_file`) while keeping `discover_connectors` usable without a repository allowlist.
  - `agent.py:main()` loads trusted allowlist config exclusively from `Path(__file__).parent / "allowed_repos.json"` using `os.lstat()` symlink rejection, `O_NOFOLLOW`, `fstat()` regular-file + `(st_dev, st_ino)` identity verification, an `8,192`-byte size cap, and exact schema validation (`{"allowed_repos": ["<owner>/<repo>"]}`).
  - Untrusted `task.json` payloads cannot supply or override `allowed_repos`.
  - `_gateway_get_json()` enforces exact repository URL prefix matching (`== prefix`, `prefix + "/"`, or `prefix + "?"`) to prevent prefix confusion and off-repo access.
  - Gateway URL validation (`validate_discovered_gateway_url()`) remains strictly **HTTPS-only**.

## 3. Connector Discovery Design

- Runs `["sprite-env", "connectors", "list"]` with `shell=False` (`shutil.which("sprite-env")` first, fallback only to verified executable `/.sprite/bin/sprite-env`).
- Reads stdout/stderr via concurrent bounded threads (`MAX_DISCOVERY_BYTES = 524,288`, `MAX_STDERR_BYTES = 2,048`) to handle large provider catalogs inside the Sprite VM without relying on `/exec`'s `65,536`-byte output cap.
- Explicitly flags `output_truncated`, `truncated_json`, and `catalog_limit_reached` instead of silently parsing partial JSON.
- Separates `connections`, `restricted`, and `available`, extracting only safe provider identifiers (`^[a-z0-9][a-z0-9._\-]{0,47}$`) from `available`.
- Scrubs discovery outputs through `_scrub_output_strings()`, redacting `fm2_` tokens, provider tokens, `Bearer` strings, sensitive keys, and gateway URLs.
- Keeps `gateway_base_url` strictly in `InternalConnectorHandle` (`repr=False`), never exposed to API responses or logs.

## 4. Fine-Grained GitHub PAT Requirements (Option A)

Preferred over classic GitHub OAuth (`repo` scope is read/write with no read-only variant):

1. Create one **public**, non-sensitive test repository (`<owner>/<repo>`) containing inert Python files (e.g., `README.md`, `main.py`, nested directory like `algorithms/`), zero secrets or private data.
2. Create one **fine-grained Personal Access Token (PAT)** in GitHub Developer Settings:
   - **Expiration:** short-lived (e.g., `7 days`).
   - **Repository access:** `Only select repositories` → select only the test repository.
   - **Repository permissions:**
     - `Contents`: **Read-only**
     - `Metadata`: **Read-only**
     - All other permissions: **No access**
3. Enter the PAT directly into the Fly.io Custom API connector form (never into chat, source code, or `.env`).

## 5. Fly.io Custom API Connector Setup & Sprite Restrictions

1. On Sprite `codelens-agent`, add a unique label used nowhere else (e.g., `codelens-github:readonly`).
2. In Fly.io dashboard (`Connectors → Add connector → Connect another API`):
   - **Base API URL:** `https://api.github.com`
   - **Connection name:** `codelens-github-ro`
   - **Authentication method:** `Header`
   - **Header prefix:** `Bearer`
   - **Access token:** the fine-grained read-only GitHub PAT
   - **Test URL (optional):** `https://api.github.com/repos/<owner>/<repo>` (sends one `GET` check)
   - **Sprite access (deny-by-default; both conditions required when both are set):**
     - **Name prefix:** `codelens-agent`
     - **Labels:** `codelens-github:readonly`
3. After saving, inspect whether post-creation settings expose `allowed_endpoints`, blocked endpoints, or HTTP-method rules (not visible on the creation form).

## 6. Stage 1 Verification Command (Control-Plane Only)

After completing manual setup and with explicit approval to send one read-only control-plane request (zero Sprite wake):

```powershell
.\backend\.venv\Scripts\python.exe backend\scripts\verify_sprites_connections.py --approve-read-only
```

Safeguards enforced by `backend/scripts/verify_sprites_connections.py`:
- Zero network calls without `--approve-read-only` (exit code `2`; ignores any approval-like env var in `.env`).
- Reads `backend/.env` strictly in memory; requires `SPRITES_ENABLED=false` (rejects `true`), `SPRITES_API_VERSION=2026-12-01`, non-empty `SPRITES_TOKEN`, and clean HTTPS origin.
- Transport guard allows only `GET <api_base_url>/v1/oauth/connections` (no query, fragment, userinfo, or body) with a strict `15.0`-second timeout.
- Output includes only `ok`, `http_status`, `connection_count`, and per-connection `id_hint`, `provider`, redacted `name`, `auth_kind`, `status`, sanitized `keys_present`, and sanitized `access_policy`.
- Redacts `SPRITES_TOKEN`, raw connection IDs, `fm2_` tokens, GitHub tokens, `Bearer` headers, credential-bearing URLs, and gateway URLs.

## 7. Stage 2 Discovery Requirements & Approval Safeguards

Any future live Sprite discovery probe (not implemented or approved in Phase 7.9) must:
- Keep `backend/.env` untouched (`SPRITES_ENABLED=false`).
- Require explicit separate approval flags for read-only inspection, Sprite startup (lifecycle), and stopping a probe-started Sprite.
- Check exact target Sprite name (`codelens-agent`), identity, and `private_access == "admins"` before any lifecycle call.
- Record whether the Sprite was already running before the probe; **never** stop a Sprite that was already running.
- Run only `discover_connectors` (zero repository code execution, zero gateway requests, zero investigation tasks) under a strict wall-clock deadline (`<= 45s`, well below the 5-minute continuous-runtime limit).
- Report cleanup failures separately without masking the original probe result or exception.
- Scrub all output through secret/gateway/`fm2_` redactors.

## 8. Known Limitations

- **No live connector is currently configured or verified** (`0` connections as of Phase 7.9.2).
- **Remote Sprite bundle remains the Phase 7.5.2 copy**; Phase 7.7/7.8 security updates and `allowed_repos.json` have not yet been uploaded to `codelens-agent`.
- **Custom API connector `provider` identifier remains unverified** (`connector_discovery.py` currently matches `provider == "github"` strictly; if Fly.io emits `"custom_api"` or the connection name, a minimal pinned match patch will be needed after Stage 2 observation).
- **Gateway HTTPS compatibility remains unverified** (`docs.fly.io` describes `http://sprite.internal/v1/gateway/...` on Sprites 2, while `validate_discovered_gateway_url()` intentionally enforces `https://` until a live connected gateway entry is inspected).
- **No repository investigation has been tested against a live connector.**
- **Additional unverified live contracts:** exec kill identifier (`ref` vs `session_id`), cold-stop option (`POST /stop` yields `warm_stopped`), and post-creation `allowed_endpoints` / method-restriction UI.
