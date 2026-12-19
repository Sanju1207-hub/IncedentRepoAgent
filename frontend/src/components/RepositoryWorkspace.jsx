import { useEffect, useMemo, useState } from "react";
import { Check, Heart, Search, Send, X } from "lucide-react";
import ThreeGraphCanvas from "./3DGraphCanvas.jsx";

const spring = { stiffness: 420, damping: 30 };

function validRepo(value) {
  const trimmed = value.trim();
  if (trimmed.startsWith("https://github.com/")) {
    const parts = trimmed.slice("https://github.com/".length).replace(/\/$/, "").split("/");
    return parts.length >= 2 && parts.every((part) => /^[\w.-]+$/.test(part));
  }
  const parts = trimmed.split("/");
  return parts.length === 2 && parts.every((part) => /^[\w.-]+$/.test(part));
}

export default function RepositoryWorkspace({ apiBase, diff, onQueue }) {
  const [repo, setRepo] = useState("");
  const [branch, setBranch] = useState("");
  const [token, setToken] = useState("");
  const [scan, setScan] = useState(null);
  const [selected, setSelected] = useState(null);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState("idle");
  const [revealed, setRevealed] = useState(false);
  const [solution, setSolution] = useState(null);
  const [history, setHistory] = useState([]);
  const [matches, setMatches] = useState([]);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    fetch(`${apiBase}/api/history`)
      .then((response) => response.ok ? response.json() : { incidents: [] })
      .then((data) => setHistory(data.incidents || []))
      .catch(() => setHistory([]));
  }, [apiBase]);

  const directDependents = useMemo(() => {
    if (!selected || !scan) return [];
    return scan.edges.filter((edge) => edge.target === selected.id).map((edge) => edge.source);
  }, [selected, scan]);

  async function runScan() {
    if (!validRepo(repo) || loading) return;
    setLoading(true);
    setStatus("scanning");
    setScan(null);
    setSelected(null);
    setRevealed(false);
    try {
      const response = await fetch(`${apiBase}/api/scan-repo`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ repo, branch, token }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || "Scan failed.");
      setScan(data);
      setStatus("scanned");
      setTimeout(() => setStatus("idle"), 1800);
      const issueId = data.issues?.[0]?.id;
      if (issueId) {
        const matchResponse = await fetch(`${apiBase}/api/history/matches/${issueId}`);
        if (matchResponse.ok) setMatches((await matchResponse.json()).matches || []);
      }
    } catch (error) {
      setStatus("idle");
      alert(error.message);
    } finally {
      setLoading(false);
    }
  }

  async function reveal() {
    const issueId = scan?.issues?.[0]?.id;
    if (!issueId) return;
    setRevealed(true);
    const response = await fetch(`${apiBase}/api/solution/reveal`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ issueId }),
    });
    if (response.ok) setSolution(await response.json());
  }

  function queueFix() {
    onQueue?.(solution?.file || selected?.path || "repository fix");
  }

  return (
    <section className="border-t border-[#27272A] bg-[#09090B]">
      <div className="grid border-b border-[#27272A] lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex min-h-14 flex-wrap items-center gap-2 px-4 py-2">
          <Search size={15} className="text-zinc-500" />
          <div className="relative min-w-56 flex-1">
            <input
              value={repo}
              onChange={(event) => setRepo(event.target.value)}
              placeholder="github.com/owner/repository"
              className="h-9 w-full rounded-md border border-zinc-800 bg-[#111114] px-3 pr-8 font-mono text-xs text-zinc-200 outline-none focus:border-zinc-600"
            />
            {validRepo(repo) && <Check size={14} className="absolute right-3 top-[13px] text-emerald-500" />}
          </div>
          <input
            value={branch}
            onChange={(event) => setBranch(event.target.value)}
            placeholder="Branch"
            className="h-9 w-28 rounded-md border border-zinc-800 bg-[#111114] px-3 text-xs text-zinc-200 outline-none focus:border-zinc-600"
          />
          <input
            type="password"
            value={token}
            onChange={(event) => setToken(event.target.value)}
            placeholder="Read-only token"
            className="h-9 w-36 rounded-md border border-zinc-800 bg-[#111114] px-3 text-xs text-zinc-200 outline-none focus:border-zinc-600"
          />
          <button
            type="button"
            onClick={runScan}
            disabled={!validRepo(repo) || loading}
            className="h-9 rounded-md border border-zinc-300 bg-zinc-100 px-3 text-xs font-semibold text-zinc-950 transition active:scale-[0.96] disabled:opacity-40"
          >
            {status === "scanning" ? "Scanning..." : status === "scanned" ? "Scanned ✓" : "Scan repository"}
          </button>
        </div>
        <div className="hidden items-center justify-between border-l border-[#27272A] px-4 lg:flex">
          <span className="text-[11px] text-zinc-500">Files mapped</span>
          <span className="font-mono text-sm text-zinc-200">{scan?.filesMapped ?? "--"}</span>
        </div>
      </div>

      <div className="grid min-h-[440px] lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="relative min-h-[440px] border-r border-[#27272A]">
          {loading ? (
            <div className="absolute inset-0 z-10 bg-[linear-gradient(110deg,#111114_30%,#1d1d21_45%,#111114_60%)] bg-[length:200%_100%] animate-[shimmer_1.5s_linear_infinite]" />
          ) : scan ? (
            <ThreeGraphCanvas nodes={scan.nodes} edges={scan.edges} selected={selected} onSelect={setSelected} />
          ) : (
            <div className="grid h-full place-items-center text-center">
              <div>
                <p className="text-sm font-medium text-zinc-300">No repository mapped</p>
                <p className="mt-1 text-[11px] text-zinc-500">Scan a repository to build the dependency universe.</p>
              </div>
            </div>
          )}
          {scan && (
            <div className="absolute bottom-3 left-3 rounded border border-zinc-800 bg-[#111114]/95 px-3 py-2 text-[10px] text-zinc-400 backdrop-blur">
              {scan.filesMapped} files · {scan.bugs} bugs detected
            </div>
          )}
        </div>

        <aside className="bg-[#111114]">
          <div className="border-b border-[#27272A] px-4 py-3">
            <p className="text-[10px] uppercase tracking-[0.12em] text-zinc-500">File impact</p>
            <p className="mt-2 truncate font-mono text-xs text-zinc-200">{selected?.path || "Select a planet"}</p>
          </div>
          {selected ? (
            <div className="p-4">
              <div className="mb-5 flex items-end justify-between">
                <span className="text-[11px] text-zinc-500">Impact score</span>
                <span className="font-mono text-2xl text-zinc-100">{selected.impact}%</span>
              </div>
              <p className="text-[10px] uppercase tracking-[0.12em] text-zinc-500">Direct dependents</p>
              <div className="mt-2 space-y-1">
                {directDependents.slice(0, 4).map((path) => (
                  <p key={path} className="truncate font-mono text-[10px] text-zinc-400">{path}</p>
                ))}
                {directDependents.length === 0 && <p className="text-[11px] text-zinc-600">No direct dependents</p>}
              </div>
              <button
                type="button"
                onClick={() => setRevealed(false)}
                className="mt-5 h-9 w-full rounded-md border border-zinc-700 text-xs text-zinc-300"
              >
                Try your own fix
              </button>
            </div>
          ) : (
            <div className="p-4 text-[11px] leading-5 text-zinc-500">
              Hover or select a planet to inspect its blast radius.
            </div>
          )}
        </aside>
      </div>

      {scan && (
        <div className="grid border-t border-[#27272A] lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="border-r border-[#27272A] p-4">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-xs font-semibold text-zinc-200">Before and after</h3>
              {!revealed ? (
                <button onClick={reveal} className="h-8 rounded-md border border-amber-800 bg-amber-950/30 px-3 text-[11px] text-amber-200">
                  Reveal exact solution
                </button>
              ) : (
                <button onClick={queueFix} className="h-8 rounded-md border border-zinc-700 px-3 text-[11px] text-zinc-200">
                  Queue fix
                </button>
              )}
            </div>
            {revealed && solution ? (
              <div className="grid gap-3 md:grid-cols-2">
                <pre className="min-h-24 rounded border border-zinc-800 bg-[#0A0A0B] p-3 text-[11px] leading-5 text-red-200">{solution.before}</pre>
                <pre className="min-h-24 rounded border border-emerald-900/60 bg-emerald-950/10 p-3 text-[11px] leading-5 text-emerald-200">{solution.after}</pre>
              </div>
            ) : (
              <div className="rounded border border-zinc-800 bg-[#111114] p-4">
                <p className="text-[11px] text-zinc-400">Reason from the failing code and trace first.</p>
                <textarea className="mt-3 h-20 w-full resize-none rounded border border-zinc-800 bg-[#0A0A0B] p-3 text-xs text-zinc-300" placeholder="Write a hypothesis..." />
              </div>
            )}
          </div>
          <aside className="p-4">
            <h3 className="text-xs font-semibold text-zinc-200">Similar past issues</h3>
            <div className="mt-3 space-y-2">
              {(matches.length ? matches : history).slice(0, 3).map((item) => (
                <div key={item.id} className="rounded border border-zinc-800 p-3">
                  <div className="flex justify-between gap-2">
                    <span className="text-[11px] text-zinc-300">{item.version || item.id}</span>
                    <span className="font-mono text-[10px] text-emerald-400">{item.match ?? 62}%</span>
                  </div>
                  <p className="mt-1 text-[10px] leading-4 text-zinc-500">{item.summary}</p>
                  <div className="mt-2 h-1 overflow-hidden rounded bg-zinc-800">
                    <div className="h-full bg-emerald-500" style={{ width: `${item.match ?? 62}%` }} />
                  </div>
                  <button
                    onClick={() => { setSaved(true); setSolution({ file: item.affected_files?.[0], before: item.root_cause, after: item.solution }); setRevealed(true); }}
                    className="mt-2 inline-flex items-center gap-1 text-[10px] text-zinc-400"
                  >
                    <Heart size={11} fill={saved ? "currentColor" : "none"} />
                    Save to playbook
                  </button>
                </div>
              ))}
            </div>
          </aside>
        </div>
      )}
    </section>
  );
}
