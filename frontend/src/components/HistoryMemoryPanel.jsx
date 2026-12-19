import { useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowDown, BookOpen, Search, X } from "lucide-react";
import LazyGraphCanvas from "./LazyGraphCanvas.jsx";

const HISTORY_TABS = ["Timeline", "Error History", "Root Cause History", "Resolution History", "Prevention Tracker", "Recurrence Analysis"];
const DEMO_INCIDENTS = [
  { id: "INC-1042", title: "Checkout database timeout", category: "DATABASE", date: "Dec 01", status: "Verified" },
  { id: "INC-1043", title: "Order lock contention", category: "DATABASE", date: "Dec 08", status: "Verified" },
  { id: "INC-1044", title: "Checkout network interruption", category: "NETWORK", date: "Dec 15", status: "Monitoring" },
];
const MEMORY_FILTERS = ["Historical Incidents", "Failed Attempts", "Verified Fixes", "Prevention Strategies", "Organizational Lessons"];
const LIFECYCLE_SECTIONS = [
  ["incident_info", "Incident Info"],
  ["root_cause", "Root Cause"],
  ["evidence", "Evidence"],
  ["failed_attempts", "Failed Attempts"],
  ["successful_resolutions", "Successful Resolutions"],
  ["verified_resolutions", "Verified Resolutions"],
  ["prevention", "Prevention"],
  ["lessons_learned", "Lessons Learned"],
];

export default function HistoryMemoryPanel({ apiRequest, initialIncident = "INC-1042", mode = "history", graph, onSelect }) {
  const [activeTab, setActiveTab] = useState(HISTORY_TABS[0]);
  const [selectedIncident, setSelectedIncident] = useState(initialIncident);
  const [memoryQuery, setMemoryQuery] = useState("");
  const [filters, setFilters] = useState(["Historical Incidents", "Verified Fixes"]);
  const [memory, setMemory] = useState(null);
  const [memoryWarning, setMemoryWarning] = useState("");
  const [lifecycle, setLifecycle] = useState(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [replay, setReplay] = useState(0);
  const incidents = DEMO_INCIDENTS;
  const selected = useMemo(() => incidents.find((item) => item.id === selectedIncident) || incidents[0], [selectedIncident]);

  async function searchMemory(event) {
    event?.preventDefault();
    if (!memoryQuery.trim()) {
      setMemoryWarning("Enter a phrase to search organizational memory.");
      return;
    }
    setBusy(true);
    setMemoryWarning("");
    try {
      const result = await apiRequest("/api/memories/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: memoryQuery, filters }),
      });
      setMemory(result);
      setMemoryWarning(result.warning || "");
    } catch (error) {
      setMemory({
        source: "demo",
        synthetic: true,
        results: incidents
          .filter((item) => `${item.title} ${item.category}`.toLowerCase().includes(memoryQuery.toLowerCase().split(" ")[0]))
          .map((item) => ({ id: item.id, incident_id: item.id, kind: "Historical Incidents", text: item.title, source_ids: [`memory-demo-${item.id.toLowerCase()}`], score: 0.5 })),
      });
      setMemoryWarning(`Memory API unavailable; showing isolated demo results. ${error.message}`);
    } finally {
      setBusy(false);
    }
  }

  async function openLifecycle(incidentId) {
    setSelectedIncident(incidentId);
    setDrawerOpen(true);
    try {
      const result = await apiRequest(`/api/incidents/${incidentId}/lifecycle`);
      setLifecycle(result.lifecycle);
    } catch {
      setLifecycle(null);
      setMemoryWarning("Lifecycle service is offline; this synthetic record is available in demo mode.");
    }
  }

  function toggleFilter(filter) {
    setFilters((current) => current.includes(filter) ? current.filter((value) => value !== filter) : [...current, filter]);
  }

  const results = memory?.results || [];
  const replayLabels = ["T+0s · First error", "Forensics", "Failed attempt", "Code fix", "Verified"];
  const replayNodes = graph?.nodes.map((node, index) => {
    if (index !== 1 || replay === 0) return node;
    return { ...node, status: replay === 1 ? "investigating" : replay === 2 ? "issue" : replay === 3 ? "modified" : "validated" };
  }) || [];

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#6B91C9]">{mode === "memory" ? "Organizational memory" : "Incident history"}</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-[-0.04em] text-[#F3F5F8]">{mode === "memory" ? "Memory explorer" : "Patterns worth remembering"}</h1>
          <p className="mt-1 text-xs text-[#A2AAB6]">Keep similar symptoms separate from verified shared causes.</p>
        </div>
        <span className="rounded border border-[#D5A65B]/30 bg-[#D5A65B]/[0.06] px-2 py-1 text-[9px] uppercase tracking-[0.14em] text-[#D5A65B]">
          {memory?.source === "hindsight" ? "Hindsight connected" : "Demo memory · synthetic"}
        </span>
      </header>

      {mode === "history" ? (
        <>
        <section className="rounded-xl border border-white/[0.07] bg-[#202630] p-4">
          <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-xs font-semibold text-[#F3F5F8]">Incident time travel</h2><p className="mt-1 text-[9px] text-[#6B7280]">Replay the investigation from first error through verification.</p></div><span className="font-mono text-[9px] text-[#A2AAB6]">{replayLabels[replay]}</span></div>
          <input aria-label="History replay stage" type="range" min="0" max="4" value={replay} onChange={(event) => setReplay(Number(event.target.value))} className="mt-3 w-full accent-[#6B91C9]" />
          <div className="mt-1 flex justify-between text-[8px] text-[#6B7280]">{replayLabels.map((label) => <span key={label}>{label.split(" · ")[0]}</span>)}</div>
          {graph && <div className="mt-3 h-40 overflow-hidden rounded-lg border border-white/[0.05] bg-[#171A21]"><LazyGraphCanvas nodes={replayNodes} edges={graph.edges} onSelect={onSelect} /></div>}
        </section>
        <section className="rounded-xl border border-white/[0.07] bg-[#202630] p-4">
          <div className="flex flex-wrap gap-1 border-b border-white/[0.07] pb-3">
            {HISTORY_TABS.map((tab) => <button key={tab} onClick={() => setActiveTab(tab)} className={`rounded-md px-2.5 py-1.5 text-[10px] transition ${activeTab === tab ? "bg-[#6B91C9]/15 text-[#B6C8E6]" : "text-[#6B7280] hover:text-[#F3F5F8]"}`}>{tab}</button>)}
          </div>
          {activeTab === "Recurrence Analysis" ? (
            <div className="mt-4 space-y-3">
              <p className="text-[10px] uppercase tracking-[0.16em] text-[#D5A65B]">Déjà Vu · evidence-led comparison</p>
              <div className="grid gap-3 lg:grid-cols-2">
                {incidents.slice(1).map((incident) => (
                  <article key={incident.id} className="rounded-xl border border-white/[0.06] bg-[#171A21] p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div><p className="font-mono text-[10px] text-[#6B91C9]">{incident.id} ↔ INC-1042</p><h2 className="mt-1 text-xs font-semibold text-[#F3F5F8]">{incident.title}</h2></div>
                      <span className="rounded-full border border-[#D5A65B]/30 px-2 py-1 font-mono text-[10px] text-[#D5A65B]">{incident.id === "INC-1043" ? "89%" : "62%"} match</span>
                    </div>
                    <div className="mt-4 grid gap-2 sm:grid-cols-2">
                      <div className="rounded-lg border border-[#55A889]/15 bg-[#55A889]/[0.04] p-3"><p className="text-[9px] uppercase tracking-wider text-[#77C5A6]">What’s similar</p><p className="mt-1 text-[10px] leading-4 text-[#A2AAB6]">{incident.id === "INC-1043" ? "Checkout stalled while database work was in flight." : "Timeout language appears in both traces."}</p></div>
                      <div className="rounded-lg border border-white/[0.06] p-3"><p className="text-[9px] uppercase tracking-wider text-[#6B91C9]">What’s different</p><p className="mt-1 text-[10px] leading-4 text-[#A2AAB6]">{incident.id === "INC-1043" ? "Row-lock wait, not exhausted pool." : "A remote payment gateway reset, not database acquisition."}</p></div>
                      <div className="rounded-lg border border-[#D66D72]/20 bg-[#D66D72]/[0.04] p-3"><p className="text-[9px] uppercase tracking-wider text-[#E69BA0]">What failed last time</p><p className="mt-1 text-[10px] leading-4 text-[#A2AAB6]">{incident.id === "INC-1043" ? "Adding connections did not reduce lock duration." : "Do not blindly apply INC-1042’s database-pool fix to this network incident."}</p></div>
                      <div className="rounded-lg border border-[#55A889]/15 bg-[#55A889]/[0.04] p-3"><p className="text-[9px] uppercase tracking-wider text-[#77C5A6]">Verified fix from history</p><p className="mt-1 text-[10px] leading-4 text-[#A2AAB6]">{incident.id === "INC-1043" ? "Shorten transaction scope; move external calls outside the lock." : "Use bounded gateway retries with idempotency protection."}</p></div>
                    </div>
                    <button onClick={() => openLifecycle(incident.id)} className="mt-3 text-[10px] text-[#A2AAB6] hover:text-white">Open lifecycle record <ArrowDown size={11} className="ml-1 inline" /></button>
                  </article>
                ))}
              </div>
            </div>
          ) : (
            <div className="mt-4 grid gap-2 md:grid-cols-3">
              {incidents.map((incident, index) => {
                const text = activeTab === "Timeline" ? `${incident.date} · ${incident.status}`
                  : activeTab === "Error History" ? `${incident.category} · timeout/connection signals`
                  : activeTab === "Root Cause History" ? ["Pool saturation", "Long-running row lock", "Remote gateway reset"][index]
                  : activeTab === "Resolution History" ? ["Release connections on failure", "Shorten transaction scope", "Bounded retries with idempotency"][index]
                  : ["Alert at 80% pool use", "Track lock-wait age", "Monitor gateway reset rate"][index];
                return <button key={incident.id} onClick={() => openLifecycle(incident.id)} className="rounded-lg border border-white/[0.06] bg-[#171A21] p-3 text-left hover:border-white/[0.12]">
                  <span className="font-mono text-[9px] text-[#6B91C9]">{incident.id} · {incident.category}</span>
                  <p className="mt-1 text-[11px] font-medium text-[#F3F5F8]">{incident.title}</p>
                  <p className="mt-2 text-[10px] leading-4 text-[#A2AAB6]">{text}</p>
                </button>;
              })}
            </div>
          )}
        </section>
        </>
      ) : (
        <section className="rounded-xl border border-white/[0.07] bg-[#202630] p-4">
          <form onSubmit={searchMemory} className="flex gap-2">
            <div className="relative min-w-0 flex-1">
              <Search size={14} className="absolute left-3 top-3 text-[#6B7280]" />
              <input value={memoryQuery} onChange={(event) => setMemoryQuery(event.target.value)} placeholder="Search past incidents, failed attempts, verified fixes…" className="h-10 w-full rounded-lg border border-white/[0.07] bg-[#171A21] pl-9 pr-3 text-xs text-[#F3F5F8] outline-none focus:border-[#6B91C9]/50" />
            </div>
            <button disabled={busy} className="h-10 rounded-lg bg-[#6B91C9] px-4 text-[11px] font-semibold text-[#101720] disabled:opacity-50">{busy ? "Searching…" : "Search"}</button>
          </form>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {MEMORY_FILTERS.map((filter) => <button key={filter} onClick={() => toggleFilter(filter)} className={`rounded-full border px-2.5 py-1 text-[9px] ${filters.includes(filter) ? "border-[#6B91C9]/40 bg-[#6B91C9]/10 text-[#B6C8E6]" : "border-white/[0.07] text-[#6B7280]"}`}>{filter}</button>)}
          </div>
          {memoryWarning && <p role="status" className="mt-3 rounded border border-[#D5A65B]/25 bg-[#D5A65B]/[0.04] px-3 py-2 text-[10px] text-[#D5A65B]">{memoryWarning}</p>}
          {memory && <div className="mt-4 space-y-2">
            {results.map((item) => <button key={item.id} onClick={() => openLifecycle(item.incident_id)} className="flex w-full items-start gap-3 rounded-lg border border-white/[0.06] bg-[#171A21] p-3 text-left hover:border-white/[0.12]">
              <BookOpen size={13} className="mt-0.5 shrink-0 text-[#6B91C9]" />
              <span className="min-w-0 flex-1"><span className="flex flex-wrap items-center gap-2 text-[10px] text-[#6B91C9]">{item.incident_id} · {item.kind}<span className="font-mono text-[#6B7280]">score {Math.round((item.score || 0) * 100)}%</span></span><span className="mt-1 block text-[11px] leading-5 text-[#D8DEE8]">{item.text}</span><span className="mt-1 block font-mono text-[9px] text-[#6B7280]">Sources: {(item.source_ids || []).join(", ")}</span></span>
            </button>)}
            {!results.length && <p className="py-8 text-center text-xs text-[#6B7280]">No matching memories for those filters.</p>}
          </div>}
        </section>
      )}

      <AnimatePresence>
        {drawerOpen && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-40 bg-black/55" onClick={() => setDrawerOpen(false)}>
            <motion.aside initial={{ x: "100%" }} animate={{ x: 0 }} exit={{ x: "100%" }} transition={{ type: "spring", stiffness: 420, damping: 36 }} role="dialog" aria-modal="true" aria-label="Incident lifecycle" onClick={(event) => event.stopPropagation()} className="absolute inset-y-0 right-0 w-[min(520px,96vw)] overflow-auto border-l border-white/10 bg-[#202630] p-5 shadow-2xl">
              <div className="flex items-start justify-between gap-3"><div><p className="text-[9px] uppercase tracking-[0.18em] text-[#6B91C9]">Incident lifecycle</p><h2 className="mt-1 font-mono text-lg text-[#F3F5F8]">{selectedIncident}</h2></div><button onClick={() => setDrawerOpen(false)} aria-label="Close lifecycle drawer" className="rounded border border-white/10 p-1.5 text-[#A2AAB6]"><X size={14} /></button></div>
              <p className="mt-2 rounded border border-[#D5A65B]/25 bg-[#D5A65B]/[0.04] px-3 py-2 text-[9px] uppercase tracking-[0.12em] text-[#D5A65B]">Synthetic demo record · source IDs preserved</p>
              <div className="mt-4 space-y-2">
                {LIFECYCLE_SECTIONS.map(([key, title]) => {
                  const section = lifecycle?.[key];
                  const items = Array.isArray(section) ? section : section ? [section] : [];
                  return <details key={key} open={key === "incident_info" || key === "root_cause"} className="rounded-lg border border-white/[0.06] bg-[#171A21]">
                    <summary className="cursor-pointer px-3 py-2.5 text-[11px] font-medium text-[#F3F5F8]">{title}</summary>
                    <div className="space-y-2 px-3 pb-3">
                      {items.length ? items.map((item, index) => {
                        const text = typeof item === "string" ? item : item.text || JSON.stringify(item);
                        return <div key={`${key}-${index}`} className="rounded border border-white/[0.04] bg-[#202630] p-2 text-[10px] leading-4 text-[#A2AAB6]">{text}{item.source_id && <p className="mt-1 font-mono text-[9px] text-[#6B91C9]">{item.source_id}</p>}</div>;
                      }) : <p className="text-[10px] text-[#6B7280]">No entry in this demo record.</p>}
                    </div>
                  </details>;
                })}
              </div>
              {lifecycle?.source_ids && <p className="mt-4 font-mono text-[9px] leading-4 text-[#6B7280]">Record sources: {lifecycle.source_ids.join(", ")}</p>}
            </motion.aside>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
