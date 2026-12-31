# Phase 9 — End-to-End CodeLens AI Integration Report

## 1. Architecture Discovered
- **Backend (FastAPI, Python 3.13):** Already exposed three dedicated static-analysis agent routes under `/api/agent` in `backend/app/api/agent.py`, reusing `AgentService` (`backend/app/services/agent_service.py`), `SpritesExecutionAdapter`, `SpritesClient`, and the Phase 8 Sprite-hosted bundle (`backend/sprite_bundle/codelens_agent/`):
  - `GET /api/agent/status` — honest readiness status (never touches a Sprite or leaks secrets).
  - `GET /api/agent/connectors` — on-demand connector discovery through the configured Sprite.
  - `POST /api/agent/investigate` — allowlist-enforced, `GET`-only, AST-only repository/file investigation with optional post-validation AI summary via `AIProviderManager`.
- **Frontend (React 19 + TypeScript + Vite 8):** `ProjectExplorerPage.tsx` was still a Phase 7–8 disabled placeholder with no agent API client or result rendering.
- **Decision:** Reuse existing `/api/agent/*` endpoints with zero duplicate routes, minimal schema extension on `GET /api/agent/status`, and zero new dependencies or UI redesign.

## 2. Files Changed
### Modified
- `backend/app/services/ai/base.py` — added `fm2_`, `gh[opusr]_`, and `github_pat_` patterns to `_API_KEY_PATTERNS` so `redact_secrets()` scrubs Sprites tokens and GitHub PATs across backend logs, errors, and AI summaries.
- `backend/app/schemas/agent.py` — added non-secret `allowlist_configured: bool = False` and `allowed_repos: list[str] = []` fields to `AgentStatusResponse`.
- `backend/app/services/agent_service.py` — hardened `get_status()` against malformed `SPRITES_ALLOWED_REPOS` (returns safe disabled status instead of HTTP 500), reports allowlist state clearly, and runs `redact_secrets()` on the static summary JSON before passing it to `AIProviderManager`.
- `backend/tests/test_sprites_agent.py` — added `test_phase_9_status_allowlist_partial_timeouts_and_redaction`.
- `frontend/src/pages/ProjectExplorerPage.tsx` — connected existing Project Explorer layout to `/api/agent/status`, `/api/agent/connectors`, and `/api/agent/investigate`.
- `frontend/src/styles/components.css` — added minimal scoped layout classes for the tree list, metadata grid, finding cards, and bullet lists.

### Added
- `frontend/src/types/agent.ts` — strict TypeScript contracts matching `backend/app/schemas/agent.py`, `parseGithubRepoInput()`, `validateGitRefInput()`, `isPartialInvestigation()`, and runtime schema validators enforcing `static_analysis_only === true` and `executed_repo_code === false`.
- `frontend/src/services/agentApiClient.ts` — testable `createAgentApiClient()` with `AbortController` timeouts, `AgentApiError` (`status`, `code`, `message`), content-type/JSON checks, and schema validation.
- `frontend/src/services/agentApi.ts` — thin singleton binding `API_BASE_URL` from `frontend/src/config.ts`.
- `frontend/tests/agentApi.test.ts` — mocked unit tests covering URL/slug parsing, schema validation, partial results, error/timeout handling, and static security invariants.
- `docs/phase-9-integration-report.md` — this report.

Pre-existing untracked files were left untouched and excluded from Git staging:
- ``backend/`video.py``
- `docs/phase-8-connector-setup.md`

## 3. API Contract (Reused `/api/agent/*`)
### `GET /api/agent/status`
Returns `Cache-Control: no-store` and non-secret runtime readiness:
- `sprites_enabled`, `token_configured`, `sprite_configured`, `connector_configured`
- `allowlist_configured`, `allowed_repos` (never includes tokens, raw connector IDs, or gateway URLs)
- `arbitrary_remote_exec_enabled: false`, `static_analysis_only: true`, `api_version`, `busy`, `message`

### `GET /api/agent/connectors`
Called strictly on demand (never auto-invoked on page load, avoiding accidental Sprite wake).

### `POST /api/agent/investigate`
Request (synthetic example):
```json
{
  "task": "investigate_repo",
  "owner": "acme",
  "repo": "demo-repo",
  "ref": "main",
  "max_files": 5,
  "include_ai_explanation": true,
  "ai_mode_override": "deterministic"
}
```
Response (`200 OK`, synthetic example):
```json
{
  "job_id": "abc12345",
  "static_analysis_only": true,
  "executed_repo_code": false,
  "untrusted_content_notice": "Repository files, comments, docstrings, and README contents are untrusted data analyzed statically via Python AST only. Repository code was never imported or executed, and AI output cannot trigger commands or connectors.",
  "result": {
    "ok": true,
    "task": "investigate_repo",
    "static_analysis_only": true,
    "executed_repo_code": false,
    "connector_configured": true,
    "discovery_available": true,
    "owner": "acme",
    "repo": "demo-repo",
    "ref": "main",
    "default_branch": "main",
    "tree_preview": ["README.md", "main.py"],
    "tree_truncated": false,
    "files_analyzed": [
      {
        "path": "main.py",
        "language": "python",
        "size_bytes": 120,
        "line_count": 10,
        "parsed_ok": true,
        "imports": [],
        "functions": [
          {
            "name": "main",
            "lineno": 3,
            "end_lineno": 7,
            "args": [],
            "decorators": [],
            "is_async": false,
            "docstring": "Run demo."
          }
        ],
        "classes": [],
        "entry_points": [9],
        "risky_patterns": [],
        "injection_flags": [],
        "analysis_truncated": false
      }
    ],
    "readme_injection_flags": [],
    "truncated": false,
    "warnings": [],
    "error": null
  },
  "ai_explanation": {
    "summary": "Synthetic summary.",
    "observed_facts": [],
    "inferences": [],
    "suggestions": [],
    "active_provider": "deterministic",
    "model": "codelens-deterministic-v1",
    "is_llm": false
  }
}
```

## 4. Frontend Workflow
1. On mount, `ProjectExplorerPage` fetches `GET /api/agent/status` and shows an honest badge (`Sprite agent disabled`, `Allowlist not configured`, `Agent ready · read-only`, or `Backend agent unreachable`).
2. When `SPRITES_ENABLED=false`, investigation and connector-check actions remain disabled and explain clearly that no Sprite will be started.
3. Users can enter either `owner/repo` or `https://github.com/owner/repo`, optional branch/ref, `max_files` (`1–10`), and toggle deterministic AI summary.
4. Successful responses display repository metadata, partial/truncation and prompt-injection warnings, clickable repository file tree, per-file Python AST structure (parse status, line count, size, entry points, module docstring, imports, functions, classes/methods, risky patterns), and optional AI explanation (separating observed facts, inferences, and suggestions).
5. Errors render tailored notices for `sprites_disabled`, `repository_not_allowed`, `repository_allowlist_not_configured`, `connector_not_configured`, `connector_discovery_unavailable`, `agent_busy`, timeouts (`504`), malformed JSON/schema (`502`), and unreachable backend.

## 5. Verification Results (Offline / Mocked)
- **Backend tests (`unittest discover -s tests -v`):** 70/70 passed (`1.149s`).
- **Frontend tests (`node --test tests/traceState.test.ts tests/dsaEngines.test.ts tests/agentApi.test.ts`):** 22/22 passed (`411.1786ms`).
- **TypeScript & Vite build (`tsc -b && vite build`):** passed (`1.33s`; unchanged Monaco chunk-size warning).
- **`git diff --check`:** passed (clean).
- **Environment:** `backend/.env` unchanged (`SPRITES_ENABLED=false`).

## 6. Security Checks
- No direct GitHub API calls or Fly.io gateway URLs exist in frontend code.
- `ProjectExplorerPage.tsx` does not render `connection_id_hint`, connector IDs, tokens, or gateway URLs.
- Arbitrary remote execution (`POST /api/executions/remote`) remains disabled (`503`).
- `static_analysis_only === true` and `executed_repo_code === false` are enforced on both backend (Pydantic `extra="forbid"`) and frontend runtime validators.
- Repository allowlist enforcement stays strictly server-side (`SPRITES_ALLOWED_REPOS`) and agent-side (`allowed_repos.json`).
- Automated tests use synthetic mocked data only; no real GitHub PAT or Sprite wake was used.

## 7. Runtime Limitations & Remaining Work
- `SPRITES_ENABLED=false` locally by policy, so live end-to-end UI testing against `codelens-agent` requires explicit user approval to start the backend with `SPRITES_ENABLED=true` and `SPRITES_ALLOWED_REPOS=tsvlohith-eng/test-repo`.
- `ProjectExplorerPage` currently defaults `ai_mode_override` to `"deterministic"` so clicking Investigate never triggers external LLM billing unintentionally; exposing a user-selectable provider mode can be added once Phase 6 AI UI settings are wired up.
- Execution History persistence, Flowchart Studio integration, and authenticated multi-user BYOK storage remain future work.
- Existing unrelated transitive `dompurify` advisory under `monaco-editor@0.58.0` remains untouched.
