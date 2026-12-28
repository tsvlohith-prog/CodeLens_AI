# CodeLens AI

Minimal **Phase 1** starter skeleton for **CodeLens AI** — an AI-powered code execution, debugging, and visualization platform.

## Project Structure

```text
CodeLens_AI/
├── frontend/               # React + TypeScript + Vite (Monaco Editor slot ready)
│   ├── .env.example        # Public API URL template (never put secrets here)
│   ├── package.json
│   └── src/
│       ├── components/     # EditorPanel placeholder & StatusBadge
│       ├── services/api.ts # Typed /health request helper
│       ├── config.ts       # Reads VITE_API_URL
│       └── App.tsx
├── backend/                # FastAPI + Uvicorn + built-in sqlite3
│   ├── .env.example        # Backend env template (for future API keys)
│   ├── requirements.txt
│   └── app/
│       ├── config.py       # Env-based settings
│       ├── db.py           # Built-in sqlite3 setup & health check
│       └── main.py         # FastAPI app, CORS, GET /health
├── .gitignore
└── README.md
```

## Security Notes

- Keep all API keys strictly in `backend/.env` (never in `frontend/`).
- `.env` and `backend/.venv` are ignored by Git via `.gitignore`.
- Local SQLite database files (`backend/data/`, `*.db`) are also ignored by Git.

## How to Run Locally (Windows PowerShell)

### 1. Start the Backend

Open a terminal inside `CodeLens_AI`:

```powershell
cd backend
.\.venv\Scripts\uvicorn.exe app.main:app --host 127.0.0.1 --port 8000 --reload
```

Health check URL: `http://127.0.0.1:8000/health`

*(Optional setup if recreating the virtual environment: `python3.13 -m venv backend\.venv` then `backend\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt`.)*

### 2. Start the Frontend

Open a second terminal inside `CodeLens_AI`:

```powershell
cd frontend
npm run dev
```

Frontend URL: `http://127.0.0.1:5173`

To customize the backend URL, copy `frontend/.env.example` to `frontend/.env` and update `VITE_API_URL`.

### 3. Optional Checks

```powershell
cd frontend
npm run typecheck
npm run build
```

## Phase 1 Scope

Included:
- React + TypeScript + Vite starter page with a placeholder slot for Monaco Editor.
- FastAPI + Uvicorn backend with `GET /health`.
- Built-in `sqlite3` initialization and health check.
- Live frontend ↔ backend health-check status display.

Deferred to later phases:
- Monaco Editor package, Fly.io Sprites execution, step tracing, SVG visualizations, Gemini/backup AI providers, and GitHub Sprites Connector.
