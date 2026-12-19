import { Activity, GitBranch, RotateCcw, ShieldCheck } from "lucide-react";

import { Button } from "./ui/Button.jsx";

const scenarioLabels = {
  hotfix: "Null coupon crash",
  rollback: "Pricing table corruption",
};

export default function TopBar({
  scenario,
  onScenarioChange,
  onTrigger,
  onReset,
  health,
  running,
  incidentPending,
  useGemini,
  onGeminiChange,
}) {
  const serviceStatus =
    health?.status === "online" ? "Online" : health?.status === "offline" ? "Offline" : "Connecting";

  return (
    <header className="sticky top-0 z-20 flex min-h-12 flex-wrap items-center gap-3 border-b border-[#27272A] bg-[#0A0A0B] px-4 py-1.5">
      <a href="/" className="flex items-center gap-2 text-sm font-semibold tracking-[-0.02em] text-zinc-100">
        <span className="flex size-6 items-center justify-center rounded border border-zinc-700 bg-[#18181B]">
          <GitBranch size={14} strokeWidth={1.8} aria-hidden="true" />
        </span>
        Patchline
      </a>
      <span className="hidden h-5 w-px bg-zinc-800 sm:block" />
      <div className="flex items-center gap-2 text-xs text-zinc-400">
        <span
          className={`size-1.5 rounded-full ${health?.status === "online" ? "bg-green-500" : "bg-zinc-600"}`}
          aria-hidden="true"
        />
        <span>orders-api</span>
        <span className="text-label">{serviceStatus}</span>
        <span className="text-zinc-700">/</span>
        <span>{useGemini ? (health?.analysis_mode || "Configured model") : "Local"}</span>
      </div>

      <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
        <label className="sr-only" htmlFor="scenario">Incident scenario</label>
        <select
          id="scenario"
          value={scenario}
          onChange={(event) => onScenarioChange(event.target.value)}
          disabled={running || incidentPending}
          className="h-9 max-w-48 rounded-md border border-zinc-800 bg-[#111113] px-2.5 text-xs text-zinc-300 outline-none transition-colors hover:border-zinc-700 focus-visible:border-zinc-500 focus-visible:ring-2 focus-visible:ring-zinc-700"
        >
          {Object.entries(scenarioLabels).map(([value, label]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </select>

        <label className="flex items-center gap-2 text-xs text-label">
          <input
            type="checkbox"
            checked={useGemini}
            onChange={(event) => onGeminiChange(event.target.checked)}
            className="accent-zinc-300"
            aria-label="Use configured model analysis"
          />
          Model
        </label>

        <Button onClick={onReset} disabled={running} aria-label="Reset fixture">
          <RotateCcw size={14} aria-hidden="true" />
          <span className="hidden sm:inline">Reset Fixture</span>
        </Button>
        <Button variant="primary" onClick={onTrigger} disabled={running || incidentPending}>
          <Activity size={14} aria-hidden="true" />
          {running ? "Running" : "Inject Fault"}
        </Button>
      </div>

      <div className="hidden items-center gap-1.5 pl-1 text-[11px] text-label xl:flex">
        <ShieldCheck size={14} aria-hidden="true" />
        <span>{health?.github_configured ? "GitHub connected" : "Local Git Mode"}</span>
      </div>
    </header>
  );
}
