import { useEffect, useMemo, useRef, useState } from "react";
import { Box, FileCode2, Grid2X2, RotateCcw, Search } from "lucide-react";
import ThreeGraphCanvas from "./LazyGraphCanvas.jsx";

const FILTERS = ["All Files", "Modified", "Errors", "High Impact"];

function fuzzyScore(node, query, symbols) {
  const symbolText = symbols.map((symbol) => symbol.name).join(" ");
  const haystack = `${node.path} ${node.name} ${symbolText} ${(node.imports || []).join(" ")}`.toLowerCase();
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!terms.length || terms.some((term) => !haystack.includes(term))) return -1;
  const path = node.path.toLowerCase();
  return terms.reduce((score, term) => score + (path.startsWith(term) ? 20 : path.includes(term) ? 10 : 2), 0);
}

function languageFor(path = "") {
  const extension = path.split(".").pop()?.toLowerCase();
  return ({ py: "PY", js: "JS", jsx: "JSX", ts: "TS", tsx: "TSX" })[extension] || "FILE";
}

export default function ArchitecturePanel({ graph, selected, relatedIds, onSelect, onOpenPlayground }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("All Files");
  const [twoDimensional, setTwoDimensional] = useState(false);
  const [resetKey, setResetKey] = useState(0);
  const [searchOpen, setSearchOpen] = useState(false);
  const searchRef = useRef(null);

  const candidates = useMemo(() => {
    let nodes = graph.nodes;
    if (filter === "Modified") nodes = nodes.filter((node) => node.status === "modified");
    if (filter === "Errors") nodes = nodes.filter((node) => node.syntax_errors > 0 || node.status === "error");
    if (filter === "High Impact") nodes = nodes.filter((node) => node.impact >= 50);
    const scored = nodes.map((node) => {
      const symbols = graph.symbols.filter((symbol) => symbol.file === node.path);
      return { node, symbols, score: fuzzyScore(node, query, symbols) };
    });
    return query.trim()
      ? scored.filter((entry) => entry.score >= 0).sort((left, right) => right.score - left.score).slice(0, 12)
      : [];
  }, [filter, graph.nodes, graph.symbols, query]);

  useEffect(() => {
    function handleShortcut(event) {
      const target = event.target;
      const typing = target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
      if (!typing && event.key === "/") {
        event.preventDefault();
        searchRef.current?.focus();
        setSearchOpen(true);
      }
      if (!typing && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") {
        event.preventDefault();
        searchRef.current?.focus();
        setSearchOpen(true);
      }
      if (event.key === "Escape") setSearchOpen(false);
    }
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, []);

  function choose(node) {
    onSelect(node);
    setQuery(node.path);
    setSearchOpen(false);
  }

  const selectedSymbols = selected
    ? graph.symbols.filter((symbol) => symbol.file === selected.path)
    : [];
  const importedBy = selected?.imported_by || graph.edges.filter((edge) => edge.target === selected?.id).map((edge) => edge.source);

  return (
    <div className="space-y-4">
      <header>
        <p className="text-[10px] font-semibold text-[#4C8BF5]">Code architecture</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-[-0.04em] text-[#EDF0F4]">Dependency map</h1>
        <p className="mt-1 text-sm text-[#A2AAB6]">Search files, folders, functions, classes and imports. Select a result to inspect its blast radius.</p>
        {graph.repo && <p className="mt-2 font-mono text-xs text-[#737B88]">{graph.repo}{graph.branch ? ` · ${graph.branch}` : ""}</p>}
      </header>

      <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_320px]">
        <section className="min-w-0 overflow-hidden rounded-xl border border-[#2A303C] bg-[#181B22]">
          <div className="flex flex-wrap items-center gap-2 border-b border-[#2A303C] p-3">
            <div className="relative min-w-[220px] flex-1">
              <Search size={14} aria-hidden="true" className="absolute left-3 top-3 text-[#737B88]" />
              <input
                ref={searchRef}
                value={query}
                onFocus={() => setSearchOpen(true)}
                onChange={(event) => { setQuery(event.target.value); setSearchOpen(true); }}
                placeholder="Search architecture files and symbols"
                aria-label="Search architecture files, functions, classes, and imports"
                className="h-10 w-full rounded-md border border-[#2A303C] bg-[#111318] pl-9 pr-14 font-mono text-xs text-[#EDF0F4] outline-none placeholder:font-sans placeholder:text-[#737B88] focus:border-[#4C8BF5]"
              />
              <kbd className="absolute right-2 top-2.5 rounded border border-[#2A303C] px-1.5 py-0.5 font-mono text-[9px] text-[#737B88]">/</kbd>
              {searchOpen && query.trim() && (
                <div className="absolute inset-x-0 top-11 z-20 max-h-80 overflow-y-auto rounded-lg border border-[#2A303C] bg-[#181B22] p-1 shadow-xl">
                  {candidates.map(({ node, symbols }) => (
                    <button key={node.id} type="button" onClick={() => choose(node)} className="flex w-full items-center gap-3 rounded-md px-2.5 py-2 text-left transition-colors hover:bg-white/[0.05]">
                      <FileCode2 size={14} className="shrink-0 text-[#A2AAB6]" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-mono text-xs text-[#EDF0F4]">{node.path}</span>
                        <span className="mt-0.5 block text-[10px] text-[#737B88]">{symbols.length} symbols · {node.dependency_count ?? node.imports?.length ?? 0} imports · {node.dependent_count ?? node.imported_by?.length ?? 0} dependents</span>
                      </span>
                      <span className="rounded border border-[#2A303C] px-1.5 py-0.5 font-mono text-[9px] text-[#A2AAB6]">{languageFor(node.path)}</span>
                    </button>
                  ))}
                  {!candidates.length && <p className="px-3 py-5 text-center text-xs text-[#737B88]">No matching files or symbols.</p>}
                </div>
              )}
            </div>
            <button type="button" onClick={() => setResetKey((current) => current + 1)} className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[#2A303C] px-2.5 text-xs text-[#A2AAB6] transition-colors hover:text-[#EDF0F4]"><RotateCcw size={13} /> Reset camera</button>
            <button type="button" onClick={() => setTwoDimensional((current) => !current)} className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[#2A303C] px-2.5 text-xs text-[#A2AAB6] transition-colors hover:text-[#EDF0F4]">
              {twoDimensional ? <Box size={13} /> : <Grid2X2 size={13} />}{twoDimensional ? "3D view" : "2D view"}
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5 border-b border-[#2A303C] px-3 py-2">
            {FILTERS.map((item) => <button key={item} type="button" onClick={() => setFilter(item)} aria-pressed={filter === item} className={`rounded-md px-2.5 py-1.5 text-xs transition-colors ${filter === item ? "bg-[#4C8BF5]/15 text-[#8DB5FF]" : "text-[#A2AAB6] hover:bg-white/[0.04] hover:text-[#EDF0F4]"}`}>{item}</button>)}
            <span className="ml-auto self-center font-mono text-[10px] text-[#737B88]">{graph.stats.files} files · {graph.stats.symbols} symbols</span>
          </div>
          <div className="relative h-[min(68vh,720px)] min-h-[420px] bg-[#111318]">
            {graph.nodes.length
              ? <ThreeGraphCanvas nodes={graph.nodes} edges={graph.edges} selected={selected} onSelect={choose} relatedIds={relatedIds} force2D={twoDimensional} resetKey={resetKey} />
              : <div className="grid h-full place-items-center text-sm text-[#A2AAB6]">No architecture nodes are available.</div>}
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-2 border-t border-[#2A303C] px-3 py-2.5 text-[10px] text-[#A2AAB6]">
            {[["#4C8BF5", "Modified"], ["#E05D63", "Syntax error"], ["#D99B43", "Potential issue"], ["#8B7CF6", "Investigating"], ["#3FB984", "Validated"], ["#737B88", "Unchanged"]].map(([color, label]) => <span key={label} className="inline-flex items-center gap-1.5"><i className="size-2 rounded-full" style={{ backgroundColor: color }} />{label}</span>)}
          </div>
        </section>

        <aside aria-label="File inspector" className="min-h-[320px] rounded-xl border border-[#2A303C] bg-[#181B22] p-4">
          {selected ? (
            <>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs text-[#A2AAB6]">File inspector</p>
                  <h2 className="mt-2 break-all font-mono text-sm text-[#EDF0F4]">{selected.path}</h2>
                </div>
                <span className="shrink-0 rounded border border-[#2A303C] px-1.5 py-0.5 font-mono text-[9px] text-[#A2AAB6]">{languageFor(selected.path)}</span>
              </div>
              <div className="mt-4 grid grid-cols-2 gap-2 text-xs">
                <Metric label="Lines" value={selected.loc ?? 0} />
                <Metric label="Symbols" value={selectedSymbols.length} />
                <Metric label="Imports" value={selected.imports?.length ?? 0} />
                <Metric label="Dependents" value={importedBy.length} />
              </div>
              <div className="mt-4 border-t border-[#2A303C] pt-3">
                <p className="text-xs font-medium text-[#EDF0F4]">Functions & classes</p>
                <ul className="mt-2 max-h-32 space-y-1 overflow-y-auto">
                  {selectedSymbols.map((symbol) => <li key={`${symbol.kind}-${symbol.name}-${symbol.line}`} className="flex justify-between gap-2 font-mono text-[10px] text-[#A2AAB6]"><span className="truncate">{symbol.kind} {symbol.name}</span><span className="shrink-0 text-[#737B88]">L{symbol.line}</span></li>)}
                  {!selectedSymbols.length && <li className="text-[10px] text-[#737B88]">No symbols indexed.</li>}
                </ul>
              </div>
              <InspectorList title="Imports" items={selected.imports || []} empty="No imports indexed." />
              <InspectorList title="Imported by" items={importedBy} empty="No indexed files depend on this module." />
              <div className="mt-3 flex items-center justify-between border-t border-[#2A303C] pt-3">
                <span className={`text-xs ${selected.syntax_errors ? "text-[#E05D63]" : selected.syntax_status === "checked" ? "text-[#3FB984]" : "text-[#A2AAB6]"}`}>Syntax: {selected.syntax_errors ? "Error" : selected.syntax_status === "checked" ? "Checked" : "Not checked"}</span>
                <span className="font-mono text-[10px] text-[#737B88]">{selected.impact ?? 0}% impact</span>
              </div>
              <button type="button" onClick={() => onOpenPlayground(selected)} className="mt-4 h-9 w-full rounded-md bg-[#4C8BF5] text-xs font-medium text-white transition-colors hover:bg-[#3978E2]">Open in Code Playground</button>
            </>
          ) : (
            <div className="grid min-h-[280px] place-items-center text-center">
              <div><FileCode2 size={20} className="mx-auto text-[#737B88]" /><p className="mt-3 text-sm text-[#EDF0F4]">Select a file to inspect</p><p className="mt-1 max-w-56 text-xs leading-5 text-[#737B88]">Search a path or click a node to see imports, dependents and syntax status.</p></div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

function Metric({ label, value }) {
  return <div className="rounded-md border border-[#2A303C] bg-[#111318] px-2.5 py-2"><p className="text-[10px] text-[#737B88]">{label}</p><p className="mt-1 font-mono text-sm tabular-nums text-[#EDF0F4]">{value}</p></div>;
}

function InspectorList({ title, items, empty }) {
  return (
    <div className="mt-3 border-t border-[#2A303C] pt-3">
      <p className="text-xs font-medium text-[#EDF0F4]">{title}</p>
      <ul className="mt-2 max-h-24 space-y-1 overflow-y-auto">
        {items.map((item) => <li key={item} className="truncate font-mono text-[10px] text-[#A2AAB6]">{item}</li>)}
        {!items.length && <li className="text-[10px] text-[#737B88]">{empty}</li>}
      </ul>
    </div>
  );
}
