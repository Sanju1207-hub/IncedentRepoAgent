import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Activity, ArrowRight, BookOpen, Command, Database, GitBranch, Layers3,
  LifeBuoy, Network, Plus, Search, X,
} from "lucide-react";

import ThreeGraphCanvas from "./LazyGraphCanvas.jsx";
import SentinelDashboard from "./SentinelDashboard.jsx";

const LegacyIncidentWorkspace = lazy(() => import("../LegacyIncidentWorkspace.jsx"));
const InvestigationPanel = lazy(() => import("./InvestigationPanel.jsx"));
const HistoryMemoryPanel = lazy(() => import("./HistoryMemoryPanel.jsx"));
const CodeIntelligencePanel = lazy(() => import("./CodeIntelligencePanel.jsx").then((module) => ({ default: module.CodeIntelligencePanel })));
const CodePlaygroundPanel = lazy(() => import("./CodeIntelligencePanel.jsx").then((module) => ({ default: module.CodePlaygroundPanel })));

const API_ORIGIN = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
const NAV_ITEMS = [
  ["overview", "Overview", Activity],
  ["investigation", "Investigation", LifeBuoy],
  ["history", "Incident History", BookOpen],
  ["memory", "Memory Explorer", Database],
  ["code", "Code Intelligence", Search],
  ["playground", "Code Playground", Layers3],
  ["architecture", "3D Architecture", Network],
];

const DEMO_INCIDENTS = [
  {
    id: "INC-1042",
    title: "Checkout database timeout",
    category: "DATABASE",
    summary: "Connection-pool saturation delayed checkout queries.",
    logs: "2026-12-01T10:42:11Z ERROR checkout.db pool acquire timed out after 3000ms\n2026-12-01T10:42:12Z WARN checkout.db active connections 48/50\n2026-12-01T10:42:13Z INFO checkout request failed request_id=req-1042",
    synthetic: true,
  },
  {
    id: "INC-1043",
    title: "Order lock contention",
    category: "DATABASE",
    summary: "A long-running transaction held row locks during checkout.",
    logs: "2026-12-08T14:03:21Z ERROR checkout.db lock wait exceeded 5000ms\n2026-12-08T14:03:22Z WARN transaction age 8.4s table=orders\n2026-12-08T14:03:24Z INFO checkout recovered after transaction rollback",
    synthetic: true,
  },
  {
    id: "INC-1044",
    title: "Checkout network interruption",
    category: "NETWORK",
    summary: "Intermittent connection resets occurred between checkout and the payment gateway.",
    logs: "2026-12-15T09:18:01Z ERROR checkout.gateway connection reset by peer\n2026-12-15T09:18:02Z WARN gateway request timeout host=payments.example\n2026-12-15T09:18:04Z INFO checkout retry scheduled attempt=2",
    synthetic: true,
  },
];

const FALLBACK_GRAPH = {
  nodes: [
    { id: "Frontend", name: "Frontend", path: "Frontend", weight: 55, impact: 72, status: "unchanged", loc: 1200, symbols: 68 },
    { id: "API Gateway", name: "API Gateway", path: "API Gateway", weight: 50, impact: 66, status: "unchanged", loc: 800, symbols: 45 },
    { id: "Incident Engine", name: "Incident Engine", path: "Incident Engine", weight: 60, impact: 78, status: "unchanged", loc: 1600, symbols: 84 },
    { id: "Database", name: "Database", path: "Database", weight: 48, impact: 61, status: "unchanged", loc: 550, symbols: 32 },
    { id: "Hindsight Memory", name: "Hindsight Memory", path: "Hindsight Memory", weight: 43, impact: 48, status: "unchanged", loc: 420, symbols: 24 },
    { id: "Code Scanner", name: "Code Scanner", path: "Code Scanner", weight: 44, impact: 41, status: "unchanged", loc: 620, symbols: 28 },
    { id: "backend/app/main.py", name: "main.py", path: "backend/app/main.py", weight: 68, impact: 82, status: "unchanged", loc: 606, symbols: 25 },
    { id: "backend/app/agent.py", name: "agent.py", path: "backend/app/agent.py", weight: 39, impact: 36, status: "unchanged", loc: 80, symbols: 5 },
    { id: "frontend/src/App.jsx", name: "App.jsx", path: "frontend/src/App.jsx", weight: 28, impact: 41, status: "unchanged", loc: 4, symbols: 1 },
    { id: "frontend/src/components/3DGraphCanvas.jsx", name: "3DGraphCanvas.jsx", path: "frontend/src/components/3DGraphCanvas.jsx", weight: 44, impact: 25, status: "unchanged", loc: 92, symbols: 2 },
  ],
  edges: [
    { source: "Frontend", target: "API Gateway" },
    { source: "API Gateway", target: "Incident Engine" },
    { source: "Incident Engine", target: "Database" },
    { source: "Incident Engine", target: "Hindsight Memory" },
    { source: "API Gateway", target: "Code Scanner" },
    { source: "backend/app/main.py", target: "backend/app/agent.py" },
    { source: "frontend/src/App.jsx", target: "frontend/src/components/3DGraphCanvas.jsx" },
    { source: "Frontend", target: "frontend/src/App.jsx" },
    { source: "API Gateway", target: "backend/app/main.py" },
  ],
  files: [
    { path: "backend/app/main.py", loc: 606, symbol_count: 25, imports: ["app.agent"] },
    { path: "backend/app/agent.py", loc: 80, symbol_count: 5, imports: ["app.models"] },
    { path: "frontend/src/App.jsx", loc: 4, symbol_count: 1, imports: ["./components/3DGraphCanvas.jsx"] },
    { path: "frontend/src/components/3DGraphCanvas.jsx", loc: 92, symbol_count: 2, imports: ["@react-three/fiber"] },
  ],
  symbols: [
    { name: "health", kind: "function", file: "backend/app/main.py", line: 250 },
    { name: "analyze_incident", kind: "function", file: "backend/app/agent.py", line: 43 },
    { name: "App", kind: "function", file: "frontend/src/App.jsx", line: 3 },
    { name: "ThreeGraphCanvas", kind: "function", file: "frontend/src/components/3DGraphCanvas.jsx", line: 47 },
  ],
  stats: { files: 6, symbols: 281, syntax_errors: 0, syntax_checked: 4, syntax_unsupported: 2 },
};

const FALLBACK_OVERVIEW = {
  active_incidents: [
    { id: "INC-1043", title: "Order lock contention", severity: "High", category: "DATABASE", status: "Investigating" },
    { id: "INC-1044", title: "Checkout network interruption", severity: "Medium", category: "NETWORK", status: "Monitoring" },
  ],
  recurring_patterns: [
    { title: "Timeouts across distinct systems", count: 3, note: "Check the failing dependency before reusing a fix." },
    { title: "Checkout resource pressure", count: 2, note: "Pool exhaustion and row locks need different remedies." },
  ],
  codebase: FALLBACK_GRAPH.stats,
  recent_fixes: [
    { id: "FIX-208", title: "Bounded gateway retries with idempotency", incident: "INC-1044", status: "Verified" },
    { id: "FIX-203", title: "Release connections on failure", incident: "INC-1042", status: "Verified" },
  ],
  graph: FALLBACK_GRAPH,
};

function messageFromBody(data, status) {
  if (typeof data?.detail === "string") return data.detail;
  if (typeof data?.message === "string") return data.message;
  return `Request failed (HTTP ${status}).`;
}

function StatusIndicator({ label, status }) {
  const tone = status === "online" || status === "configured" ? "bg-[#55A889]" : status === "reconnecting" ? "animate-pulse bg-[#D5A65B]" : "bg-[#6B7280]";
  return <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[9px] text-[#A2AAB6]"><i className={`size-1.5 rounded-full ${tone}`} />{label} {status}</span>;
}

function CommandPalette({ open, onClose, onNavigate, onDemo, onSearch }) {
  const [query, setQuery] = useState("");
  const options = [
    ...NAV_ITEMS.map(([id, label]) => ({ id: `nav-${id}`, label: `Go to ${label}`, action: () => onNavigate(id) })),
    ...DEMO_INCIDENTS.map((incident) => ({ id: incident.id, label: `Start ${incident.id} · ${incident.title}`, action: () => onDemo(incident.id) })),
    { id: "memory", label: "Search Hindsight memory", action: () => onNavigate("memory") },
    { id: "legacy-workflow", label: "Open verified fixture workflow", action: () => onNavigate("legacy") },
  ].filter((item) => item.label.toLowerCase().includes(query.toLowerCase()));
  return (
    <AnimatePresence>
      {open && <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-50 bg-black/60 p-4 pt-[15vh]" onClick={onClose}>
        <motion.div initial={{ y: -8, scale: 0.99 }} animate={{ y: 0, scale: 1 }} exit={{ y: -8 }} onClick={(event) => event.stopPropagation()} className="mx-auto max-w-xl overflow-hidden rounded-xl border border-white/10 bg-[#202630] shadow-2xl">
          <div className="flex items-center gap-2 border-b border-white/[0.07] px-4"><Search size={14} className="text-[#6B7280]" /><input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && query.trim()) { onSearch(query); onClose(); } }} placeholder="Jump to a section, search code, recall memory…" className="h-12 flex-1 bg-transparent text-xs text-[#F3F5F8] outline-none" /><kbd className="rounded border border-white/10 px-1.5 py-0.5 text-[9px] text-[#6B7280]">ESC</kbd></div>
          <div className="max-h-80 overflow-auto p-2">{options.map((item) => <button key={item.id} onClick={() => { item.action(); onClose(); }} className="flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left text-[11px] text-[#A2AAB6] hover:bg-white/[0.05] hover:text-white">{item.label}<ArrowRight size={12} /></button>)}{!options.length && <p className="p-5 text-center text-[10px] text-[#6B7280]">No commands match.</p>}</div>
          <form onSubmit={(event) => { event.preventDefault(); if (query.trim()) { onSearch(query); onClose(); } }} className="border-t border-white/[0.07] px-4 py-2 text-[9px] text-[#6B7280]">Tip: type a file or function name, then press Enter to search code.</form>
        </motion.div>
      </motion.div>}
    </AnimatePresence>
  );
}

export default function SentinelOpsShell() {
  const [activeSection, setActiveSection] = useState("overview");
  const [health, setHealth] = useState({ backend: { status: "reconnecting" }, hindsight: { status: "reconnecting" } });
  const [overview, setOverview] = useState(FALLBACK_OVERVIEW);
  const [graph, setGraph] = useState(FALLBACK_GRAPH);
  const [selectedNode, setSelectedNode] = useState(null);
  const [nodeDrawerOpen, setNodeDrawerOpen] = useState(false);
  const [incident, setIncident] = useState(null);
  const [connectionMessage, setConnectionMessage] = useState("");
  const [commandOpen, setCommandOpen] = useState(false);
  const [commandSearch, setCommandSearch] = useState("");
  const [queue, setQueue] = useState([]);
  const [queueOpen, setQueueOpen] = useState(false);
  const [demoBusy, setDemoBusy] = useState(false);
  const [nodeAnswer, setNodeAnswer] = useState("");

  const apiRequest = useCallback(async (path, options) => {
    let response;
    try {
      response = await fetch(`${API_ORIGIN}${path}`, options);
    } catch (error) {
      throw new Error(`Could not reach the API at ${API_ORIGIN || "/api"}. ${error.message}`);
    }
    const text = await response.text();
    const contentType = response.headers.get("content-type") || "";
    let data = {};
    if (text && contentType.includes("application/json")) {
      try {
        data = JSON.parse(text);
      } catch {
        throw new Error("The API returned invalid JSON.");
      }
    } else if (text && !response.ok) {
      throw new Error(`The API returned a non-JSON error page (HTTP ${response.status}).`);
    }
    if (!response.ok) throw new Error(messageFromBody(data, response.status));
    if (text && !contentType.includes("application/json")) throw new Error("The API returned a non-JSON response.");
    return data;
  }, []);

  const refreshBackend = useCallback(async () => {
    setHealth((current) => ({
      backend: { status: "reconnecting" },
      hindsight: { status: "reconnecting" },
    }));
    try {
      const [nextHealth, nextOverview, nextGraph] = await Promise.all([
        apiRequest("/api/sentinel/health"),
        apiRequest("/api/overview"),
        apiRequest("/api/codebase/project-graph"),
      ]);
      setHealth(nextHealth);
      setOverview(nextOverview);
      setGraph(nextGraph);
      setConnectionMessage(
        nextHealth.hindsight?.status === "demo"
          ? "Hindsight is not configured. Synthetic memory is available; demo incidents are never written to production memory."
          : nextHealth.hindsight?.status === "unavailable"
            ? "Hindsight is unreachable. Memory search will use isolated synthetic demo records."
            : "",
      );
    } catch (error) {
      setHealth({ backend: { status: "offline" }, hindsight: { status: "demo" } });
      setOverview(FALLBACK_OVERVIEW);
      setGraph(FALLBACK_GRAPH);
      setConnectionMessage(`Backend unavailable. Interactive demo data is active; reconnecting automatically. ${error.message}`);
    }
  }, [apiRequest]);

  useEffect(() => {
    refreshBackend();
    const timer = setInterval(refreshBackend, 30_000);
    return () => clearInterval(timer);
  }, [refreshBackend]);

  useEffect(() => {
    function onKeyDown(event) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setCommandOpen((current) => !current);
      }
      if (event.key === "Escape") {
        setCommandOpen(false);
        setQueueOpen(false);
        setNodeDrawerOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  async function startDemo(incidentId = "INC-1042") {
    const local = DEMO_INCIDENTS.find((item) => item.id === incidentId) || DEMO_INCIDENTS[0];
    setDemoBusy(true);
    setIncident({ ...local, synthetic: true, memory_write: false });
    setActiveSection("investigation");
    try {
      const scenario = await apiRequest(`/api/demo/scenarios/${incidentId}`, { method: "POST" });
      setIncident({ ...scenario, synthetic: true, memory_write: false });
      setConnectionMessage("");
    } catch {
      setConnectionMessage("Guided demo is running locally. Synthetic events remain isolated from Hindsight.");
    } finally {
      setDemoBusy(false);
    }
  }

  function selectNode(node) {
    setSelectedNode(node);
    setNodeAnswer("");
    setNodeDrawerOpen(Boolean(node));
  }

  const nodeNeighbors = useMemo(() => {
    if (!selectedNode) return { upstream: [], downstream: [] };
    return {
      upstream: graph.edges.filter((edge) => edge.target === selectedNode.id).map((edge) => edge.source),
      downstream: graph.edges.filter((edge) => edge.source === selectedNode.id).map((edge) => edge.target),
    };
  }, [graph.edges, selectedNode]);
  const relatedNodeIds = useMemo(() => {
    if (!selectedNode) return [];
    const related = new Set([selectedNode.id]);
    const pending = [selectedNode.id];
    while (pending.length) {
      const current = pending.pop();
      for (const edge of graph.edges) {
        const neighbor = edge.source === current ? edge.target : edge.target === current ? edge.source : null;
        if (neighbor && !related.has(neighbor)) {
          related.add(neighbor);
          pending.push(neighbor);
        }
      }
    }
    return [...related];
  }, [graph.edges, selectedNode]);

  function openCommandSearch(query) {
    setCommandSearch(query);
    setActiveSection("code");
  }

  const sections = {
    overview: <SentinelDashboard overview={overview} health={health} graph={graph} selected={selectedNode} relatedIds={relatedNodeIds} onSelect={selectNode} onNavigate={setActiveSection} onStartDemo={() => startDemo("INC-1042")} />,
    investigation: <InvestigationPanel key={`${incident?.id || "manual"}-${incident?.logs || ""}`} apiRequest={apiRequest} graph={graph} selected={selectedNode} onSelect={selectNode} incident={incident} onIncidentChange={setIncident} />,
    history: <HistoryMemoryPanel apiRequest={apiRequest} initialIncident={incident?.id || "INC-1042"} graph={graph} onSelect={selectNode} />,
    memory: <HistoryMemoryPanel apiRequest={apiRequest} initialIncident={incident?.id || "INC-1042"} mode="memory" graph={graph} onSelect={selectNode} />,
    code: <CodeIntelligencePanel apiRequest={apiRequest} graph={graph} selected={selectedNode} onSelect={selectNode} onOpenPlayground={() => setActiveSection("playground")} initialQuery={commandSearch} repoScanBase={API_ORIGIN} onQueue={(item) => setQueue((current) => [...current, item])} />,
    playground: <CodePlaygroundPanel apiRequest={apiRequest} graph={graph} selected={selectedNode} onSelect={selectNode} onQueue={(item) => setQueue((current) => [...current, item])} />,
    architecture: (
      <div className="space-y-4">
        <header><p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#6B91C9]">Live architecture</p><h1 className="mt-1 text-2xl font-semibold tracking-[-0.04em] text-[#F3F5F8]">System dependency graph</h1><p className="mt-1 text-xs text-[#A2AAB6]">Select a component to inspect dependents and open contextual questions.</p></header>
        <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_300px]">
          <div className="h-[min(68vh,720px)] min-h-[420px] overflow-hidden rounded-xl border border-white/[0.07] bg-[#202630]"><ThreeGraphCanvas nodes={graph.nodes} edges={graph.edges} selected={selectedNode} onSelect={selectNode} relatedIds={relatedNodeIds} /></div>
          <aside className="rounded-xl border border-white/[0.07] bg-[#202630] p-4"><h2 className="text-xs font-semibold text-[#F3F5F8]">Semantic legend</h2><div className="mt-3 space-y-2">{[["#6B91C9", "Modified file"], ["#D66D72", "Syntax error"], ["#D5A65B", "Potential issue / blast radius"], ["#9B7EDE", "Under investigation"], ["#55A889", "Successfully validated"], ["#6B7280", "Unchanged component"]].map(([color, label]) => <p key={label} className="flex items-center gap-2 text-[10px] text-[#A2AAB6]"><i className="size-2 rounded-full" style={{ backgroundColor: color }} />{label}</p>)}</div><div className="mt-5 border-t border-white/[0.07] pt-4"><p className="text-[9px] uppercase tracking-[0.14em] text-[#6B7280]">Selected component</p><p className="mt-2 break-all font-mono text-[11px] text-[#D8DEE8]">{selectedNode?.path || "Select a node in the graph"}</p><p className="mt-2 text-[10px] text-[#A2AAB6]">Upstream: {nodeNeighbors.upstream.join(", ") || "—"}</p><p className="mt-1 text-[10px] text-[#A2AAB6]">Downstream: {nodeNeighbors.downstream.join(", ") || "—"}</p></div></aside>
        </div>
      </div>
    ),
    legacy: <LegacyIncidentWorkspace />,
  };

  return (
    <div className="min-h-screen bg-[#171A21] pb-16 text-[#F3F5F8]">
      <header className="sticky top-0 z-20 border-b border-white/[0.07] bg-[#171A21]/95 backdrop-blur-xl">
        <div className="mx-auto flex min-h-14 max-w-[1600px] items-center gap-3 px-4 lg:px-7">
          <a href="/" className="flex shrink-0 items-center gap-2 text-sm font-semibold tracking-[-0.03em]"><span className="grid size-7 place-items-center rounded-lg border border-[#6B91C9]/30 bg-[#6B91C9]/10 text-[#9BB6DF]"><Activity size={14} /></span>SentinelOps<span className="hidden text-[9px] font-normal text-[#6B7280] sm:inline">INCIDENT INTELLIGENCE</span></a>
          <div className="ml-auto hidden items-center gap-3 lg:flex"><StatusIndicator label="API" status={health.backend.status} /><span className="h-3 w-px bg-white/10" /><StatusIndicator label="Hindsight" status={health.hindsight.status} />{health.model && <span className="max-w-40 truncate text-[9px] text-[#6B7280]">{health.model}</span>}</div>
          <button onClick={() => setCommandOpen(true)} className="ml-auto inline-flex h-8 items-center gap-2 rounded-lg border border-white/[0.08] bg-white/[0.025] px-2.5 text-[10px] text-[#A2AAB6] hover:text-white lg:ml-0"><Command size={12} /><span className="hidden sm:inline">Command</span><kbd className="rounded border border-white/10 px-1 py-0.5 text-[8px]">⌘K</kbd></button>
          <button onClick={() => startDemo("INC-1042")} disabled={demoBusy} className="hidden h-8 items-center gap-1.5 rounded-lg bg-[#6B91C9] px-3 text-[10px] font-semibold text-[#101720] hover:bg-[#84A6D8] disabled:opacity-50 sm:inline-flex"><PlayIcon /> Guided demo</button>
          <button onClick={refreshBackend} className="grid size-8 place-items-center rounded-lg border border-white/[0.08] text-[#A2AAB6] hover:text-white" aria-label="Reconnect services"><Activity size={13} /></button>
        </div>
        <nav aria-label="Main sections" className="mx-auto flex max-w-[1600px] gap-1 overflow-x-auto px-3 pb-2 lg:px-6">
          {NAV_ITEMS.map(([id, label, Icon]) => <button key={id} onClick={() => setActiveSection(id)} className={`relative inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-2 text-[10px] transition ${activeSection === id ? "text-[#F3F5F8]" : "text-[#6B7280] hover:text-[#A2AAB6]"}`}>{activeSection === id && <motion.span layoutId="sentinel-nav" className="absolute inset-0 rounded-lg border border-white/[0.08] bg-white/[0.04]" transition={{ type: "spring", stiffness: 420, damping: 32 }} />}<Icon size={12} className="relative" /><span className="relative">{label}</span></button>)}
        </nav>
      </header>

      <main className="mx-auto max-w-[1600px] px-4 py-5 lg:px-7 lg:py-7">
        {connectionMessage && <div role="status" className="mb-4 flex items-start justify-between gap-3 rounded-lg border border-[#D5A65B]/25 bg-[#D5A65B]/[0.05] px-3 py-2.5 text-[10px] leading-5 text-[#D5A65B]"><span>{connectionMessage}</span><button aria-label="Dismiss service message" onClick={() => setConnectionMessage("")}><X size={13} /></button></div>}
        <Suspense fallback={<div className="grid min-h-64 place-items-center text-xs text-[#6B7280]">Loading workspace…</div>}>
          {sections[activeSection] || sections.overview}
        </Suspense>
      </main>

      <footer className="fixed inset-x-0 bottom-0 z-20 border-t border-white/[0.07] bg-[#171A21]/95 backdrop-blur-xl">
        <div className="mx-auto flex h-12 max-w-[1600px] items-center gap-3 px-4 lg:px-7">
          <span className="inline-flex items-center gap-1.5 text-[9px] text-[#A2AAB6]"><span className={`size-1.5 rounded-full ${incident?.synthetic ? "bg-[#D5A65B]" : "bg-[#55A889]"}`} />{incident?.id || "No active investigation"}</span>
          {incident?.synthetic && <span className="hidden rounded border border-[#D5A65B]/25 px-1.5 py-0.5 text-[8px] uppercase tracking-[0.12em] text-[#D5A65B] sm:inline">Synthetic sandbox</span>}
          <span className="ml-auto hidden text-[9px] text-[#6B7280] md:inline">{queue.length ? `${queue.length} queued change${queue.length === 1 ? "" : "s"}` : "Workspace ready"}</span>
          <button onClick={() => setQueueOpen(true)} className="inline-flex h-8 items-center gap-2 rounded-lg border border-white/[0.08] px-2.5 text-[10px] text-[#A2AAB6] hover:text-white"><GitBranch size={12} /> Patch queue <span className="rounded-full bg-white/[0.08] px-1.5 py-0.5 font-mono text-[9px]">{queue.length}</span></button>
          {incident && <button onClick={() => setIncident(null)} className="hidden text-[9px] text-[#6B7280] hover:text-white sm:block">Clear incident</button>}
        </div>
      </footer>

      <AnimatePresence>
        {queueOpen && <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-40 bg-black/55" onClick={() => setQueueOpen(false)}>
          <motion.aside initial={{ x: "100%" }} animate={{ x: 0 }} exit={{ x: "100%" }} transition={{ type: "spring", stiffness: 420, damping: 36 }} onClick={(event) => event.stopPropagation()} className="absolute inset-y-0 right-0 w-[min(420px,95vw)] border-l border-white/10 bg-[#202630] p-5 shadow-2xl">
            <div className="flex items-center justify-between"><div><p className="text-[9px] uppercase tracking-[0.16em] text-[#6B91C9]">Change control</p><h2 className="mt-1 text-base font-semibold">Patch queue</h2></div><button onClick={() => setQueueOpen(false)} aria-label="Close patch queue" className="rounded border border-white/10 p-1.5 text-[#A2AAB6]"><X size={14} /></button></div>
            <p className="mt-2 text-[10px] leading-5 text-[#A2AAB6]">Review each proposed item before exporting it. Nothing is applied automatically.</p>
            <div className="mt-4 space-y-2">{queue.map((item, index) => <div key={`${item}-${index}`} className="flex items-center gap-3 rounded-lg border border-white/[0.06] bg-[#171A21] p-3"><span className="grid size-6 place-items-center rounded bg-[#6B91C9]/10 text-[9px] text-[#9BB6DF]">{index + 1}</span><span className="min-w-0 flex-1 truncate font-mono text-[10px] text-[#D8DEE8]">{item}</span><button onClick={() => setQueue((current) => current.filter((_, position) => position !== index))} className="text-[#6B7280] hover:text-[#D66D72]"><X size={12} /></button></div>)}</div>
            {!queue.length && <div className="mt-8 rounded-lg border border-dashed border-white/10 p-6 text-center"><Plus size={18} className="mx-auto text-[#6B7280]" /><p className="mt-2 text-[11px] text-[#A2AAB6]">No changes queued.</p><p className="mt-1 text-[9px] text-[#6B7280]">Queue a candidate from the code workspace.</p></div>}
            {!!queue.length && <button onClick={() => { navigator.clipboard?.writeText(queue.join("\n")); setQueueOpen(false); }} className="mt-4 h-9 w-full rounded-lg bg-[#6B91C9] text-[10px] font-semibold text-[#101720]">Copy queue summary</button>}
          </motion.aside>
        </motion.div>}
        {nodeDrawerOpen && selectedNode && <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-30 bg-black/45" onClick={() => setNodeDrawerOpen(false)}>
          <motion.aside initial={{ x: "100%" }} animate={{ x: 0 }} exit={{ x: "100%" }} transition={{ type: "spring", stiffness: 420, damping: 36 }} onClick={(event) => event.stopPropagation()} className="absolute inset-y-0 right-0 w-[min(390px,94vw)] border-l border-white/10 bg-[#202630] p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-2"><div><p className="text-[9px] uppercase tracking-[0.16em] text-[#6B91C9]">Ask SentinelOps</p><h2 className="mt-2 break-all font-mono text-sm text-[#F3F5F8]">{selectedNode.path || selectedNode.name}</h2></div><button onClick={() => setNodeDrawerOpen(false)} aria-label="Close node context" className="rounded border border-white/10 p-1.5 text-[#A2AAB6]"><X size={13} /></button></div>
            <p className="mt-3 text-[10px] leading-5 text-[#A2AAB6]">{selectedNode.loc ?? selectedNode.weight ?? 0} LOC · {selectedNode.symbols ?? 0} symbols · {selectedNode.impact ?? 0}% indexed impact.</p>
            <div className="mt-5 space-y-2">{["What broke here before?", "Who depends on this file?", "Simulate a timeout here"].map((question) => <button key={question} onClick={() => setNodeAnswer(`${question} Current evidence links ${nodeNeighbors.upstream.length} upstream and ${nodeNeighbors.downstream.length} downstream component(s). Check the citations before drawing a root-cause conclusion.`)} className="w-full rounded-lg border border-white/[0.07] bg-[#171A21] p-3 text-left text-[10px] text-[#A2AAB6] hover:text-white">{question}</button>)}</div>
            {nodeAnswer && <p className="mt-3 rounded-lg border border-[#6B91C9]/20 bg-[#6B91C9]/[0.05] p-3 text-[10px] leading-5 text-[#B6C8E6]">{nodeAnswer}</p>}
            <div className="mt-5 border-t border-white/[0.07] pt-4"><p className="text-[9px] uppercase tracking-wider text-[#6B7280]">Dependency context</p><p className="mt-2 text-[10px] text-[#A2AAB6]">Upstream: {nodeNeighbors.upstream.join(", ") || "No indexed callers"}</p><p className="mt-1 text-[10px] text-[#A2AAB6]">Downstream: {nodeNeighbors.downstream.join(", ") || "No indexed imports"}</p></div>
          </motion.aside>
        </motion.div>}
      </AnimatePresence>

      <CommandPalette open={commandOpen} onClose={() => setCommandOpen(false)} onNavigate={setActiveSection} onDemo={startDemo} onSearch={openCommandSearch} />
    </div>
  );
}

function PlayIcon() {
  return <span className="grid size-4 place-items-center rounded-full bg-black/10 text-[8px]">▶</span>;
}
