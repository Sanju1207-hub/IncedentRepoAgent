import { useState } from "react";
import { Check, Github, LoaderCircle, RotateCcw, ScanSearch } from "lucide-react";
import { parseGithubRepository, scanGithubRepository } from "../lib/githubScanner.js";

const SAMPLE_REPOSITORIES = [
  { label: "SentinelOps-AI", url: "https://github.com/Sanju1207-hub/IncedentRepoAgent" },
];
const SCAN_STEPS = [
  "Fetching repo tree",
  "Parsing imports & symbols",
  "Building dependency graph",
  "Ready",
];

export default function RepositoryScannerBar({ apiRequest, backendConfigured, onScanComplete, repositoryContext }) {
  const [repoUrl, setRepoUrl] = useState(repositoryContext?.repo_url || "");
  const [branch, setBranch] = useState(repositoryContext?.branch || "");
  const [token, setToken] = useState(repositoryContext?.token || "");
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState(-1);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const parsed = parseGithubRepository(repoUrl);

  async function scanRepository() {
    if (!parsed || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    setStep(0);
    let activeStep = 0;
    const progressTimer = setInterval(() => {
      activeStep = Math.min(activeStep + 1, SCAN_STEPS.length - 2);
      setStep((current) => Math.max(current, activeStep));
    }, 1400);
    const request = {
      repo_url: parsed.url,
      branch: branch.trim(),
      token: token.trim() || null,
    };

    try {
      let graph;
      if (!backendConfigured) {
        graph = await scanGithubRepository({
          repoUrl: parsed.url,
          branch: request.branch,
          token: request.token,
          onStep: setStep,
        });
        setNotice("GitHub completed this read-only scan in your browser.");
      } else {
        try {
          graph = await apiRequest("/api/codebase/scan", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(request),
            timeoutMs: 25_000,
          });
          setStep(3);
          setNotice("Repository mapped through the backend.");
        } catch (backendError) {
          const status = backendError.status;
          const canFallback = !status || status === 404 || status >= 500;
          if (!canFallback) throw backendError;
          graph = await scanGithubRepository({
            repoUrl: parsed.url,
            branch: request.branch,
            token: request.token,
            onStep: setStep,
          });
          setNotice("Backend scan unavailable; the public GitHub API completed this scan in your browser.");
        }
      }

      const activeRepo = parseGithubRepository(graph.repo_url || parsed.url);
      const resolvedBranch = graph.branch || request.branch || "main";
      if (!activeRepo || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) {
        throw new Error("The scan response did not contain a valid repository graph.");
      }
      if (graph.truncated) {
        setNotice(`Scan complete with a file limit (${graph.nodes.length} files). Add a read-only token for a larger index.`);
      }
      onScanComplete(graph, {
        repo_url: activeRepo.url,
        repo: activeRepo.slug,
        branch: resolvedBranch,
        token: request.token || "",
      });
      setRepoUrl(activeRepo.url);
      setBranch(resolvedBranch);
      setStep(3);
    } catch (scanError) {
      setStep(-1);
      setError(scanError.message || "Repository scan failed. Check the URL, branch, or token.");
    } finally {
      clearInterval(progressTimer);
      setBusy(false);
    }
  }

  function resetScan() {
    if (busy) return;
    onScanComplete(null, null);
    setRepoUrl("");
    setBranch("");
    setToken("");
    setStep(-1);
    setError("");
    setNotice("");
  }

  return (
    <section aria-label="GitHub repository scanner" className="mb-5 rounded-xl border border-[#2A303C] bg-[#181B22] p-3 sm:p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Github size={16} aria-hidden="true" className="shrink-0 text-[#A2AAB6]" />
        <div className="relative min-w-[220px] flex-1">
          <input
            value={repoUrl}
            onChange={(event) => setRepoUrl(event.target.value)}
            onKeyDown={(event) => { if (event.key === "Enter") scanRepository(); }}
            placeholder="Paste GitHub repo URL (e.g., https://github.com/owner/repo)"
            aria-label="GitHub repository URL"
            autoComplete="url"
            spellCheck="false"
            className="h-10 w-full rounded-md border border-[#2A303C] bg-[#111318] px-3 text-sm text-[#EDF0F4] outline-none placeholder:text-[#737B88] focus:border-[#4C8BF5]"
          />
          {parsed && <Check size={14} aria-hidden="true" className="absolute right-3 top-3 text-[#3FB984]" />}
        </div>
        <details open={advancedOpen} onToggle={(event) => setAdvancedOpen(event.currentTarget.open)} className="relative">
          <summary className="flex h-10 cursor-pointer list-none items-center rounded-md border border-[#2A303C] px-3 text-sm text-[#A2AAB6] transition-colors hover:text-[#EDF0F4]">
            Options
          </summary>
          <div className="absolute right-0 top-12 z-30 grid w-[min(360px,calc(100vw-2rem))] gap-3 rounded-lg border border-[#2A303C] bg-[#181B22] p-3 shadow-xl sm:right-auto sm:left-0">
            <label className="grid gap-1 text-xs text-[#A2AAB6]">
              Branch <span className="text-[10px] text-[#737B88]">Leave blank to use the repository default.</span>
              <input value={branch} onChange={(event) => setBranch(event.target.value)} placeholder="Default branch (for example, main)" className="h-9 rounded-md border border-[#2A303C] bg-[#111318] px-2 font-mono text-xs text-[#EDF0F4] outline-none focus:border-[#4C8BF5]" />
            </label>
            <label className="grid gap-1 text-xs text-[#A2AAB6]">
              Read-only token <span className="text-[10px] text-[#737B88]">Used for private repositories and higher API limits.</span>
              <input type="password" value={token} onChange={(event) => setToken(event.target.value)} autoComplete="off" placeholder="Optional GitHub token" className="h-9 rounded-md border border-[#2A303C] bg-[#111318] px-2 font-mono text-xs text-[#EDF0F4] outline-none focus:border-[#4C8BF5]" />
            </label>
          </div>
        </details>
        <button
          type="button"
          onClick={scanRepository}
          disabled={!parsed || busy}
          className="inline-flex h-10 shrink-0 items-center gap-2 rounded-md bg-[#4C8BF5] px-4 text-sm font-medium text-white transition-colors hover:bg-[#3978E2] disabled:cursor-not-allowed disabled:opacity-45"
        >
          {busy ? <LoaderCircle size={15} className="animate-spin" /> : <ScanSearch size={15} />}
          {busy ? "Scanning…" : "Scan Repo"}
        </button>
        {repositoryContext && (
          <button type="button" onClick={resetScan} aria-label="Clear repository scan" className="grid size-10 shrink-0 place-items-center rounded-md border border-[#2A303C] text-[#A2AAB6] transition-colors hover:text-[#EDF0F4]">
            <RotateCcw size={14} />
          </button>
        )}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="mr-1 text-xs text-[#737B88]">Try a sample:</span>
        {SAMPLE_REPOSITORIES.map((sample) => (
          <button
            key={sample.label}
            type="button"
            onClick={() => { setRepoUrl(sample.url); setError(""); }}
            className="rounded border border-[#2A303C] px-2 py-1 text-xs text-[#A2AAB6] transition-colors hover:border-[#4C8BF5]/60 hover:text-[#EDF0F4]"
          >
            {sample.label}
          </button>
        ))}
        {repositoryContext && <span className="ml-auto font-mono text-xs text-[#3FB984]">Mapped {repositoryContext.repo} · {repositoryContext.branch}</span>}
      </div>

      {busy && (
        <ol aria-label="Repository scan progress" className="mt-3 grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-4">
          {SCAN_STEPS.map((label, index) => (
            <li key={label} aria-current={index === step ? "step" : undefined} className={`flex items-center gap-1.5 ${index <= step ? "text-[#EDF0F4]" : "text-[#737B88]"}`}>
              <span className={`grid size-4 place-items-center rounded-full border text-[9px] ${index < step ? "border-[#3FB984] bg-[#3FB984] text-[#111318]" : index === step ? "border-[#4C8BF5] text-[#4C8BF5]" : "border-[#414956]"}`}>
                {index < step ? <Check size={10} /> : index + 1}
              </span>
              {label}
            </li>
          ))}
        </ol>
      )}
      {notice && !busy && <p role="status" className="mt-2 text-xs text-[#3FB984]">{notice}</p>}
      {error && <div role="alert" className="mt-3 flex items-start justify-between gap-3 rounded-md border border-[#E05D63]/25 bg-[#E05D63]/[0.06] px-3 py-2 text-xs leading-5 text-[#F0A0A3]"><span>{error}</span><button type="button" aria-label="Dismiss scan error" onClick={() => setError("")} className="shrink-0 text-[#F0A0A3]">×</button></div>}
    </section>
  );
}
