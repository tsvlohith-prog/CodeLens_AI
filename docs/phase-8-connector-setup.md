# Phase 8 — Manual GitHub & Fly.io Connector Setup Guide

> **Security Rule:** Never paste a GitHub PAT, API key, or token into chat, source code, committed files, or `backend/.env`. Enter the GitHub PAT **only** inside the Fly.io Connectors dashboard. Keep `SPRITES_ENABLED=false` until later live stages are explicitly approved.

## Current Verified Checkpoint (Phase 8.3)

- **Baseline commit:** `a90bee150254090aaee9daf3f083c0e07eb35f57` (`master`)
- **Stage 1 check executed:** `backend\scripts\verify_sprites_connections.py --approve-read-only`
- **Observed result:** HTTP `200`, `connection_count: 0`, `connections: []`
- **Status:** Waiting for manual GitHub test repository, fine-grained read-only PAT, and Fly.io Custom API connector setup.

---

## 1. GitHub Manual Setup

### 1.1 Create One Public Test Repository
Create a **public**, non-sensitive repository (`<owner>/<repo>`) containing only inert Python code for static-analysis testing (zero secrets, personal files, or production code):

```text
<repo>/
├── README.md              # Describes inert static-analysis test purpose
├── main.py                # Simple functions/class and `if __name__ == "__main__":`
└── algorithms/
    ├── search.py          # Pure Python search example
    └── sorting.py         # Pure Python sorting example
```

### 1.2 Create One Fine-Grained Read-Only PAT
In GitHub: `Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token`.

- **Expiration:** short-lived (e.g., `7 days`).
- **Repository access:** `Only select repositories` → select **only** `<owner>/<repo>`.
- **Repository permissions:**
  - `Contents`: **Read-only**
  - `Metadata`: **Read-only**
  - **All other permissions:** `No access`
- Copy the PAT directly into Fly.io in Step 2.2 below (never store it in project files or chat).

---

## 2. Fly.io Manual Setup

### 2.1 Label `codelens-agent`
1. Open your Fly.io dashboard → `Sprites` → `codelens-agent`.
2. Add a unique label used on **no other Sprite**:
   - **`codelens-github:readonly`**

### 2.2 Create Custom API Connector
Open `Connectors → Add connector → Connect another API` (`?type=custom_api`):

- **Base API URL:** `https://api.github.com`
- **Connection name:** `codelens-github-ro`
- **Authentication method:** `Header`
- **Header prefix:** `Bearer`
- **Access token:** paste the fine-grained read-only GitHub PAT
- **Test URL (optional):** `https://api.github.com/repos/<owner>/<repo>` → click `Test connection` (sends one `GET` check)
- **Sprite access** *(deny-by-default; both conditions apply when both are set)*:
  - **Name prefix:** `codelens-agent`
  - **Labels:** `codelens-github:readonly`

After saving, check whether the post-creation page shows any `allowed_endpoints`, blocked-endpoint, or HTTP-method options (do not change unrelated settings).

---

## 3. Resume Phase 8.3 After Manual Setup

Reply with:
1. Your public test repository slug (`<owner>/<repo>` — **never** the PAT).
2. Confirmation that the fine-grained read-only PAT and `codelens-github-ro` connector are configured and scoped to `codelens-agent` + `codelens-github:readonly`.
3. Explicit approval to re-run Stage 1:

```powershell
.\backend\.venv\Scripts\python.exe backend\scripts\verify_sprites_connections.py --approve-read-only
```

*(Note: `verify_sprites_connections.py` makes zero network calls without `--approve-read-only`, permits only `GET /v1/oauth/connections` with a 15-second timeout, never wakes a Sprite, and redacts all credentials and gateway URLs.)*

---

## 4. Security Reminders

- Do **not** enable `SPRITES_ENABLED` in `backend/.env`.
- Do **not** commit or push credentials.
- Do **not** use classic GitHub OAuth `repo` scope (it grants read/write access with no read-only option).
- Revoke the PAT and delete the Fly.io connector promptly once testing is finished.
