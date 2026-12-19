# SentinelOps

SentinelOps is an incident investigation and code intelligence workspace. It combines log classification, evidence-linked hypotheses, incident recurrence, organizational memory search, safe repository scanning, an isolated Monaco playground, and a live 3D dependency graph.

The guided incidents `INC-1042`, `INC-1043`, and `INC-1044` are synthetic sandbox records. They are never written to Hindsight. If Hindsight is not configured, memory search remains usable with clearly marked demo records.

## Requirements

- Python 3.10 or newer
- Node.js 20.19 or newer
- Git on `PATH`

## Run locally on Windows

Terminal 1, backend:

```powershell
Set-Location C:\Users\HP\IncedentRepoAgent
py -3.14 -m venv backend\.venv
.\backend\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
Copy-Item backend\.env.example backend\.env
.\backend\.venv\Scripts\python.exe -m uvicorn app.main:app --app-dir backend --reload --host 127.0.0.1 --port 8000
```

Terminal 2, frontend:

```powershell
Set-Location C:\Users\HP\IncedentRepoAgent\frontend
npm.cmd install
npm.cmd run dev -- --host 127.0.0.1
```

Open `http://localhost:5173`.

The Vite development server proxies `/api` to `http://127.0.0.1:8000`. For deployment, set `VITE_API_URL` to the backend origin in Vercel. API calls use same-origin `/api` when the variable is omitted.

## Optional integrations

- `GROQ_API_KEY`: enables Llama 3.3 70B Versatile for incident analysis. Sending pasted logs to Groq requires opting in from the Investigation view.
- `HINDSIGHT_URL` and `HINDSIGHT_API_KEY`: connect the backend to Hindsight. Without it, search uses isolated synthetic examples and reports demo mode.
- `GEMINI_API_KEY`: keeps the existing fixture workflow's Gemini provider available when Groq is not configured.
- `GITHUB_TOKEN` and `GITHUB_REPO`: used only by the legacy verified-patch approval workflow. Repository scanning accepts a GitHub URL and optional read-only token; it does not accept a local filesystem path.
- `FRONTEND_ORIGINS`: comma-separated allowed browser origins. Defaults include the deployed Vercel frontend and local Vite URLs.

The legacy fixture workflow still runs tests in temporary copies and requires human approval before creating a pull request. SentinelOps never merges a pull request automatically.

The playground validates Python with `ast` and JavaScript/TypeScript with a conservative delimiter check. JSX/TSX syntax validation is explicitly reported as unsupported rather than being presented as a verified result.

## Checks

```powershell
Set-Location C:\Users\HP\IncedentRepoAgent
.\backend\.venv\Scripts\python.exe -m pytest backend\app -v
```

```powershell
Set-Location C:\Users\HP\IncedentRepoAgent\frontend
npm.cmd run build
```
