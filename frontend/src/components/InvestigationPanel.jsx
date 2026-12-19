import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, FileUp, Play, RotateCcw, Send, ShieldCheck } from "lucide-react";
import ThreeGraphCanvas from "./LazyGraphCanvas.jsx";

const DEMO_IDS = ["INC-1042", "INC-1043", "INC-1044"];
const REPLAY_STEPS = ["T+0s · First error", "Forensics", "Failed attempt", "Code fix", "Verified"];
const INCIDENT_CATEGORIES = ["DATABASE", "NETWORK", "APPLICATION", "AUTHENTICATION", "PERFORMANCE", "UNKNOWN", "AMBIGUOUS"];

function localAnalysis(logs) {
  const lines = logs.split(/\r?\n/);
  const hasDb = /\b(db\.|database|sql|query|pool|transaction|lock)\b/i.test(logs);
  const hasNetwork = /gateway|connection reset|socket|dns|network/i.test(logs);
  const hasPerformance = /timeout|timed out|latency|slow|cpu|memory pressure/i.test(logs);
  const category = hasDb && hasPerformance ? "AMBIGUOUS" : hasNetwork ? "NETWORK" : hasDb ? "DATABASE" : hasPerformance ? "PERFORMANCE" : "UNKNOWN";
  const severityCounts = {
    ERROR: lines.filter((line) => /\b(error|fatal|critical)\b/i.test(line)).length,
    WARN: lines.filter((line) => /\b(warn|warning)\b/i.test(line)).length,
    INFO: lines.filter((line) => /\binfo\b/i.test(line)).length,
  };
  const selected = category === "AMBIGUOUS" ? ["DATABASE", "PERFORMANCE"] : [category];
  return {
    category,
    dual_hypothesis: category === "AMBIGUOUS" ? selected : [],
    severity_counts: severityCounts,
    highlighted_lines: lines.flatMap((text, index) => {
      const match = text.match(/\b(ERROR|FATAL|CRITICAL|WARN|WARNING|INFO)\b/i);
      return match ? [{ line: index + 1, text, severity: match[1].toUpperCase() }] : [];
    }),
    hypotheses: selected.map((name, index) => ({
      category: name,
      confidence: index ? 71 : 84,
      summary: `${name.toLowerCase()} signals are present; confirm the failing dependency before applying a fix.`,
      citations: lines.map((text, index) => ({ line: index + 1, text })).filter((citation) => citation.text.trim()).slice(0, 3),
    })),
    verified_facts: lines.flatMap((text, index) => /\b(ERROR|FATAL|CRITICAL|WARN|WARNING|INFO)\b/i.test(text)
      ? [{ text: `Observed: ${text.trim()}`, citations: [index + 1] }]
      : []).slice(0, 5),
    fallback: true,
  };
}

function categoryTone(category) {
  if (category === "DATABASE") return "border-[#6B91C9]/40 bg-[#6B91C9]/10 text-[#9BB6DF]";
  if (category === "NETWORK" || category === "AUTHENTICATION") return "border-[#D5A65B]/40 bg-[#D5A65B]/10 text-[#E2BD7D]";
  if (category === "AMBIGUOUS") return "border-[#9B7EDE]/40 bg-[#9B7EDE]/10 text-[#B9A5EB]";
  if (category === "APPLICATION") return "border-[#D66D72]/40 bg-[#D66D72]/10 text-[#E69BA0]";
  return "border-white/10 bg-white/[0.03] text-[#A2AAB6]";
}

export default function InvestigationPanel({
  apiRequest,
  graph,
  selected,
  onSelect,
  incident,
  onIncidentChange,
}) {
  const [logs, setLogs] = useState(incident?.logs || "");
  const [analysis, setAnalysis] = useState(null);
  const [useGroq, setUseGroq] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [error, setError] = useState("");
  const [scrub, setScrub] = useState(0);
  const [action, setAction] = useState(null);
  const [actionWarning, setActionWarning] = useState("");
  const fileInput = useRef(null);

  const replayGraph = useMemo(() => ({
    ...graph,
    nodes: graph.nodes.map((node, index) => {
      const target = selected?.id === node.id || (!selected && index === 1);
      if (!target || scrub < 1) return node;
      const status = scrub === 1 ? "investigating" : scrub === 2 ? "issue" : scrub === 3 ? "modified" : "validated";
      return { ...node, status, syntax_errors: 0 };
    }),
  }), [graph, selected, scrub]);

  async function analyze(input = logs) {
    if (!input.trim()) {
      setError("Paste logs, upload a .log/.txt file, or start a guided scenario.");
      return;
    }
    setError("");
    setIsAnalyzing(true);
    try {
      const result = await apiRequest("/api/logs/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ logs: input, incident_id: incident?.id || null, use_model: useGroq }),
      });
      setAnalysis(result);
      setError(result.warning || "");
    } catch (requestError) {
      setAnalysis(localAnalysis(input));
      setError(`Backend offline; local analysis is active. ${requestError.message}`);
    } finally {
      setIsAnalyzing(false);
    }
  }

  useEffect(() => {
    if (!incident?.logs) return;
    setLogs(incident.logs);
    analyze(incident.logs);
  }, [incident?.id, incident?.logs]);

  async function startScenario(id) {
    setError("");
    try {
      const scenario = await apiRequest(`/api/demo/scenarios/${id}`, { method: "POST" });
      setLogs(scenario.logs);
      onIncidentChange({ ...scenario, synthetic: true });
      setScrub(0);
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  async function readLogFile(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!/\.(log|txt)$/i.test(file.name)) {
      setError("Choose a .log or .txt file.");
      event.target.value = "";
      return;
    }
    const text = await file.text();
    setLogs(text);
    setError("");
    event.target.value = "";
  }

  async function suggestAction() {
    const recommendation = analysis?.hypotheses?.[0]?.summary || "Verify the leading hypothesis against the cited log evidence.";
    const localAction = {
      action_id: `local-${Date.now()}`,
      recommendation,
      status: "Suggested",
      timestamps: { Suggested: new Date().toISOString() },
      notes: [],
    };
    setAction(localAction);
    setActionWarning("");
    if (!incident?.id) return;
    try {
      setAction(await apiRequest(`/api/incidents/${incident.id}/actions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recommendation }),
      }));
    } catch (requestError) {
      setActionWarning(`Action is local-only: ${requestError.message}`);
    }
  }

  async function advanceAction() {
    if (!action) return;
    const states = ["Suggested", "Attempted", "Successful", "Verified"];
    const next = states[states.indexOf(action.status) + 1];
    if (!next) return;
    const note = next === "Verified" ? "Verification evidence recorded by the operator." : `Marked ${next.toLowerCase()} by the operator.`;
    const timestamps = { ...action.timestamps, [next]: new Date().toISOString() };
    const notes = [...action.notes, note];
    setAction({ ...action, status: next, timestamps, notes });
    if (action.action_id.startsWith("local-") || !incident?.id) return;
    try {
      setAction(await apiRequest(`/api/incidents/${incident.id}/actions/${action.action_id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: next, note }),
      }));
    } catch (requestError) {
      setActionWarning(`Status retained locally; backend update failed: ${requestError.message}`);
    }
  }

  const severity = analysis?.severity_counts || { ERROR: 0, WARN: 0, INFO: 0 };
  const actionStates = ["Suggested", "Attempted", "Successful", "Verified"];

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#6B91C9]">Incident intelligence</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-[-0.04em] text-[#F3F5F8]">Investigation workspace</h1>
          <p className="mt-1 text-xs text-[#A2AAB6]">Paste the trace or step through an isolated scenario. Hypotheses are not facts.</p>
        </div>
        {incident && <span className="rounded border border-[#D5A65B]/40 bg-[#D5A65B]/10 px-2 py-1 font-mono text-[10px] text-[#E2BD7D]">{incident.id}{incident.synthetic && " · SYNTHETIC SANDBOX"}</span>}
      </header>

      <div className="grid gap-3 xl:grid-cols-[minmax(0,1.1fr)_minmax(350px,0.9fr)]">
        <section className="rounded-xl border border-white/[0.07] bg-[#202630] p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-semibold text-[#F3F5F8]">Custom log analyzer</h2>
            <div className="flex gap-2">
              <select aria-label="Guided demo incident" defaultValue="" onChange={(event) => event.target.value && startScenario(event.target.value)} className="h-8 rounded border border-white/10 bg-[#171A21] px-2 text-[10px] text-[#A2AAB6]">
                <option value="">Simulate scenario…</option>
                {DEMO_IDS.map((id) => <option value={id} key={id}>{id}</option>)}
              </select>
              <button onClick={() => fileInput.current?.click()} className="inline-flex h-8 items-center gap-1.5 rounded border border-white/10 px-2 text-[10px] text-[#A2AAB6] hover:text-white"><FileUp size={12} /> Upload</button>
              <input ref={fileInput} type="file" accept=".log,.txt,text/plain" className="hidden" onChange={readLogFile} />
            </div>
          </div>
          <textarea value={logs} onChange={(event) => setLogs(event.target.value)} spellCheck="false" placeholder="Paste production log lines here…" className="min-h-44 w-full resize-y rounded-lg border border-white/[0.07] bg-[#171A21] p-3 font-mono text-[11px] leading-5 text-[#D8DEE8] outline-none placeholder:text-[#6B7280] focus:border-[#6B91C9]/50" />
          {error && <div role="status" className="mt-2 rounded border border-[#D5A65B]/30 bg-[#D5A65B]/[0.06] px-3 py-2 text-[10px] text-[#E2BD7D]">{error}</div>}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 text-[10px] text-[#A2AAB6]"><input type="checkbox" checked={useGroq} onChange={(event) => setUseGroq(event.target.checked)} className="accent-[#6B91C9]" />Send logs to configured Groq model</label>
            <button disabled={isAnalyzing} onClick={() => analyze()} className="inline-flex h-9 shrink-0 items-center gap-2 rounded-lg bg-[#6B91C9] px-3 text-[11px] font-semibold text-[#101720] disabled:opacity-50"><Play size={12} /> {isAnalyzing ? "Analyzing…" : "Analyze logs"}</button>
          </div>
          <p className="mt-2 text-[9px] text-[#6B7280]">Logs stay local unless you opt in to external model analysis.</p>
        </section>

        <section className="rounded-xl border border-white/[0.07] bg-[#202630] p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-xs font-semibold text-[#F3F5F8]">Classification & evidence</h2>
            {analysis && <span className={`rounded-full border px-2.5 py-1 text-[10px] font-semibold ${categoryTone(analysis.category)}`}>{analysis.category}</span>}
          </div>
          {analysis ? (
            <>
              <div className="mt-4 grid grid-cols-3 gap-2">
                {Object.entries(severity).map(([name, count]) => (
                  <div key={name} className="rounded-lg border border-white/[0.05] bg-[#171A21] p-2.5">
                    <p className="font-mono text-xl text-[#F3F5F8]">{count}</p><p className="mt-1 text-[9px] uppercase tracking-[0.14em] text-[#6B7280]">{name}</p>
                  </div>
                ))}
              </div>
              {analysis.dual_hypothesis?.length > 0 && (
                <div className="mt-3 rounded-lg border border-[#9B7EDE]/30 bg-[#9B7EDE]/[0.06] p-3">
                  <p className="flex items-center gap-2 text-[10px] font-semibold text-[#B9A5EB]"><AlertTriangle size={12} /> Two plausible paths; keep both open</p>
                  <div className="mt-2 flex gap-2">{analysis.dual_hypothesis.map((item) => <span key={item} className="rounded border border-[#9B7EDE]/20 px-2 py-1 text-[10px] text-[#C7B8EE]">{item}</span>)}</div>
                </div>
              )}
              <div className="mt-3 flex flex-wrap gap-1">
                {INCIDENT_CATEGORIES.map((category) => <span key={category} className={`rounded border px-1.5 py-1 text-[8px] ${analysis.category === category || analysis.dual_hypothesis?.includes(category) ? categoryTone(category) : "border-white/[0.05] text-[#515966]"}`}>{category}</span>)}
              </div>
              {analysis.highlighted_lines?.length > 0 && (
                <div className="mt-3 max-h-32 space-y-1 overflow-auto rounded-lg border border-white/[0.05] bg-[#171A21] p-2">
                  <p className="px-1 pb-1 text-[9px] uppercase tracking-[0.12em] text-[#6B7280]">Highlighted log lines · select for context</p>
                  {analysis.highlighted_lines.slice(0, 6).map((line) => (
                    <button
                      key={`${line.line}-${line.text}`}
                      onClick={() => onSelect({
                        id: `log-line-${line.line}`,
                        name: `Log line ${line.line}`,
                        path: `Log line ${line.line}`,
                        status: "investigating",
                        impact: 0,
                        weight: 12,
                      })}
                      className="block w-full truncate rounded px-1 py-1 text-left font-mono text-[9px] text-[#A2AAB6] hover:bg-white/[0.04] hover:text-[#F3F5F8]"
                    >
                      <span className={line.severity === "ERROR" ? "text-[#D66D72]" : line.severity === "WARN" ? "text-[#D5A65B]" : "text-[#6B91C9]"}>L{line.line}</span> {line.text}
                    </button>
                  ))}
                </div>
              )}
              <div className="mt-3 max-h-52 space-y-2 overflow-auto">
                {analysis.hypotheses?.map((item) => (
                  <article key={item.category} className="rounded-lg border border-white/[0.05] bg-[#171A21] p-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[11px] font-medium text-[#F3F5F8]">Possible root cause · {item.category}</p>
                      <span className="font-mono text-[10px] text-[#D5A65B]">{item.confidence}%</span>
                    </div>
                    <p className="mt-1 text-[10px] leading-4 text-[#A2AAB6]">{item.summary}</p>
                    <div className="mt-2 space-y-1">
                      {item.citations?.map((citation) => <p key={`${citation.line}-${citation.text}`} className="font-mono text-[9px] text-[#6B91C9]">L{citation.line}: {citation.text}</p>)}
                    </div>
                  </article>
                ))}
              </div>
              <div className="mt-3 rounded-lg border border-[#55A889]/20 bg-[#55A889]/[0.04] p-3">
                <p className="flex items-center gap-2 text-[10px] font-semibold text-[#77C5A6]"><ShieldCheck size={12} /> Verified facts from supplied logs</p>
                <ul className="mt-2 space-y-1.5">{analysis.verified_facts?.map((fact, index) => <li key={`${fact.text}-${index}`} className="text-[10px] leading-4 text-[#A2AAB6]">{fact.text} <span className="font-mono text-[#6B7280]">{fact.citations?.map((line) => `L${line}`).join(", ")}</span></li>)}</ul>
              </div>
            </>
          ) : <p className="mt-10 text-center text-xs text-[#6B7280]">Run an analysis to see categorized evidence.</p>}
        </section>
      </div>

      <section className="rounded-xl border border-white/[0.07] bg-[#202630] p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div><h2 className="text-xs font-semibold text-[#F3F5F8]">Incident time travel</h2><p className="mt-1 text-[10px] text-[#6B7280]">Replay the investigation; node colors follow the selected stage.</p></div>
          <span className="font-mono text-[10px] text-[#A2AAB6]">{REPLAY_STEPS[scrub]}</span>
        </div>
        <input aria-label="Incident replay stage" type="range" min="0" max="4" value={scrub} onChange={(event) => setScrub(Number(event.target.value))} className="w-full accent-[#6B91C9]" />
        <div className="mt-1 flex justify-between text-[9px] text-[#6B7280]">{REPLAY_STEPS.map((step) => <span key={step}>{step.split(" · ")[0]}</span>)}</div>
        <div className="mt-3 h-56 overflow-hidden rounded-lg border border-white/[0.05] bg-[#171A21]">
          <ThreeGraphCanvas nodes={replayGraph.nodes} edges={replayGraph.edges} selected={selected} onSelect={onSelect} />
        </div>
      </section>

      <section className="rounded-xl border border-white/[0.07] bg-[#202630] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><h2 className="text-xs font-semibold text-[#F3F5F8]">Recommended action lifecycle</h2><p className="mt-1 text-[10px] text-[#6B7280]">Each transition is explicit and timestamped; only an operator can advance it.</p></div>
          {!action && <button onClick={suggestAction} disabled={!analysis} className="inline-flex h-8 items-center gap-2 rounded border border-white/10 px-2.5 text-[10px] text-[#A2AAB6] disabled:opacity-40"><Send size={12} /> Track recommendation</button>}
        </div>
        {action ? (
          <>
            <p className="mt-3 rounded-lg bg-[#171A21] p-3 text-[11px] text-[#D8DEE8]">{action.recommendation}</p>
            <div className="mt-4 grid gap-2 sm:grid-cols-4">
              {actionStates.map((status, index) => {
                const activeIndex = actionStates.indexOf(action.status);
                const timestamp = action.timestamps?.[status];
                return <div key={status} className={`rounded-lg border p-2.5 ${index <= activeIndex ? "border-[#55A889]/30 bg-[#55A889]/[0.05]" : "border-white/[0.06] bg-[#171A21]"}`}>
                  <p className={`text-[10px] font-medium ${index <= activeIndex ? "text-[#77C5A6]" : "text-[#6B7280]"}`}>{status}</p>
                  <p className="mt-1 font-mono text-[9px] text-[#6B7280]">{timestamp ? new Date(timestamp).toLocaleString() : "Waiting"}</p>
                </div>;
              })}
            </div>
            <div className="mt-3 flex items-center justify-between">
              <p className="text-[9px] text-[#D5A65B]">{actionWarning || action.notes?.[action.notes.length - 1] || "No action notes yet."}</p>
              <div className="flex gap-2">
                <button onClick={() => { setAction(null); setActionWarning(""); }} className="inline-flex h-8 items-center gap-1 rounded border border-white/10 px-2 text-[10px] text-[#A2AAB6]"><RotateCcw size={11} /> Reset</button>
                {action.status !== "Verified" && <button onClick={advanceAction} className="h-8 rounded bg-[#55A889] px-3 text-[10px] font-semibold text-[#0D1A15]">Mark {actionStates[actionStates.indexOf(action.status) + 1]}</button>}
              </div>
            </div>
          </>
        ) : <p className="mt-3 text-[10px] text-[#6B7280]">No action is tracked yet.</p>}
      </section>

    </div>
  );
}
