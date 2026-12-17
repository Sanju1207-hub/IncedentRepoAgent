import { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { ArrowUpRight, GitPullRequest, X } from "lucide-react";

import { Button } from "./ui/Button.jsx";

export default function ApprovalBar({
  incidentId,
  ready,
  pullRequest,
  onApprove,
  onDiscard,
  busy,
}) {
  const [open, setOpen] = useState(false);

  async function confirmApproval() {
    const approved = await onApprove();
    if (approved !== false) setOpen(false);
  }

  return (
    <footer className="sticky bottom-0 z-10 flex min-h-14 flex-wrap items-center justify-between gap-3 border-t border-[#27272A] bg-[#111113] px-4 py-2.5">
      <div className="flex min-w-0 items-center gap-3">
        <span className="font-mono text-[11px] tabular-nums text-zinc-400">{incidentId || "No incident"}</span>
        <span className="hidden h-4 w-px bg-zinc-800 sm:block" />
        <span className="truncate text-[11px] text-label">
          {pullRequest?.message || (ready ? "Review the evidence before approval." : "Awaiting a verified incident.")}
        </span>
      </div>

      <div className="ml-auto flex items-center gap-2">
        {pullRequest?.url && (
          <a
            href={pullRequest.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-9 items-center gap-1.5 rounded-md px-2 text-xs text-green-300 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-400"
          >
            View pull request
            <ArrowUpRight size={13} aria-hidden="true" />
          </a>
        )}
        {ready && !pullRequest && (
          <Button variant="ghost" onClick={onDiscard} disabled={busy}>
            <X size={14} aria-hidden="true" />
            Discard
          </Button>
        )}
        <Dialog.Root open={open} onOpenChange={setOpen}>
          <Dialog.Trigger asChild>
            <Button variant="primary" disabled={!ready || busy || Boolean(pullRequest)}>
              <GitPullRequest size={14} aria-hidden="true" />
              Open Pull Request
            </Button>
          </Dialog.Trigger>
          <Dialog.Portal>
            <Dialog.Overlay className="fixed inset-0 z-40 bg-black/70 opacity-100 transition-opacity duration-150 data-[state=closed]:opacity-0" />
            <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-[min(92vw,420px)] -translate-x-1/2 -translate-y-1/2 rounded-lg border border-zinc-700 bg-[#111113] p-5 shadow-2xl focus:outline-none">
              <Dialog.Title className="text-sm font-semibold text-zinc-100">
                Open pull request?
              </Dialog.Title>
              <Dialog.Description className="mt-2 text-xs leading-5 text-zinc-400">
                Patchline will prepare the verified branch and open a pull request. It will not merge the change.
              </Dialog.Description>
              <div className="mt-5 flex justify-end gap-2">
                <Dialog.Close asChild>
                  <Button>Cancel</Button>
                </Dialog.Close>
                <Button variant="primary" onClick={confirmApproval} disabled={busy}>
                  Confirm approval
                </Button>
              </div>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      </div>
    </footer>
  );
}
