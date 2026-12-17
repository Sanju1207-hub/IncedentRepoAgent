import { FileDiff } from "lucide-react";

function parseLines(diff) {
  let oldNumber = 0;
  let newNumber = 0;
  return diff.split("\n").filter((line, index, lines) => !(line === "" && index === lines.length - 1)).map((content) => {
    if (content.startsWith("@@")) {
      const match = content.match(/@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      if (match) {
        oldNumber = Number(match[1]);
        newNumber = Number(match[2]);
      }
      return { kind: "hunk", content, oldNumber: "", newNumber: "" };
    }

    if (content.startsWith("---") || content.startsWith("+++")) {
      return { kind: "meta", content, oldNumber: "", newNumber: "" };
    }

    if (content.startsWith("-")) {
      return { kind: "removed", content, oldNumber: oldNumber++, newNumber: "" };
    }
    if (content.startsWith("+")) {
      return { kind: "added", content, oldNumber: "", newNumber: newNumber++ };
    }
    const line = { kind: "context", content, oldNumber: oldNumber++, newNumber: newNumber++ };
    return line;
  });
}

const lineColors = {
  hunk: "bg-[#111113] text-label",
  meta: "bg-[#111113] text-label",
  removed: "bg-red-950/40 text-red-200",
  added: "bg-green-950/35 text-green-200",
  context: "text-zinc-400",
};

export default function DiffViewer({ diff }) {
  if (!diff) {
    return (
      <div className="flex min-h-64 flex-col items-center justify-center gap-2 text-center">
        <FileDiff size={17} className="text-label" aria-hidden="true" />
        <p className="text-xs text-zinc-400">No diff yet</p>
        <p className="text-[11px] text-label">The verified candidate will appear here.</p>
      </div>
    );
  }

  return (
    <div className="overflow-auto rounded-md border border-zinc-800 bg-[#0A0A0B]">
      <div className="sticky top-0 z-[1] border-b border-zinc-800 bg-[#111113] px-3 py-2 font-mono text-[11px] text-zinc-400">
        Unified diff
      </div>
      <div className="min-w-[530px] py-1 font-mono text-[11px] leading-[1.7]">
        {parseLines(diff).map((line, index) => (
          <div key={`${index}-${line.content}`} className={`grid grid-cols-[3rem_3rem_minmax(0,1fr)] ${lineColors[line.kind]}`}>
            <span className="select-none border-r border-zinc-900/80 pr-2 text-right tabular-nums text-label">
              {line.oldNumber}
            </span>
            <span className="select-none border-r border-zinc-900/80 pr-2 text-right tabular-nums text-label">
              {line.newNumber}
            </span>
            <pre className="overflow-visible whitespace-pre px-3">{line.content || " "}</pre>
          </div>
        ))}
      </div>
    </div>
  );
}
