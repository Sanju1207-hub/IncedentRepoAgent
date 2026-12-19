import { useCallback, useEffect, useRef, useState } from "react";
import * as Tabs from "@radix-ui/react-tabs";
import { CircleHelp, GitCommitHorizontal } from "lucide-react";
import { Toaster, toast } from "sonner";

import AgentTimeline from "./components/AgentTimeline.jsx";
import ApprovalBar from "./components/ApprovalBar.jsx";
import DiffViewer from "./components/DiffViewer.jsx";
import PostmortemView from "./components/PostmortemView.jsx";
import SandboxTerminal from "./components/SandboxTerminal.jsx";
import TopBar from "./components/TopBar.jsx";
import TriagePanel from "./components/TriagePanel.jsx";
import RepositoryWorkspace from "./components/RepositoryWorkspace.jsx";

const API_BASE_URL = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");

async function requestJson(url, options) {
  const response = await fetch(`${API_BASE_URL}${url}`, options);
  const contentType = response.headers.get("content-type") || "";
  const body = await response.text();
  let data = {};
  if (contentType.includes("application/json") && body) {
    try {
      data = JSON.parse(body);
    } catch {
      throw new Error("The API returned invalid JSON. Check the backend deployment.");
    }
  } else if (body && !response.ok) {
    throw new Error(`The API returned HTTP ${response.status}. Check the backend route.`);
  }
  if (!response.ok) {
    const message = typeof data.detail === "string" ? data.detail : "The request could not be completed.";
    throw new Error(message);
  }
  return data;
}

export default function App() {
  const [health, setHealth] = useState(null);
  const [scenario, setScenario] = useState("hotfix");
  const [useGemini, setUseGemini] = useState(false);
  const [events, setEvents] = useState([]);
  const [incidentId, setIncidentId] = useState("");
  const [decision, setDecision] = useState(null);
  const [forensics, setForensics] = useState(null);
  const [before, setBefore] = useState(null);
  const [after, setAfter] = useState(null);
  const [diff, setDiff] = useState("");
  const [postmortem, setPostmortem] = useState(null);
  const [pullRequest, setPullRequest] = useState(null);
  const [running, setRunning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [activeTab, setActiveTab] = useState("root-cause");
  const [queue, setQueue] = useState([]);
  const [workspaceVisible, setWorkspaceVisible] = useState(true);
  const streamRef = useRef(null);

  const refreshHealth = useCallback(async () => {
    try {
      const result = await requestJson("/api/health");
      setHealth(result);
    } catch (error) {
      setHealth({ status: "offline", analysis_mode: "Offline", github_configured: false });
    }
  }, []);

  useEffect(() => {
    refreshHealth();
    return () => streamRef.current?.close();
  }, [refreshHealth]);

  const clearIncident = useCallback(() => {
    streamRef.current?.close();
    streamRef.current = null;
    setEvents([]);
    setIncidentId("");
    setDecision(null);
    setForensics(null);
    setBefore(null);
    setAfter(null);
    setDiff("");
    setPostmortem(null);
    setPullRequest(null);
    setRunning(false);
    setActiveTab("root-cause");
  }, []);

  async function triggerIncident() {
    if (running) return;
    setBusy(true);
    try {
      const incident = await requestJson("/api/incidents/trigger", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scenario, use_gemini: useGemini }),
      });
      clearIncident();
      setIncidentId(incident.incident_id);
      setRunning(true);
      const stream = new EventSource(`${API_BASE_URL}/api/incidents/${incident.incident_id}/stream`);
      streamRef.current = stream;
      stream.onmessage = (message) => {
        const event = JSON.parse(message.data);
        setEvents((current) => [...current, event]);
        if (event.type === "FORENSICS_COMPLETE") setForensics(event.data);
        if (event.type === "TRIAGE_COMPLETE") setDecision(event.data);
        if (event.type === "SANDBOX_BEFORE_FAILED") setBefore(event.data);
        if (event.type === "SANDBOX_AFTER_PASSED") setAfter(event.data);
        if (event.type === "DIFF_READY") setDiff(event.data.unified_diff);
        if (event.type === "POSTMORTEM_SAVED") setPostmortem(event.data);
        if (event.type === "PIPELINE_ERROR") toast.error(event.data.message);
        if (event.type === "PIPELINE_COMPLETE") {
          setRunning(false);
          stream.close();
          streamRef.current = null;
          if (event.data.status === "awaiting_approval") {
            toast.success("Verification complete", { description: "Review the diff and pytest output." });
          }
        }
      };
      stream.onerror = () => {
        if (stream.readyState !== EventSource.CLOSED) {
          toast.error("Incident stream disconnected.");
        }
      };
    } catch (error) {
      toast.error(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function resetFixture() {
    setBusy(true);
    try {
      await requestJson("/api/demo/reset", { method: "POST" });
      clearIncident();
      setScenario("hotfix");
      toast.message("Fixture reset", { description: "The planted scenarios are ready to run." });
    } catch (error) {
      toast.error(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function approveIncident() {
    if (!incidentId || busy) return;
    setBusy(true);
    try {
      const result = await requestJson(`/api/incidents/${incidentId}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: true }),
      });
      setPullRequest(result);
      if (result.url) {
        toast.success("Pull request opened", { description: "The change has not been merged." });
      } else {
        toast.message("Patch saved locally", { description: result.message });
      }
      return true;
    } catch (error) {
      toast.error(error.message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function discardIncident() {
    if (!incidentId || busy) return;
    setBusy(true);
    try {
      await requestJson(`/api/incidents/${incidentId}/discard`, { method: "POST" });
      clearIncident();
      toast.message("Incident discarded");
    } catch (error) {
      toast.error(error.message);
    } finally {
      setBusy(false);
    }
  }

  const ready = events.some((event) => event.type === "AWAITING_APPROVAL");

  return (
    <div className="flex min-h-screen flex-col bg-[#0A0A0B] text-zinc-100">
      <Toaster
        theme="dark"
        position="bottom-left"
        offset={{ bottom: "72px", left: "16px" }}
        mobileOffset={{ bottom: "88px", left: "16px" }}
        richColors={false}
        closeButton={false}
      />
      <a
        href="#main-content"
        className="sr-only z-50 rounded bg-zinc-100 px-3 py-2 text-sm text-zinc-950 focus:not-sr-only focus:fixed focus:left-3 focus:top-3"
      >
        Skip to incident workspace
      </a>
      <TopBar
        scenario={scenario}
        onScenarioChange={setScenario}
        onTrigger={triggerIncident}
        onReset={resetFixture}
        health={health}
        running={running || busy}
        incidentPending={ready && !pullRequest}
        useGemini={useGemini}
        onGeminiChange={setUseGemini}
      />

      <div className="flex min-h-10 items-center justify-between gap-3 border-b border-[#27272A] px-4">
        <div className="flex min-w-0 items-center gap-2 text-[11px]">
          <span className="text-label">Incidents</span>
          <span className="text-zinc-700">/</span>
          <span className="font-mono tabular-nums text-zinc-300">{incidentId || "Unassigned"}</span>
          {incidentId && <span className="rounded border border-zinc-800 px-1.5 py-0.5 text-[9px] uppercase tracking-[0.08em] text-label">Fixture</span>}
        </div>
        <div className="flex items-center gap-1.5 text-[10px] text-label">
          <CircleHelp size={13} aria-hidden="true" />
          <span className="hidden sm:inline">Fixture events are synthetic, not production telemetry</span>
          <span className="sm:hidden">Synthetic fixture</span>
        </div>
      </div>

      <main id="main-content" className="grid w-full flex-1 grid-cols-1 lg:grid-cols-[300px_minmax(0,1fr)] xl:grid-cols-[34%_minmax(0,1fr)_288px]">
        <AgentTimeline events={events} running={running} forensics={forensics} />

        <section className="min-w-0 border-b border-[#27272A] bg-[#0A0A0B]">
          <div className="flex h-11 items-center justify-between border-b border-[#27272A] px-4">
            <div className="flex items-center gap-2">
              <GitCommitHorizontal size={14} className="text-label" aria-hidden="true" />
              <h1 className="text-xs font-semibold text-zinc-200">Incident evidence</h1>
            </div>
            <span className="font-mono text-[10px] tabular-nums text-label">{incidentId || "orders-api"}</span>
          </div>

          <Tabs.Root value={activeTab} onValueChange={setActiveTab} className="min-w-0">
            <Tabs.List aria-label="Incident evidence views" className="flex h-10 items-center gap-1 border-b border-[#27272A] px-3">
              {[
                ["root-cause", "Root Cause"],
                ["diff", "Diff"],
                ["pytest", "Pytest"],
                ["postmortem", "Postmortem"],
              ].map(([value, label]) => (
                <Tabs.Trigger
                  key={value}
                  value={value}
                  className="relative inline-flex h-8 items-center rounded px-2.5 text-[11px] text-label outline-none transition-colors hover:text-zinc-300 focus-visible:ring-2 focus-visible:ring-zinc-500 data-[state=active]:bg-[#18181B] data-[state=active]:text-zinc-100"
                >
                  {label}
                  {value === "diff" && diff && <span className="ml-1.5 size-1 rounded-full bg-green-500" />}
                  {value === "pytest" && after && <span className={`ml-1.5 size-1 rounded-full ${after.passed ? "bg-green-500" : "bg-red-500"}`} />}
                </Tabs.Trigger>
              ))}
            </Tabs.List>

            <div className="min-h-[360px] p-4 md:min-h-[480px]">
              <Tabs.Content
                value="root-cause"
                className="max-h-[calc(100vh-13rem)] overflow-y-auto outline-none"
              >
                {decision ? (
                  <div className="mx-auto flex max-w-2xl flex-col gap-5 py-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="text-sm font-semibold text-zinc-100">Root cause</h2>
                        <p className="mt-1 text-[11px] text-label">orders-api / checkout</p>
                      </div>
                      <span className="font-mono text-[10px] text-label">{forensics?.culprit_commit || "No local commit"}</span>
                    </div>
                    <div className="rounded-md border border-zinc-800 bg-[#111113] p-4">
                      <p className="text-xs leading-6 text-zinc-300">{decision.root_cause}</p>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="rounded-md border border-zinc-800 bg-[#111113] p-3">
                        <p className="mb-2 text-[10px] uppercase tracking-[0.08em] text-label">Evidence</p>
                        <p className="text-[11px] leading-5 text-zinc-400">{forensics?.evidence || "Waiting for local Git inspection."}</p>
                        <p className="mt-2 text-[11px] text-label">{forensics?.culprit_author || "Author unavailable"}</p>
                      </div>
                      <div className="rounded-md border border-zinc-800 bg-[#111113] p-3">
                        <p className="mb-2 text-[10px] uppercase tracking-[0.08em] text-label">Changed files</p>
                        {(forensics?.files_examined || []).map((path) => (
                          <p key={path} className="truncate py-0.5 font-mono text-[10px] text-zinc-400">{path}</p>
                        ))}
                        {forensics && forensics.changed_files.length > 0 && (
                          <p className="mt-2 text-[10px] text-label">Changed in culprit commit</p>
                        )}
                        {(forensics?.changed_files || []).map((path) => (
                          <p key={`changed-${path}`} className="truncate py-0.5 font-mono text-[10px] text-label">{path}</p>
                        ))}
                        {!forensics && <p className="text-[11px] text-label">No files inspected.</p>}
                      </div>
                    </div>
                    <div className="rounded-md border border-zinc-800 bg-[#111113] p-4">
                      <p className="mb-2 text-[10px] uppercase tracking-[0.08em] text-label">Triage explanation</p>
                      <p className="text-[11px] leading-5 text-zinc-400">{decision.explanation}</p>
                    </div>
                  </div>
                ) : (
                  <div className="flex min-h-64 flex-col items-center justify-center gap-2 text-center">
                    <GitCommitHorizontal size={17} className="text-label" aria-hidden="true" />
                    <p className="text-xs text-zinc-400">Incident evidence will appear here</p>
                    <p className="text-[11px] text-label">Inject a fixture fault to inspect the trace.</p>
                  </div>
                )}
              </Tabs.Content>
              <Tabs.Content value="diff" className="outline-none">
                <DiffViewer diff={diff} />
              </Tabs.Content>
              <Tabs.Content value="pytest" className="outline-none">
                <SandboxTerminal before={before} after={after} />
              </Tabs.Content>
              <Tabs.Content value="postmortem" className="outline-none">
                <PostmortemView content={postmortem?.content} path={postmortem?.path} />
              </Tabs.Content>
            </div>
          </Tabs.Root>
        </section>

        <div className="lg:col-span-2 xl:col-span-1">
          <TriagePanel decision={decision} forensics={forensics} scenario={scenario} />
        </div>
      </main>

      {workspaceVisible && (
        <RepositoryWorkspace
          apiBase={API_BASE_URL}
          diff={diff}
          onQueue={(path) => {
            setQueue((current) => current.includes(path) ? current : [...current, path]);
            toast.success("Fix queued", { description: path });
          }}
        />
      )}

      <div className="fixed bottom-[76px] left-1/2 z-30 flex -translate-x-1/2 items-center gap-2 rounded-lg border border-zinc-700/80 bg-[#111114]/95 px-2 py-2 shadow-2xl backdrop-blur-xl">
        <span className="hidden px-2 font-mono text-[10px] text-zinc-500 sm:block">
          {incidentId || "repository"}
        </span>
        <button
          type="button"
          onClick={() => setWorkspaceVisible((visible) => !visible)}
          className="h-8 rounded-md border border-zinc-800 px-3 text-[11px] text-zinc-300"
        >
          {workspaceVisible ? "Hide workspace" : "Repository workspace"}
        </button>
        <button
          type="button"
          onClick={() => setQueue([])}
          className="h-8 rounded-md border border-zinc-800 px-3 font-mono text-[11px] text-zinc-300"
        >
          Patch queue · {queue.length}
        </button>
      </div>

      <ApprovalBar
        incidentId={incidentId}
        ready={ready}
        pullRequest={pullRequest}
        onApprove={approveIncident}
        onDiscard={discardIncident}
        busy={busy || running}
      />
    </div>
  );
}
