import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { GitBranch, Search, TriangleAlert } from "lucide-react";
import ThreeGraphCanvas from "./LazyGraphCanvas.jsx";
import { fetchGithubSource } from "../lib/githubScanner.js";

const MonacoEditor = lazy(() => import("@monaco-editor/react"));

function relatedNodeIds(selectedId, edges) {
  if (!selectedId) return [];
  const found = new Set([selectedId]);
  const queue = [selectedId];
  while (queue.length) {
    const nodeId = queue.shift();
    for (const edge of edges) {
      if (edge.source === nodeId && !found.has(edge.target)) {
        found.add(edge.target);
        queue.push(edge.target);
      }
      if (edge.target === nodeId && !found.has(edge.source)) {
        found.add(edge.source);
        queue.push(edge.source);
      }
    }
  }
  return [...found];
}

function importsIn(source) {
  return new Set([
    ...[...source.matchAll(/^\s*import\s+.*?\s+from\s+['"]([^'"]+)['"]/gm)].map((match) => match[1]),
    ...[...source.matchAll(/^\s*from\s+([\w.]+)\s+import\s+/gm)].map((match) => match[1]),
    ...[...source.matchAll(/^\s*import\s+['"]([^'"]+)['"]/gm)].map((match) => match[1]),
  ]);
}

function resolveImport(importPath, sourcePath, nodes) {
  let base = importPath;
  if (importPath.startsWith(".")) {
    const parts = [...sourcePath.split("/").slice(0, -1), ...importPath.split("/")];
    const normalized = [];
    for (const part of parts) {
      if (!part || part === ".") continue;
      if (part === "..") normalized.pop();
      else normalized.push(part);
    }
    base = normalized.join("/");
  } else {
    base = importPath.replace(/\./g, "/");
  }
  const candidates = [
    base,
    ...[".py", ".js", ".jsx", ".ts", ".tsx"].map((extension) => `${base}${extension}`),
    ...[".js", ".jsx", ".ts", ".tsx"].map((extension) => `${base}/index${extension}`),
  ];
  return nodes.find((node) => candidates.includes(node.path || node.id))
    || nodes.find((node) => importPath.startsWith(".") === false && (node.path || node.id).endsWith(`/${base}.py`));
}

function countLines(source) {
  return source ? source.split(/\r?\n/).length : 0;
}

function compareLines(before, after) {
  const left = before.split(/\r?\n/);
  const right = after.split(/\r?\n/);
  if ((left.length + 1) * (right.length + 1) > 250_000) {
    let prefix = 0;
    while (prefix < left.length && prefix < right.length && left[prefix] === right[prefix]) prefix += 1;
    let oldEnd = left.length;
    let newEnd = right.length;
    while (oldEnd > prefix && newEnd > prefix && left[oldEnd - 1] === right[newEnd - 1]) {
      oldEnd -= 1;
      newEnd -= 1;
    }
    return {
      removed: left.slice(prefix, oldEnd),
      added: right.slice(prefix, newEnd),
    };
  }
  const width = right.length + 1;
  const table = new Uint32Array((left.length + 1) * width);
  for (let i = left.length - 1; i >= 0; i -= 1) {
    for (let j = right.length - 1; j >= 0; j -= 1) {
      table[i * width + j] = left[i] === right[j]
        ? table[(i + 1) * width + j + 1] + 1
        : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
    }
  }
  const removed = [];
  const added = [];
  let i = 0;
  let j = 0;
  while (i < left.length && j < right.length) {
    if (left[i] === right[j]) {
      i += 1;
      j += 1;
    } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) {
      removed.push(left[i++]);
    } else {
      added.push(right[j++]);
    }
  }
  removed.push(...left.slice(i));
  added.push(...right.slice(j));
  return { removed, added };
}

const FALLBACK_SOURCE = {
  "frontend/src/App.jsx": 'export default function App() {\n  return <main>SentinelOps demo workspace</main>;\n}\n',
  "backend/app/main.py": 'def health():\n    return {"status": "demo"}\n',
  "frontend/src/components/3DGraphCanvas.jsx": 'export function ArchitectureNode({ name }) {\n  return <span>{name}</span>;\n}\n',
};

export function CodeIntelligencePanel({ apiRequest, graph, selected, onSelect, onOpenPlayground, initialQuery = "" }) {
  const [query, setQuery] = useState(initialQuery);
  const [matches, setMatches] = useState([]);
  const [busy, setBusy] = useState(false);
  const [searchError, setSearchError] = useState("");
  const relatedIds = useMemo(() => relatedNodeIds(selected?.id, graph.edges), [selected, graph.edges]);

  useEffect(() => {
    if (initialQuery) setQuery(initialQuery);
  }, [initialQuery]);

  useEffect(() => {
    let active = true;
    const timer = setTimeout(async () => {
      if (!query.trim()) {
        setMatches([]);
        setSearchError("");
        return;
      }
      setBusy(true);
      try {
        if (graph.source === "github") {
          const needle = query.toLowerCase();
          const fileMatches = graph.files
            .filter((file) => file.path.toLowerCase().includes(needle) || file.imports.some((item) => item.toLowerCase().includes(needle)))
            .map((file) => ({ kind: "file", ...file }));
          const symbolMatches = graph.symbols
            .filter((symbol) => symbol.name.toLowerCase().includes(needle) || symbol.file.toLowerCase().includes(needle))
            .map((symbol) => ({ kind: symbol.kind, ...symbol }));
          if (active) {
            setMatches([...fileMatches, ...symbolMatches].slice(0, 100));
            setSearchError("");
          }
          return;
        }
        const result = await apiRequest(`/api/codebase/search?q=${encodeURIComponent(query)}`);
        if (active) setMatches(result.matches || []);
        if (active) setSearchError("");
      } catch {
        if (!active) return;
        const needle = query.toLowerCase();
        const fileMatches = graph.files
          .filter((file) => file.path.toLowerCase().includes(needle) || file.imports.some((item) => item.toLowerCase().includes(needle)))
          .map((file) => ({ kind: "file", ...file }));
        const symbolMatches = graph.symbols
          .filter((symbol) => symbol.name.toLowerCase().includes(needle) || symbol.file.toLowerCase().includes(needle))
          .map((symbol) => ({ kind: symbol.kind, ...symbol }));
        setMatches([...fileMatches, ...symbolMatches].slice(0, 100));
        setSearchError("Backend search is unavailable; searching the preloaded project index.");
      } finally {
        if (active) setBusy(false);
      }
    }, 180);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [apiRequest, graph.files, graph.source, graph.symbols, query]);

  function selectMatch(match) {
    const file = match.file || match.path;
    const node = graph.nodes.find((item) => item.id === file || item.path === file);
    if (node) onSelect(node);
  }

  return (
    <div className="space-y-4">
      <header>
        <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#6B91C9]">Code intelligence</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-[-0.04em] text-[#F3F5F8]">Search the dependency graph</h1>
        <p className="mt-1 text-xs text-[#A2AAB6]">Files, functions, classes and imports share one indexed view.</p>
      </header>
      <div className="grid gap-3 xl:grid-cols-[minmax(290px,0.8fr)_minmax(0,1.2fr)]">
        <section className="rounded-xl border border-white/[0.07] bg-[#202630] p-4">
          <div className="relative">
            <Search size={14} className="absolute left-3 top-3 text-[#6B7280]" />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search files, functions, classes, imports" className="h-10 w-full rounded-lg border border-white/[0.07] bg-[#171A21] pl-9 pr-3 text-xs text-[#F3F5F8] outline-none focus:border-[#6B91C9]/50" />
          </div>
          <div className="mt-3 flex items-center justify-between text-[9px] text-[#6B7280]"><span>{matches.length} matches</span><span>{busy ? "Searching…" : `${graph.stats.files} files · ${graph.stats.symbols} symbols`}</span></div>
          {searchError && <p className="mt-2 text-[9px] text-[#D5A65B]">{searchError}</p>}
          <div className="mt-3 max-h-[440px] space-y-1 overflow-auto">
            {matches.map((match, index) => {
              const file = match.file || match.path;
              return <button key={`${match.kind}-${file}-${match.name || index}`} onClick={() => selectMatch(match)} className="w-full rounded-lg border border-transparent bg-[#171A21] p-2.5 text-left hover:border-white/[0.08]">
                <span className="flex items-center justify-between gap-2"><span className="truncate font-mono text-[10px] text-[#D8DEE8]">{match.name || file}</span><span className="rounded bg-white/[0.05] px-1.5 py-0.5 text-[8px] uppercase text-[#6B91C9]">{match.kind}</span></span>
                <span className="mt-1 block truncate font-mono text-[9px] text-[#6B7280]">{file}</span>
                {match.line && <span className="mt-1 block text-[9px] text-[#6B7280]">Line {match.line}</span>}
              </button>;
            })}
            {!matches.length && <div className="px-2 py-8 text-center text-[10px] text-[#6B7280]">Start typing to search the indexed project.</div>}
          </div>
        </section>
        <section className="rounded-xl border border-white/[0.07] bg-[#202630] p-4">
          <div className="mb-3 flex items-center justify-between"><div className="flex items-center gap-2 text-xs font-medium text-[#F3F5F8]"><GitBranch size={13} className="text-[#6B91C9]" /> Architecture & blast radius</div><button onClick={onOpenPlayground} className="text-[10px] text-[#A2AAB6] hover:text-white">Open playground →</button></div>
          <div className="h-[420px] overflow-hidden rounded-lg border border-white/[0.05] bg-[#171A21]">
            <ThreeGraphCanvas nodes={graph.nodes} edges={graph.edges} selected={selected} onSelect={onSelect} relatedIds={relatedIds} />
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[9px] text-[#6B7280]">
            <span className="inline-flex items-center gap-1"><i className="size-1.5 rounded-full bg-[#6B91C9]" />Modified</span>
            <span className="inline-flex items-center gap-1"><i className="size-1.5 rounded-full bg-[#D66D72]" />Syntax error</span>
            <span className="inline-flex items-center gap-1"><i className="size-1.5 rounded-full bg-[#D5A65B]" />Impact</span>
            <span className="inline-flex items-center gap-1"><i className="size-1.5 rounded-full bg-[#9B7EDE]" />Investigating</span>
            <span className="inline-flex items-center gap-1"><i className="size-1.5 rounded-full bg-[#55A889]" />Validated</span>
            <span className="inline-flex items-center gap-1"><i className="size-1.5 rounded-full bg-[#6B7280]" />Unchanged</span>
          </div>
          {selected && <div className="mt-3 rounded-lg border border-[#6B91C9]/20 bg-[#6B91C9]/[0.04] p-3"><p className="truncate font-mono text-[10px] text-[#B6C8E6]">{selected.path}</p><p className="mt-1 text-[9px] text-[#A2AAB6]">{selected.loc ?? selected.weight} LOC · {selected.symbols ?? 0} symbols · {selected.impact}% indexed impact</p></div>}
          {graph.stats.syntax_errors > 0 && <p className="mt-2 flex items-center gap-1 text-[9px] text-[#D66D72]"><TriangleAlert size={11} /> {graph.stats.syntax_errors} detected syntax error beacon(s) in supported files.</p>}
          {!!graph.stats.syntax_unsupported && <p className="mt-2 text-[9px] text-[#6B7280]">JSX/TSX syntax checks are not supported ({graph.stats.syntax_unsupported} indexed files).</p>}
        </section>
      </div>
    </div>
  );
}

export function CodePlaygroundPanel({ apiRequest, graph, repositoryContext, selected, onSelect, onQueue }) {
  const [filePath, setFilePath] = useState(selected?.path || graph.files[0]?.path || graph.nodes[0]?.path || "");
  const [original, setOriginal] = useState("");
  const [edited, setEdited] = useState("");
  const [loadError, setLoadError] = useState("");
  const [validation, setValidation] = useState(null);
  const [compare, setCompare] = useState(false);
  const [modifiedOnly, setModifiedOnly] = useState(false);
  const [showAddedDeps, setShowAddedDeps] = useState(false);
  const [showRemovedDeps, setShowRemovedDeps] = useState(false);
  const [originalImports, setOriginalImports] = useState(new Set());

  useEffect(() => {
    if (selected?.path && selected.path !== filePath) setFilePath(selected.path);
  }, [selected?.path]);

  useEffect(() => {
    let active = true;
    if (!filePath) return undefined;
    const sourceRequest = graph.source === "github"
      ? graph.sources?.[filePath] !== undefined
        ? Promise.resolve({ content: graph.sources[filePath] })
        : fetchGithubSource(repositoryContext, filePath).then((content) => ({ content }))
      : apiRequest(`/api/codebase/source?path=${encodeURIComponent(filePath)}`);
    sourceRequest
      .then((result) => {
        if (!active) return;
        const content = result.content || "";
        setOriginal(content);
        setEdited(content);
        setOriginalImports(importsIn(content));
        setValidation(null);
        setLoadError("");
      })
      .catch((error) => {
        if (!active) return;
        const content = FALLBACK_SOURCE[filePath] || `// Offline demo source for ${filePath}\nexport const demoValue = "editable in memory";\n`;
        setOriginal(content);
        setEdited(content);
        setOriginalImports(importsIn(content));
        setLoadError(`Using isolated sample source; the indexed source could not be loaded. ${error.message}`);
      });
    return () => { active = false; };
  }, [apiRequest, filePath, graph.source, graph.sources, repositoryContext]);

  const currentImports = useMemo(() => importsIn(edited), [edited]);
  const addedDeps = [...currentImports].filter((item) => !originalImports.has(item));
  const removedDeps = [...originalImports].filter((item) => !currentImports.has(item));
  const { added: addedLines, removed: removedLines } = useMemo(() => compareLines(original, edited), [original, edited]);
  const modified = edited !== original;
  const dependencyGraph = useMemo(() => {
    const originalTargets = new Set(graph.edges.filter((edge) => edge.source === filePath).map((edge) => edge.target));
    const resolvedCurrent = [...currentImports]
      .map((dependency) => ({ dependency, node: resolveImport(dependency, filePath, graph.nodes) }))
      .filter((entry) => entry.node);
    const currentTargets = new Set(resolvedCurrent.map((entry) => entry.node.id));
    const retainedEdges = graph.edges.filter((edge) => edge.source !== filePath);
    const currentEdges = resolvedCurrent.map(({ dependency, node }) => ({
      source: filePath,
      target: node.id,
      status: originalImports.has(dependency) || originalTargets.has(node.id) ? "unchanged" : "added",
    }));
    const removedEdges = graph.edges
      .filter((edge) => edge.source === filePath && !currentTargets.has(edge.target))
      .map((edge) => ({ ...edge, status: "removed" }));
    const impactEdges = [...retainedEdges, ...currentEdges];
    const visibleEdges = [
      ...retainedEdges,
      ...currentEdges.filter((edge) => showAddedDeps || edge.status !== "added"),
      ...(showRemovedDeps ? removedEdges : []),
    ];
    return { impactEdges, visibleEdges };
  }, [currentImports, filePath, graph.edges, graph.nodes, originalImports, showAddedDeps, showRemovedDeps]);

  const graphNodes = useMemo(() => {
    let nodes = graph.nodes.map((node) => {
      const visited = new Set();
      const pending = [node.id];
      while (pending.length) {
        const target = pending.pop();
        for (const edge of dependencyGraph.impactEdges) {
          if (edge.target === target && !visited.has(edge.source)) {
            visited.add(edge.source);
            pending.push(edge.source);
          }
        }
      }
      const impact = Math.min(100, Math.max(1, Math.round(((visited.size + 1) / Math.max(graph.nodes.length, 1)) * 100)));
      if (node.path !== filePath) return { ...node, impact };
      if (validation?.valid === true) return { ...node, status: "validated", syntax_errors: 0, impact };
      if (validation?.valid === false) return { ...node, status: "error", syntax_errors: 1, impact };
      return modified ? { ...node, status: "modified", syntax_errors: 0, impact } : { ...node, impact };
    });
    if (modifiedOnly) nodes = nodes.filter((node) => node.path === filePath && modified);
    return nodes;
  }, [dependencyGraph.impactEdges, graph.nodes, filePath, modified, modifiedOnly, validation]);

  async function validateChanges() {
    try {
      const result = await apiRequest("/api/codebase/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: filePath, content: edited }),
      });
      setValidation(result);
    } catch (error) {
      setValidation({ valid: false, errors: [{ message: `Validation service unavailable: ${error.message}` }] });
    }
  }

  function reset() {
    setEdited(original);
    setValidation(null);
    setCompare(false);
  }

  const language = filePath.endsWith(".py") ? "python" : filePath.endsWith(".tsx") || filePath.endsWith(".jsx") ? "javascript" : "typescript";
  const lineDiff = [
    ...removedLines.map((line) => ({ sign: "-", line })),
    ...addedLines.map((line) => ({ sign: "+", line })),
  ].slice(0, 30);

  return (
    <div className="space-y-4">
      <header>
        <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#6B91C9]">Isolated workspace</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-[-0.04em] text-[#F3F5F8]">Code playground</h1>
        <p className="mt-1 text-xs text-[#A2AAB6]">Edits stay in memory. The indexed source is never overwritten.</p>
      </header>
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-white/[0.07] bg-[#202630] p-3">
        <select value={filePath} onChange={(event) => { setFilePath(event.target.value); const node = graph.nodes.find((item) => item.path === event.target.value); if (node) onSelect(node); }} className="h-9 min-w-56 flex-1 rounded-lg border border-white/[0.07] bg-[#171A21] px-2 text-[10px] font-mono text-[#D8DEE8]">
          {graph.files.map((file) => <option value={file.path} key={file.path}>{file.path}</option>)}
        </select>
        <button onClick={() => setCompare((value) => !value)} className="h-9 rounded-lg border border-white/10 px-3 text-[10px] text-[#A2AAB6]">{compare ? "Hide comparison" : "Compare Changes"}</button>
        <button onClick={() => setModifiedOnly((value) => !value)} className={`h-9 rounded-lg border px-3 text-[10px] ${modifiedOnly ? "border-[#6B91C9]/40 text-[#B6C8E6]" : "border-white/10 text-[#A2AAB6]"}`}>Show Modified Nodes Only</button>
        <button onClick={() => setShowAddedDeps((value) => !value)} className={`h-9 rounded-lg border px-3 text-[10px] ${showAddedDeps ? "border-[#55A889]/40 text-[#77C5A6]" : "border-white/10 text-[#A2AAB6]"}`}>Show Added Dependencies</button>
        <button onClick={() => setShowRemovedDeps((value) => !value)} className={`h-9 rounded-lg border px-3 text-[10px] ${showRemovedDeps ? "border-[#D66D72]/40 text-[#E69BA0]" : "border-white/10 text-[#A2AAB6]"}`}>Show Removed Dependencies</button>
        <button onClick={validateChanges} className="h-9 rounded-lg bg-[#55A889] px-3 text-[10px] font-semibold text-[#0D1A15]">Validate Changes</button>
        <button onClick={() => onQueue?.(`${filePath} · +${addedLines.length} −${removedLines.length}`)} disabled={!modified} className="h-9 rounded-lg border border-[#6B91C9]/30 px-3 text-[10px] text-[#B6C8E6] disabled:opacity-40">Queue change</button>
        <button onClick={reset} className="h-9 rounded-lg border border-white/10 px-3 text-[10px] text-[#A2AAB6]">Reset Previous Version</button>
      </div>
      {loadError && <p role="status" className="rounded border border-[#D5A65B]/25 bg-[#D5A65B]/[0.04] px-3 py-2 text-[10px] text-[#D5A65B]">{loadError}</p>}
      <div className="grid min-h-[520px] gap-3 xl:grid-cols-2">
        <section className="overflow-hidden rounded-xl border border-white/[0.07] bg-[#202630]">
          <div className="flex h-10 items-center justify-between border-b border-white/[0.07] px-3"><span className="font-mono text-[10px] text-[#A2AAB6]">{filePath || "Choose a source file"}</span><span className="text-[9px] text-[#6B7280]">{modified ? "Unsaved in-memory edits" : "Original source"}</span></div>
          <Suspense fallback={<div className="grid h-[480px] place-items-center text-xs text-[#6B7280]">Loading editor…</div>}>
            <MonacoEditor
              height="480px"
              language={language}
              theme="vs-dark"
              value={edited}
              onChange={(value) => { setEdited(value || ""); setValidation(null); }}
              options={{ minimap: { enabled: false }, fontSize: 12, fontFamily: "Cascadia Code, Consolas, monospace", lineNumbers: "on", scrollBeyondLastLine: false, wordWrap: "on", automaticLayout: true, padding: { top: 12 } }}
            />
          </Suspense>
        </section>
        <section className="space-y-3">
          <div className="rounded-xl border border-white/[0.07] bg-[#202630] p-3">
            <div className="flex items-center justify-between"><h2 className="text-xs font-semibold text-[#F3F5F8]">Change summary</h2><button onClick={() => setCompare(true)} className="text-[9px] text-[#6B91C9]">Compare Changes</button></div>
            <div className="mt-3 grid grid-cols-3 gap-2">
              <div className="rounded-lg bg-[#171A21] p-2"><p className="font-mono text-lg text-[#55A889]">+{addedLines.length}</p><p className="text-[9px] text-[#6B7280]">Added lines</p></div>
              <div className="rounded-lg bg-[#171A21] p-2"><p className="font-mono text-lg text-[#D66D72]">−{removedLines.length}</p><p className="text-[9px] text-[#6B7280]">Removed lines</p></div>
              <div className="rounded-lg bg-[#171A21] p-2"><p className="font-mono text-lg text-[#6B91C9]">{countLines(edited)}</p><p className="text-[9px] text-[#6B7280]">Current LOC</p></div>
            </div>
            <p className="mt-2 text-[9px] text-[#6B7280]">Changed line pairs: {Math.min(addedLines.length, removedLines.length)} · Added dependencies: {addedDeps.length} · Removed dependencies: {removedDeps.length}</p>
            {compare && <div className="mt-3 max-h-36 overflow-auto rounded-lg bg-[#171A21] p-2 font-mono text-[9px] leading-4">{lineDiff.map((item, index) => <p key={`${item.sign}-${index}`} className={item.sign === "+" ? "text-[#77C5A6]" : "text-[#E69BA0]"}>{item.sign} {item.line}</p>)}{!lineDiff.length && <p className="text-[#6B7280]">No line changes.</p>}</div>}
          </div>
          <div className="rounded-xl border border-white/[0.07] bg-[#202630] p-3">
            <h2 className="text-xs font-semibold text-[#F3F5F8]">Dependency delta</h2>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {showAddedDeps && <div className="rounded-lg border border-[#55A889]/20 bg-[#55A889]/[0.04] p-2"><p className="text-[9px] uppercase text-[#77C5A6]">Added</p>{addedDeps.length ? addedDeps.map((dep) => <p key={dep} className="mt-1 truncate font-mono text-[9px] text-[#A2AAB6]">{dep}</p>) : <p className="mt-1 text-[9px] text-[#6B7280]">None</p>}</div>}
              {showRemovedDeps && <div className="rounded-lg border border-[#D66D72]/20 bg-[#D66D72]/[0.04] p-2"><p className="text-[9px] uppercase text-[#E69BA0]">Removed</p>{removedDeps.length ? removedDeps.map((dep) => <p key={dep} className="mt-1 truncate font-mono text-[9px] text-[#A2AAB6]">{dep}</p>) : <p className="mt-1 text-[9px] text-[#6B7280]">None</p>}</div>}
              {!showAddedDeps && !showRemovedDeps && <p className="text-[10px] text-[#6B7280]">Use the dependency controls to inspect added or removed imports.</p>}
            </div>
          </div>
          <div className="rounded-xl border border-white/[0.07] bg-[#202630] p-3">
            <div className="mb-2 flex items-center justify-between"><h2 className="text-xs font-semibold text-[#F3F5F8]">Live architecture</h2><span className={`text-[9px] ${validation?.valid === true ? "text-[#55A889]" : validation?.valid === false ? "text-[#D66D72]" : validation ? "text-[#D5A65B]" : modified ? "text-[#6B91C9]" : "text-[#6B7280]"}`}>{validation?.valid === true ? "Validated" : validation?.valid === false ? "Needs attention" : validation ? "Unsupported" : modified ? "Modified" : "Unchanged"}</span></div>
            <div className="h-52 overflow-hidden rounded-lg border border-white/[0.05] bg-[#171A21]"><ThreeGraphCanvas nodes={graphNodes} edges={dependencyGraph.visibleEdges} selected={graphNodes.find((node) => node.path === filePath) || selected} onSelect={onSelect} relatedIds={relatedNodeIds(filePath, dependencyGraph.impactEdges)} /></div>
            {validation && <p className={`mt-2 text-[9px] ${validation.valid === true ? "text-[#77C5A6]" : validation.valid === false ? "text-[#E69BA0]" : "text-[#D5A65B]"}`}>{validation.valid === true ? "Validation passed." : validation.valid === false ? validation.errors?.map((error) => `L${error.line || "?"}: ${error.message}`).join(" · ") : validation.message}</p>}
          </div>
        </section>
      </div>
    </div>
  );
}
