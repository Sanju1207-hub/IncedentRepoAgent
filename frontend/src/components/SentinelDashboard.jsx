import { Activity, ArrowRight, CheckCircle2, Clock3, Layers3, Network, ShieldAlert, Sparkles } from "lucide-react";
import ThreeGraphCanvas from "./LazyGraphCanvas.jsx";

function HealthChip({ label, status }) {
  const good = status === "online" || status === "configured";
  return (
    <span className="inline-flex items-center gap-2 rounded-full border border-white/[0.08] bg-white/[0.025] px-2.5 py-1 text-[10px] text-[#A2AAB6]">
      <span className={`size-1.5 rounded-full ${good ? "bg-[#55A889]" : status === "reconnecting" ? "animate-pulse bg-[#D5A65B]" : "bg-[#6B7280]"}`} />
      {label} · {status}
    </span>
  );
}

function BentoCard({ className = "", children }) {
  return <section className={`rounded-xl border border-white/[0.07] bg-[#202630] p-4 shadow-[0_1px_0_rgba(255,255,255,0.02)_inset] ${className}`}>{children}</section>;
}

export default function SentinelDashboard({
  overview,
  health,
  graph,
  selected,
  relatedIds,
  onSelect,
  onNavigate,
  onStartDemo,
}) {
  const stats = overview?.codebase || { files: 0, symbols: 0, syntax_errors: 0 };
  const incidents = overview?.active_incidents || [];
  const fixes = overview?.recent_fixes || [];
  const patterns = overview?.recurring_patterns || [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#6B91C9]">Mission control</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-[-0.04em] text-[#F3F5F8]">Good evening, on-call.</h1>
          <p className="mt-1 text-xs text-[#A2AAB6]">Evidence first. Keep each incident’s context attached to the fix.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <HealthChip label="Backend" status={health?.backend?.status || "reconnecting"} />
          <HealthChip label="Hindsight" status={health?.hindsight?.status || "reconnecting"} />
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <BentoCard className="xl:col-span-2">
          <div className="mb-4 flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-medium text-[#F3F5F8]"><Activity size={14} className="text-[#D66D72]" /> Active incidents</div>
            <button onClick={() => onNavigate("investigation")} className="text-[10px] text-[#A2AAB6] hover:text-white">Open investigation <ArrowRight size={12} className="ml-1 inline" /></button>
          </div>
          <div className="space-y-2">
            {incidents.map((incident) => (
              <button key={incident.id} onClick={() => onNavigate("investigation")} className="flex w-full items-center gap-3 rounded-lg border border-white/[0.05] bg-[#171A21] p-3 text-left transition hover:border-white/[0.12]">
                <span className={`size-2 rounded-full ${incident.severity === "High" ? "bg-[#D66D72]" : "bg-[#D5A65B]"}`} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs text-[#F3F5F8]">{incident.title}</span>
                  <span className="mt-1 block font-mono text-[10px] text-[#6B7280]">{incident.id} · {incident.category}</span>
                </span>
                <span className="text-[10px] text-[#A2AAB6]">{incident.status}</span>
              </button>
            ))}
          </div>
          <button onClick={onStartDemo} className="mt-3 inline-flex h-9 items-center gap-2 rounded-lg bg-[#6B91C9] px-3 text-[11px] font-semibold text-[#101720] transition hover:bg-[#84A6D8]">
            <Sparkles size={13} /> Guided demo mode
          </button>
          <p className="mt-2 text-[9px] uppercase tracking-[0.15em] text-[#D5A65B]">Synthetic sandbox · isolated from Hindsight writes</p>
        </BentoCard>

        <BentoCard>
          <div className="flex items-center gap-2 text-xs font-medium text-[#F3F5F8]"><Layers3 size={14} className="text-[#6B91C9]" /> Codebase health</div>
          <p className="mt-5 font-mono text-3xl tracking-tight text-[#F3F5F8]">{stats.files}</p>
          <div className="mt-1 flex justify-between text-[10px] text-[#A2AAB6]"><span>Indexed files</span><span>{stats.symbols} symbols</span></div>
          <div className="mt-4 border-t border-white/[0.06] pt-3 text-[10px]">
            <span className={stats.syntax_errors ? "text-[#D66D72]" : "text-[#55A889]"}>{stats.syntax_errors ? `${stats.syntax_errors} detected syntax errors` : "No detected syntax errors"}</span>
            {!!stats.syntax_unsupported && <p className="mt-1 text-[9px] text-[#6B7280]">{stats.syntax_unsupported} JSX/TSX files are not syntax-checked.</p>}
            <button onClick={() => onNavigate("code")} className="float-right text-[#A2AAB6] hover:text-white">Inspect</button>
          </div>
        </BentoCard>

        <BentoCard>
          <div className="flex items-center gap-2 text-xs font-medium text-[#F3F5F8]"><ShieldAlert size={14} className="text-[#D5A65B]" /> Recurring patterns</div>
          <div className="mt-4 space-y-3">
            {patterns.slice(0, 2).map((pattern) => (
              <div key={pattern.title}>
                <div className="flex justify-between gap-2 text-[11px] text-[#F3F5F8]"><span className="line-clamp-1">{pattern.title}</span><span className="font-mono text-[#D5A65B]">{pattern.count}×</span></div>
                <p className="mt-1 line-clamp-2 text-[10px] leading-4 text-[#A2AAB6]">{pattern.note}</p>
              </div>
            ))}
          </div>
          <button onClick={() => onNavigate("history")} className="mt-3 text-[10px] text-[#A2AAB6] hover:text-white">Recurrence analysis <ArrowRight size={12} className="ml-1 inline" /></button>
        </BentoCard>

        <BentoCard className="md:col-span-2 xl:col-span-2">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-medium text-[#F3F5F8]"><Network size={14} className="text-[#6B91C9]" /> Architecture preview</div>
            <button onClick={() => onNavigate("architecture")} className="text-[10px] text-[#A2AAB6] hover:text-white">Explore graph <ArrowRight size={12} className="ml-1 inline" /></button>
          </div>
          <div className="h-52 overflow-hidden rounded-lg border border-white/[0.05] bg-[#171A21]">
            <ThreeGraphCanvas nodes={graph.nodes} edges={graph.edges} selected={selected} onSelect={onSelect} relatedIds={relatedIds} />
          </div>
          <p className="mt-2 text-[10px] text-[#6B7280]">Indexed project graph · select a node to open its context.</p>
        </BentoCard>

        <BentoCard className="md:col-span-2 xl:col-span-2">
          <div className="mb-3 flex items-center gap-2 text-xs font-medium text-[#F3F5F8]"><CheckCircle2 size={14} className="text-[#55A889]" /> Recent verified fixes</div>
          <div className="grid gap-2 sm:grid-cols-2">
            {fixes.map((fix) => (
              <button key={fix.id} onClick={() => onNavigate("history")} className="rounded-lg border border-white/[0.05] bg-[#171A21] p-3 text-left hover:border-white/[0.12]">
                <span className="flex items-center justify-between text-[10px] text-[#6B7280]"><span className="font-mono">{fix.id} · {fix.incident}</span><span className="text-[#55A889]">{fix.status}</span></span>
                <span className="mt-2 block text-[11px] text-[#F3F5F8]">{fix.title}</span>
              </button>
            ))}
          </div>
          <p className="mt-3 flex items-center gap-1 text-[10px] text-[#6B7280]"><Clock3 size={11} /> Demo entries are marked synthetic until a memory service is configured.</p>
        </BentoCard>
      </div>
    </div>
  );
}
