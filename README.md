# Patchline

Patchline is an incident workspace for the `orders-api` fixture. It streams a crash investigation, runs pytest before and after a candidate change, writes a postmortem, and waits for human approval before preparing a pull request.

The null-coupon scenario proposes a null-safe hotfix. The pricing-corruption scenario recommends a rollback. Both scenarios run in temporary copies, so the planted faults in `backend/app/demo_service.py` stay available for the next run.

## Requirements

- Python 3.10 or newer
- Node.js 20.19 or newer
- Git on `PATH`

## Run on Windows

Terminal 1, backend:

```powershell
Set-Location C:\Users\msanj\OneDrive\Desktop\patchline\backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
Copy-Item .env.example .env
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

Terminal 2, frontend:

```powershell
Set-Location C:\Users\msanj\OneDrive\Desktop\patchline\frontend
npm install
npm run dev -- --host 127.0.0.1
```

Open `http://localhost:5173`.

For deployment, set the frontend `VITE_API_URL` environment variable to the backend API origin.

Local analysis works without credentials. Add `GEMINI_API_KEY` to `backend/.env` and enable Gemini in the header to use Gemini 2.5 Flash. A Gemini request without a key returns an error that points to that file.

Without both `GITHUB_TOKEN` and `GITHUB_REPO`, approval saves the verified patch under `incidents/` and does not contact GitHub. With both configured, approval creates a branch and pull request. Patchline never merges a pull request.

## Checks

```powershell
Set-Location C:\Users\msanj\OneDrive\Desktop\patchline\backend
python -m py_compile app\__init__.py app\agent.py app\config.py app\demo_service.py app\github_client.py app\main.py app\models.py app\test_demo_service.py app\test_github_client.py app\test_verifier.py app\verifier.py
python -m pytest -v
```

```powershell
Set-Location C:\Users\msanj\OneDrive\Desktop\patchline\frontend
npm run build
```
