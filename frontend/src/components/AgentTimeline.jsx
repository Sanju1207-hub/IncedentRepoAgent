import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import * as Switch from "@radix-ui/react-switch";
import * as Tooltip from "@radix-ui/react-tooltip";
import {
  AlertCircle,
  Check,
  Circle,
  Clock3,
  GitCommitHorizontal,
  LoaderCircle,
  ScanSearch,
  ShieldAlert,
  TestTube2,
} from "lucide-react";

import { Badge } from "./ui/Badge.jsx";
import { BorderBeam } from "./ui/border-beam.jsx";

const eventDetails = {
  INCIDENT_DETECTED: { label: "Incident detected", icon: AlertCircle },
  FORENSICS_COMPLETE: { label: "Forensics complete", icon: ScanSearch },
  TRIAGE_COMPLETE: { label: "Triage complete", icon: ShieldAlert },
  SANDBOX_BEFORE_FAILED: { label: "Baseline pytest", icon: TestTube2 },
  SANDBOX_AFTER_PASSED: { label: "Candidate pytest", icon: Check },
  POSTMORTEM_SAVED: { label: "Postmortem saved", icon: Check },
  AWAITING_APPROVAL: { label: "Awaiting approval", icon: Circle },
  PIPELINE_ERROR: { label: "Pipeline stopped", icon: AlertCircle },
};

function formatDuration(value) {
  return `${Number(value || 0).toFixed(2)} ms`;
}

export default function AgentTimeline({ events, running, forensics }) {
  const [autoFollow, setAutoFollow] = useState(true);
  const listRef = useRef(null);
  const reduceMotion = useReducedMotion();
  const visibleEvents = events.filter((event) => eventDetails[event.type]);
  const currentEvent = visibleEvents[visibleEvents.length - 1];

  useEffect(() => {
    if (autoFollow && listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [autoFollow, events.length]);

  return (
    <section className="flex min-h-72 flex-col border-b border-[#27272A] bg-[#111113] xl:min-h-0 xl:border-r xl:border-b-0">
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-[#27272A] px-4">
        <h2 className="text-xs font-semibold text-zinc-200">Incident timeline</h2>
        <div className="flex items-center gap-2">
          <span className="text-[10px] text-label">Follow</span>
          <Switch.Root
            checked={autoFollow}
            onCheckedChange={setAutoFollow}
            aria-label="Follow incident timeline"
            className="relative h-[18px] w-8 rounded-full border border-zinc-700 bg-zinc-800 outline-none transition-colors data-[state=checked]:border-zinc-500 data-[state=checked]:bg-zinc-600 focus-visible:ring-2 focus-visible:ring-zinc-500"
          >
            <Switch.Thumb className="block size-3.5 translate-x-0.5 rounded-full bg-zinc-300 transition-transform data-[state=checked]:translate-x-[14px]" />
          </Switch.Root>
        </div>
      </div>

      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {events.length === 0 ? (
          <div className="flex min-h-44 flex-col items-center justify-center gap-2 text-center">
            <Clock3 size={17} className="text-label" aria-hidden="true" />
            <p className="text-xs text-zinc-400">No incident run</p>
            <p className="max-w-52 text-[11px] leading-5 text-label">
              Inject a fixture fault to start the investigation.
            </p>
          </div>
        ) : (
          <ol className="relative ml-1 border-l border-zinc-800" aria-live="polite" aria-relevant="additions text">
            <AnimatePresence initial={false}>
              {visibleEvents.map((event) => {
                const detail = eventDetails[event.type];
                const Icon = detail.icon;
                const failed = event.type === "SANDBOX_BEFORE_FAILED" || event.type === "PIPELINE_ERROR";
                const passed = event.type === "SANDBOX_AFTER_PASSED" || event.type === "POSTMORTEM_SAVED";
                const active = running && event === currentEvent;
                return (
                  <motion.li
                    key={`${event.incident_id}-${event.type}`}
                    initial={{ opacity: 0, transform: reduceMotion ? "none" : "translateY(4px)" }}
                    animate={{ opacity: 1, transform: "translateY(0px)" }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
                    className={`relative pb-5 pl-5 last:pb-2 ${active ? "rounded-sm border border-zinc-800 bg-[#141416]" : ""}`}
                  >
                    {active && !reduceMotion && (
                      <BorderBeam
                        colorFrom="#8A8F98"
                        colorTo="#8A8F98"
                        size={36}
                        duration={7}
                        borderWidth={1}
                      />
                    )}
                    <span className={`absolute -left-[11px] top-0.5 flex size-[22px] items-center justify-center rounded-full border bg-[#111113] ${failed ? "border-red-800 text-red-400" : passed ? "border-green-800 text-green-400" : "border-zinc-700 text-zinc-400"}`}>
                      {active ? (
                        <LoaderCircle size={14} className="animate-spin" aria-hidden="true" />
                      ) : (
                        <Icon size={14} strokeWidth={1.8} aria-hidden="true" />
                      )}
                    </span>
                    <div className="flex items-start justify-between gap-2">
                      <p className={`text-xs ${failed ? "text-red-300" : passed ? "text-green-300" : "text-zinc-200"}`}>
                        {detail.label}
                      </p>
                      <span className="shrink-0 font-mono text-[10px] tabular-nums text-label">
                        {formatDuration(event.duration_ms)}
                      </span>
                    </div>
                    {event.type === "FORENSICS_COMPLETE" && (
                      <div className="mt-2 rounded border border-zinc-800 bg-[#0A0A0B] p-2.5">
                        <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-[0.08em] text-label">
                          <GitCommitHorizontal size={13} aria-hidden="true" />
                          Culprit commit
                        </div>
                        <Tooltip.Provider delayDuration={300}>
                          <Tooltip.Root>
                            <Tooltip.Trigger asChild>
                              <button type="button" className="mt-1 block max-w-full appearance-none truncate border-0 bg-transparent p-0 text-left font-mono text-xs text-zinc-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-400">
                                {forensics?.culprit_commit || "No local HEAD commit"}
                              </button>
                            </Tooltip.Trigger>
                            <Tooltip.Portal>
                              <Tooltip.Content className="rounded border border-zinc-700 bg-[#18181B] px-2 py-1 text-[11px] text-zinc-200 shadow-lg" sideOffset={5}>
                                {forensics?.evidence || "Commit metadata is read from local Git."}
                                <Tooltip.Arrow className="fill-zinc-700" />
                              </Tooltip.Content>
                            </Tooltip.Portal>
                          </Tooltip.Root>
                        </Tooltip.Provider>
                        <p className="mt-1 text-[11px] text-label">
                          {forensics?.culprit_author || "Author unavailable"}
                        </p>
                      </div>
                    )}
                    {event.type === "PIPELINE_ERROR" && (
                      <p className="mt-1 text-[11px] leading-5 text-red-300">{event.data.message}</p>
                    )}
                    {event.type === "AWAITING_APPROVAL" && (
                      <Badge className="mt-2" tone="neutral">Review required</Badge>
                    )}
                  </motion.li>
                );
              })}
            </AnimatePresence>
          </ol>
        )}
      </div>
      <div className="flex h-9 shrink-0 items-center justify-between border-t border-[#27272A] px-4 text-[10px] text-label">
        <span>{events.length ? `${events.filter((item) => eventDetails[item.type]).length} events` : "orders-api fixture"}</span>
        <span className="font-mono tabular-nums">{events[0]?.incident_id || "No incident"}</span>
      </div>
    </section>
  );
}
