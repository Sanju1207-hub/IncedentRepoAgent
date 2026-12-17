import { Check, Terminal, X } from "lucide-react";

function RunPanel({ title, run, tone }) {
  const passed = run?.passed;
  const statusColor = !run ? "text-label" : passed ? "text-green-400" : "text-red-400";
  const output = run ? [run.stdout, run.stderr].filter(Boolean).join("\n") : "Waiting for pytest output.";

  return (
    <section className="min-w-0 overflow-hidden rounded-md border border-zinc-800 bg-[#0A0A0B]">
      <div className="flex h-9 items-center justify-between border-b border-zinc-800 px-3">
        <div className="flex items-center gap-2">
          {passed ? <Check size={13} className="text-green-400" aria-hidden="true" /> : run ? <X size={13} className="text-red-400" aria-hidden="true" /> : <Terminal size={13} className="text-label" aria-hidden="true" />}
          <h3 className="text-[11px] font-medium text-zinc-300">{title}</h3>
        </div>
        <div className={`flex items-center gap-2 font-mono text-[10px] tabular-nums ${statusColor}`}>
          <span>{!run ? "PENDING" : passed ? "PASSED" : "FAILED"}</span>
          {run && <span className="text-label">{run.duration_ms.toFixed(2)} ms</span>}
        </div>
      </div>
      <pre className={`max-h-80 min-h-48 overflow-auto whitespace-pre-wrap break-words p-3 font-mono text-[10px] leading-[1.65] ${tone === "red" ? "text-zinc-400" : "text-zinc-300"}`}>
        {output}
      </pre>
    </section>
  );
}

export default function SandboxTerminal({ before, after }) {
  return (
    <div className="grid gap-3">
      <RunPanel title="Before" run={before} tone="red" />
      <RunPanel title="After" run={after} tone="green" />
    </div>
  );
}
