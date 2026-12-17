import { AlertTriangle, ArrowDownToLine, ShieldCheck } from "lucide-react";

import { Badge } from "./ui/Badge.jsx";

export default function TriagePanel({ decision, forensics, scenario }) {
  const score = decision?.blast_radius_score ?? 0;
  const rollback = decision?.strategy === "ROLLBACK" || scenario === "rollback";

  return (
    <aside className="flex flex-col border-t border-[#27272A] bg-[#111113] xl:border-t-0 xl:border-l">
      <div className="flex h-11 items-center border-b border-[#27272A] px-4">
        <h2 className="text-xs font-semibold text-zinc-200">Triage</h2>
      </div>

      <div className="flex flex-col gap-5 p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] text-label">Risk level</span>
          <Badge tone={decision?.risk_level === "HIGH" ? "amber" : decision ? "neutral" : "neutral"}>
            {decision?.risk_level || "Pending"}
          </Badge>
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between text-[11px]">
            <span className="text-label">Blast radius</span>
            <span className="font-mono tabular-nums text-zinc-300">
              {decision ? `${score} / 100` : "--"}
            </span>
          </div>
          <div
            className="h-1.5 overflow-hidden rounded-sm bg-zinc-800"
            role="progressbar"
            aria-label="Blast radius score"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={decision ? score : 0}
          >
            <div
              className={`h-full rounded-sm transition-[width] duration-200 ease-out ${score >= 80 ? "bg-amber-500" : "bg-zinc-400"}`}
              style={{ width: `${decision ? score : 0}%` }}
            />
          </div>
          <p className="mt-1.5 text-[10px] text-label">Agent assessment</p>
        </div>

        <div className={`rounded-md border p-3 ${rollback ? "border-amber-900/70 bg-amber-950/20" : "border-zinc-800 bg-[#0A0A0B]"}`}>
          <div className="flex items-center gap-2">
            {rollback ? (
              <AlertTriangle size={14} className="text-amber-400" aria-hidden="true" />
            ) : (
              <ShieldCheck size={14} className="text-zinc-400" aria-hidden="true" />
            )}
            <span className={`text-xs font-medium ${rollback ? "text-amber-200" : "text-zinc-200"}`}>
              {decision?.strategy === "ROLLBACK" ? "Revert recommended" : decision?.strategy === "HOTFIX" ? "Hotfix" : "Strategy pending"}
            </span>
          </div>
          <p className="mt-2 text-[11px] leading-5 text-zinc-400">
            {decision?.explanation || "Triage details will appear when analysis completes."}
          </p>
        </div>

        <div className="border-t border-zinc-800 pt-4">
          <div className="mb-2 flex items-center gap-2 text-[11px] font-medium text-zinc-300">
            <ArrowDownToLine size={13} aria-hidden="true" />
            Root cause
          </div>
          <p className="text-[11px] leading-5 text-zinc-400">
            {decision?.root_cause || "No root cause recorded."}
          </p>
        </div>

        <div className="border-t border-zinc-800 pt-4">
          <p className="mb-1.5 text-[10px] uppercase tracking-[0.08em] text-label">Commit evidence</p>
          <p className="truncate font-mono text-[11px] text-zinc-300">
            {forensics?.culprit_commit || "No local HEAD commit"}
          </p>
          <p className="mt-1 text-[11px] text-label">
            {forensics?.culprit_author || "Author unavailable"}
          </p>
        </div>
      </div>
    </aside>
  );
}
