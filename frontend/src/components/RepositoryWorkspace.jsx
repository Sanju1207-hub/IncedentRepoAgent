import { useEffect, useMemo, useState } from "react";
import { Check, Heart, Search, X } from "lucide-react";
import ThreeGraphCanvas from "./LazyGraphCanvas.jsx";

const SOURCE_EXTENSIONS = [".py", ".js", ".jsx", ".ts", ".tsx"];

function parseRepo(value) {
  const input = value.trim();
  let path = input;
  if (/^https:\/\/github\.com\//i.test(input)) {
    const url = new URL(input);
    path = url.pathname;
  } else if (/^[\w.-]+\/[\w.-]+(?:\/|$)/.test(input)) {
    path = input;
  } else {
    return null;
  }

  const segments = path
    .trim()
    .replace(/\/+$/, "")
    .replace(/\.git$/i, "")
    .split("/")
    .filter(Boolean);
  if (segments.length !== 2 || !segments.every((part) => /^[\w.-]+$/.test(part))) return null;
  return { owner: segments[0], name: segments[1], slug: `${segments[0]}/${segments[1]}` };
}

function validRepo(value) {
  return parseRepo(value) !== null;
}

function githubHeaders(token) {
  return {
    Accept: "application/vnd.github+json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

async function githubJson(url, token) {
  const response = await fetch(url, { headers: githubHeaders(token) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const rateLimited = response.status === 403
      && (response.headers.get("x-ratelimit-remaining") === "0" || /rate limit/i.test(data.message || ""));
    if (rateLimited) {
      throw new Error("GitHub API rate limit reached. Add a read-only token or try again later.");
    }
    if (response.status === 404) {
      throw new Error("Repository not found or private — add a read-only token and check the URL.");
    }
    if (response.status === 401) {
      throw new Error("GitHub rejected the read-only token. Check it and try again.");
    }
    throw new Error(data.message || `GitHub returned HTTP ${response.status}.`);
  }
  return data;
}

function normalizeImportPath(importPath, sourcePath) {
  if (!importPath.startsWith(".")) return null;
  const parent = sourcePath.split("/").slice(0, -1);
  const parts = [...parent, ...importPath.split("/")];
  const normalized = [];
  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") normalized.pop();
    else normalized.push(part);
  }
  return normalized.join("/");
}

function importsFor(source, path) {
  const found = new Set();
  if (path.endsWith(".py")) {
    for (const match of source.matchAll(/^\s*from\s+(\.*[\w.]*)\s+import\s+/gm)) {
      const relative = match[1].match(/^(\.+)(.*)$/);
      if (relative) {
        const parent = path.split("/").slice(0, -1);
        for (let level = 1; level < relative[1].length; level += 1) parent.pop();
        found.add([...parent, ...relative[2].split(".").filter(Boolean)].join("/"));
      } else {
        found.add(match[1].replace(/\./g, "/"));
      }
    }
    for (const match of source.matchAll(/^\s*import\s+([\w., ]+)/gm)) {
      for (const item of match[1].split(",")) found.add(item.trim().split(/\s+as\s+/)[0].replace(/\./g, "/"));
    }
  } else {
    for (const match of source.matchAll(/\b(?:from|export\s+[^;]*?\s+from)\s*['"]([^'"]+)['"]/g)) found.add(match[1]);
    for (const match of source.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]/g)) found.add(match[1]);
    for (const match of source.matchAll(/\bimport\s+['"]([^'"]+)['"]/g)) found.add(match[1]);
  }
  return [...found];
}

function buildFallbackEdges(sourceByPath) {
  const paths = Object.keys(sourceByPath);
  const pathSet = new Set(paths);
  const edges = new Map();
  for (const [sourcePath, content] of Object.entries(sourceByPath)) {
    for (let target of importsFor(content, sourcePath)) {
      if (!sourcePath.endsWith(".py")) {
        target = normalizeImportPath(target, sourcePath);
        if (!target) continue;
      } else if (target.startsWith(".")) {
        target = normalizeImportPath(target, sourcePath);
      }

      const candidates = [
        target,
        ...SOURCE_EXTENSIONS.map((extension) => `${target}${extension}`),
        ...SOURCE_EXTENSIONS.map((extension) => `${target}/index${extension}`),
        `${target}/__init__.py`,
      ];
      const match = candidates.find((candidate) => pathSet.has(candidate))
        || paths.find((path) => path.startsWith(`${target}/`) && path.endsWith(".py"));
      if (match && match !== sourcePath) edges.set(`${sourcePath}->${match}`, { source: sourcePath, target: match });
    }
  }
  return [...edges.values()];
}

function makeFallbackIssues(sourceByPath) {
  const issues = [];
  for (const [path, content] of Object.entries(sourceByPath)) {
    const patterns = [
      {
        regex: /(\b[A-Za-z_$][\w$]*)\.upper\(\)/,
        type: "Possible null dereference",
        errorType: "AttributeError",
        fix: (match) => `(${match[1]} || "").upper()`,
        explanation: "This value is used as a string without a visible null guard.",
      },
      {
        regex: /\breturn\s+price\s*\*\s*10\b/,
        type: "Unexpected price multiplier",
        errorType: "AssertionError",
        fix: () => "return price",
        explanation: "The tenfold multiplier may inflate the returned price.",
      },
    ];
    for (const pattern of patterns) {
      const match = content.match(pattern.regex);
      if (!match) continue;
      const before = match[0];
      const after = pattern.fix(match);
      issues.push({
        id: `ISSUE-${issues.length + 1}`,
        title: `${pattern.type} in ${path.split("/").pop()}`,
        file: path,
        severity: "medium",
        stack_trace: `Static pattern: ${before}`,
        error_type: pattern.errorType,
        before,
        after,
        rootCause: pattern.explanation,
      });
    }
  }
  return issues;
}

async function scanGitHub(repo, requestedBranch, token, metadata) {
  const base = `https://api.github.com/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}`;
  const repository = metadata || await githubJson(base, token);
  const branch = requestedBranch.trim() || repository.default_branch;
  if (!branch) throw new Error("GitHub did not report a default branch for this repository.");

  let tree;
  try {
    tree = await githubJson(`${base}/git/trees/${encodeURIComponent(branch)}?recursive=1`, token);
  } catch (error) {
    if (/Repository not found or private/.test(error.message)) {
      throw new Error(`Branch "${branch}" was not found. Check the branch name.`);
    }
    throw error;
  }
  const sourceEntries = (tree.tree || [])
    .filter((entry) => entry.type === "blob" && SOURCE_EXTENSIONS.includes(entry.path.slice(entry.path.lastIndexOf("."))))
    .filter((entry) => (entry.size ?? 0) <= 300_000)
    .slice(0, 120);
  if (!sourceEntries.length) throw new Error("No Python or JavaScript/TypeScript source files were found on this branch.");

  const sourceByPath = {};
  for (let offset = 0; offset < sourceEntries.length; offset += 8) {
    const batch = sourceEntries.slice(offset, offset + 8);
    await Promise.all(batch.map(async (entry) => {
      const rawUrl = `https://raw.githubusercontent.com/${repo.owner}/${repo.name}/${encodeURIComponent(branch)}/${entry.path.split("/").map(encodeURIComponent).join("/")}`;
      let response;
      try {
        response = await fetch(rawUrl, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
      } catch {
        response = null;
      }
      if (response?.ok) {
        sourceByPath[entry.path] = await response.text();
        return;
      }
      const content = await githubJson(
        `${base}/contents/${entry.path.split("/").map(encodeURIComponent).join("/")}?ref=${encodeURIComponent(branch)}`,
        token,
      );
      if (content.encoding === "base64" && content.content) {
        const bytes = Uint8Array.from(atob(content.content.replace(/\s/g, "")), (character) => character.charCodeAt(0));
        sourceByPath[entry.path] = new TextDecoder().decode(bytes);
      }
    }));
  }

  const edges = buildFallbackEdges(sourceByPath);
  const issues = makeFallbackIssues(sourceByPath);
  const dependentCounts = new Map();
  for (const nodePath of Object.keys(sourceByPath)) {
    const visited = new Set();
    const pending = [nodePath];
    while (pending.length) {
      const target = pending.pop();
      for (const edge of edges) {
        if (edge.target === target && !visited.has(edge.source)) {
          visited.add(edge.source);
          pending.push(edge.source);
        }
      }
    }
    dependentCounts.set(nodePath, visited.size);
  }
  const issueFiles = new Set(issues.map((issue) => issue.file));
  const affected = new Set(issues.map((issue) => issue.file));
  const pending = [...affected];
  while (pending.length) {
    const target = pending.pop();
    for (const edge of edges) {
      if (edge.target === target && !affected.has(edge.source)) {
        affected.add(edge.source);
        pending.push(edge.source);
      }
    }
  }
  const total = Object.keys(sourceByPath).length;
  const nodes = Object.entries(sourceByPath).map(([path, content]) => ({
    id: path,
    name: path.split("/").pop(),
    path,
    status: issueFiles.has(path) ? "culprit" : affected.has(path) ? "affected" : "healthy",
    weight: Math.min(100, Math.max(8, content.split(/\r?\n/).length)),
    impact: Math.min(100, Math.max(1, Math.round(((dependentCounts.get(path) + 1) / total) * 100))),
  }));
  return {
    scanId: `SCAN-${Date.now()}`,
    repo: repo.slug,
    branch,
    filesMapped: nodes.length,
    bugs: issues.length,
    nodes,
    edges,
    issues,
  };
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
  const [scanMessage, setScanMessage] = useState("");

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
    const parsedRepo = parseRepo(repo);
    if (!parsedRepo || loading) return;
    setLoading(true);
    setStatus("scanning");
    setScanMessage("");
    setScan(null);
    setSelected(null);
    setRevealed(false);
    setSolution(null);
    setMatches([]);
    try {
      const githubBase = `https://api.github.com/repos/${encodeURIComponent(parsedRepo.owner)}/${encodeURIComponent(parsedRepo.name)}`;
      const repositoryMetadata = await githubJson(githubBase, token.trim());
      const resolvedBranch = branch.trim() || repositoryMetadata.default_branch;
      if (!resolvedBranch) throw new Error("GitHub did not report a default branch for this repository.");
      if (!branch.trim()) setBranch(resolvedBranch);

      let data;
      let fallbackReason = "";
      try {
        const response = await fetch(`${apiBase}/api/scan-repo`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ repo: parsedRepo.slug, branch: resolvedBranch, token: token.trim() }),
        });
        if (response.status === 404) {
          fallbackReason = "Backend scan route is unavailable; scanned directly through GitHub.";
        } else if (!response.ok) {
          const errorData = await response.json().catch(() => ({}));
          throw new Error(errorData.detail || `Backend scan failed (HTTP ${response.status}).`);
        } else {
          data = await response.json();
        }
      } catch (error) {
        if (error instanceof TypeError) {
          fallbackReason = "Backend is unreachable; scanned directly through GitHub.";
        } else {
          throw error;
        }
      }

      if (!data) {
        data = await scanGitHub(parsedRepo, resolvedBranch, token.trim(), repositoryMetadata);
        setScanMessage(fallbackReason);
      }
      setScan(data);
      setStatus("scanned");
      setTimeout(() => setStatus("idle"), 1800);
      const issueId = data.issues?.[0]?.id;
      if (issueId) {
        try {
          const matchResponse = await fetch(`${apiBase}/api/history/matches/${encodeURIComponent(issueId)}`);
          if (matchResponse.ok) setMatches((await matchResponse.json()).matches || []);
        } catch {
          setMatches([]);
        }
      }
    } catch (error) {
      setStatus("idle");
      setScanMessage(
        error instanceof TypeError
          ? "Could not reach GitHub API. Check your connection, repository URL, or read-only token."
          : error.message || "Repository scan failed. Check the URL, branch, or token.",
      );
    } finally {
      setLoading(false);
    }
  }

  async function reveal() {
    const issue = scan?.issues?.[0];
    const issueId = issue?.id;
    if (!issueId) return;
    if (issue.before && issue.after) {
      setSolution({
        file: issue.file,
        before: issue.before,
        after: issue.after,
        rootCause: issue.rootCause,
        verified: false,
      });
      setRevealed(true);
      return;
    }
    try {
      const response = await fetch(`${apiBase}/api/solution/reveal`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ issueId }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.detail || `Solution endpoint failed (HTTP ${response.status}).`);
      setSolution(result);
      setRevealed(true);
    } catch (error) {
      setScanMessage(error.message || "Could not load the solution.");
    }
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
        {scanMessage && (
          <div
            role="alert"
            className="col-span-full flex items-start justify-between gap-3 border-t border-amber-900/50 bg-amber-950/20 px-4 py-2 text-[11px] leading-5 text-amber-200"
          >
            <span>{scanMessage}</span>
            <button
              type="button"
              onClick={() => setScanMessage("")}
              aria-label="Dismiss scanner message"
              className="shrink-0 rounded p-0.5 text-amber-200/70 hover:text-amber-100"
            >
              <X size={14} />
            </button>
          </div>
        )}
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
                <button
                  onClick={reveal}
                  disabled={!scan.issues?.length}
                  className="h-8 rounded-md border border-amber-800 bg-amber-950/30 px-3 text-[11px] text-amber-200 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Reveal exact solution
                </button>
              ) : (
                <button onClick={queueFix} className="h-8 rounded-md border border-zinc-700 px-3 text-[11px] text-zinc-200">
                  Queue fix
                </button>
              )}
            </div>
            {revealed && solution ? (
              <>
                <p className="mb-3 text-[11px] leading-5 text-zinc-400">{solution.rootCause || scan.issues[0]?.rootCause || scan.issues[0]?.title}</p>
                <div className="grid gap-3 md:grid-cols-2">
                  <div>
                    <p className="mb-1 text-[10px] uppercase tracking-[0.1em] text-red-300">Before</p>
                    <pre className="min-h-24 whitespace-pre-wrap rounded border border-zinc-800 bg-[#0A0A0B] p-3 text-[11px] leading-5 text-red-200">{solution.before}</pre>
                  </div>
                  <div>
                    <p className="mb-1 text-[10px] uppercase tracking-[0.1em] text-emerald-400">After</p>
                    <pre className="min-h-24 whitespace-pre-wrap rounded border border-emerald-900/60 bg-emerald-950/10 p-3 text-[11px] leading-5 text-emerald-200">{solution.after}</pre>
                  </div>
                </div>
              </>
            ) : (
              <div className="rounded border border-zinc-800 bg-[#111114] p-4">
                {scan.issues?.[0] && (
                  <p className="mb-2 text-[11px] leading-5 text-amber-200">
                    {scan.issues[0].title}: {scan.issues[0].stack_trace}
                  </p>
                )}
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
