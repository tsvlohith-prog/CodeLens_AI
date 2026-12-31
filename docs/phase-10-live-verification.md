# Phase 10 — Controlled Live End-to-End Verification Report

## 1. Scope & Baseline
- **Branch / Baseline HEAD:** `master` at `c88cf0f` (`feat: integrate frontend with CodeLens AI analysis backend`).
- **Sprite:** existing `codelens-agent` (`****13d34a`, `private_access: admins`) — zero new Sprites or connectors created.
- **Connector:** pinned `custom_api` connector `codelens-github-ro` (`****Aoqg`, `api.github.com`, `name_prefix: "codelens-agent"`, `sprite_labels: ["codelens-github:readonly"]`).
- **Approved Repository:** `tsvlohith-eng/test-repo` only.
- **Environment Hygiene:** `backend/.env` remained untouched on disk with `SPRITES_ENABLED=false`. Live settings (`SPRITES_ENABLED=true`, `SPRITES_ALLOWED_REPOS=tsvlohith-eng/test-repo`, `SPRITES_REQUEST_TIMEOUT_SEC=20`, `SPRITES_EXEC_TIMEOUT_MS=25000`, `SPRITES_MAX_OUTPUT_BYTES=65536`, and `SPRITES_TOKEN` loaded into process memory) were scoped strictly to the temporary backend process.

## 2. Preflight & Runtime Findings (10.1–10.3)
- `backend/app/config.py` reads `os.getenv(...)` directly and does not auto-load `backend/.env`.
- `AgentService` / `SpritesExecutionAdapter.run_trusted_agent_task()` do not call `start_sprite()` / `stop_sprite()` automatically; the Phase 10.4 runner explicitly woke `codelens-agent` from `warm` to `running` and stopped it afterward (`warm_stopped`).
- Explicit user approval was recorded before starting any live Sprite or server activity.

## 3. Live API Verification Results (10.4)
All requests ran against temporary local FastAPI (`http://127.0.0.1:8000`) connected to `codelens-agent`:

| Endpoint | Input / Case | HTTP | Cache-Control | Key Verified Result |
| --- | --- | ---: | --- | --- |
| `GET /health` | Health check | `200` | — | `status: "ok"`, `database: "ok"` |
| `GET /api/agent/status` | Live readiness | `200` | `no-store` | `sprites_enabled: true`, `allowlist_configured: true`, `allowed_repos: ["tsvlohith-eng/test-repo"]`, `arbitrary_remote_exec_enabled: false`, `static_analysis_only: true` |
| `GET /api/agent/connectors` | On-demand discovery | `200` | `no-store` | `discovery_available: true`, `connector_configured: true`, `partial_discovery: false`, `provider: "custom_api"`, `id_hint: "****Aoqg"`, `status: "connected"`, `allowed_for_sprite: true` |
| `POST /api/agent/investigate` | `tsvlohith-eng/other-repo` | `403` | `no-store` | `repository_not_allowed` |
| `POST /api/agent/investigate` | `owner: "../evil"` | `422` | — | `validation_error` |
| `POST /api/executions/remote` | Arbitrary code | `503` | — | `executed_submitted_code: false` |
| `POST /api/agent/investigate` | `tsvlohith-eng/test-repo` (`main`, `max_files: 5`, deterministic AI) | `200` | `no-store` | `ok: true`, `static_analysis_only: true`, `executed_repo_code: false`, `tree_truncated: false`, `truncated: false`, `warnings: []`, `ai_provider: "deterministic"`, `ai_is_llm: false` |

Returned AST results (`tsvlohith-eng/test-repo`, `README.md` + `algorithms/` + 3 Python modules):
- `algorithms/search.py`: `parsed_ok: true`, functions `linear_search`, `binary_search`, `0` risky patterns.
- `algorithms/sorting.py`: `parsed_ok: true`, functions `bubble_sort`, `insertion_sort`, `0` risky patterns.
- `main.py`: `parsed_ok: true`, functions `greet`, `calculate_average`, `main`, entry point `L33`, `0` risky patterns.
- `readme_injection_flags: []`.
- Secret check on full JSON response: `leaked_gateway: false`, `leaked_fm2: false`, `leaked_pat: false`.

## 4. Live Browser UI Verification Results (10.4)
Tested on `http://127.0.0.1:5173/#explorer` (temporary Vite server, zero external origins visited):
- Initial state: `Backend connected`, `Approved repositories: tsvlohith-eng/test-repo`, `Agent ready · read-only`.
- Negative UI test (`tsvlohith-eng/other-repo`): displayed `"Repository rejected: it is outside the backend SPRITES_ALLOWED_REPOS allowlist."`.
- Positive UI test (`tsvlohith-eng/test-repo`, AI summary checked): displayed metadata (`Static AST only`, `No code executed`, `Branch: main`), 5-entry file tree (`README.md`, `algorithms`, `algorithms/search.py`, `algorithms/sorting.py`, `main.py`), `main.py` AST details (`Valid Python AST`, `greet`, `calculate_average`, `main`, `L33`, `0` static risk findings), and `Deterministic summary` (`deterministic · codelens-deterministic-v1`).
- No console errors and no forbidden strings (`sprite.internal`, `/v1/gateway/`, `fm2_`, `github_pat_`, `Aoqg`) in visible page text.

## 5. Failure & Negative-Path Coverage (10.5)
- **Live-verified:** unapproved repository (`403 repository_not_allowed`), invalid input (`422 validation_error`), arbitrary remote execution disabled (`503`).
- **Mock-verified (automated unit suites):** connector unavailable (`503 connector_not_configured`), Sprite disabled (`503 sprites_disabled`), upstream request timeout (`504 sprites_request_timeout`), client abort timeout (`504 request_timeout`), malformed JSON / non-JSON / forged schema (`502`), and partial/truncated analysis results (`200` with notices).

## 6. Lifecycle Cleanup & Final Validation (10.6)
- **Sprite stop:** `POST /stop` returned `last_status: "warm_stopped"`; follow-up read-only `GET /v1/sprites/codelens-agent` reported `status: "suspended"` (`elapsed_sec: 164.93`).
- **Local servers:** Both temporary FastAPI (`127.0.0.1:8000`) and Vite (`127.0.0.1:5173`) processes terminated; ports `8000` and `5173` confirmed closed.
- **Backend tests (`unittest discover -s tests -q`):** 70/70 passed (`1.343s`).
- **Frontend tests (`node --test`):** 22/22 passed (`360.6ms`).
- **TypeScript & Vite build (`tsc -b && vite build`):** passed (`988ms`; unchanged Monaco chunk-size warning).
- **`git diff --check`:** passed (clean).
- **Local environment:** `backend/.env` unchanged (`SPRITES_ENABLED=false`).
- **Git hygiene:** zero GitHub writes, zero repository code execution, zero remote pushes. Pre-existing untracked files (``backend/`video.py``, `docs/phase-8-connector-setup.md`) remain untouched and excluded.

## 7. Remaining Notes
- `AgentService` does not auto-wake a stopped Sprite; consider documenting or adding an explicit opt-in lifecycle action before multi-session manual demos.
- `ProjectExplorerPage` keeps `ai_mode_override: "deterministic"` until Phase 6 AI UI settings are wired up.
- Pre-existing transitive `dompurify` advisory under `monaco-editor@0.58.0` remains untouched.
