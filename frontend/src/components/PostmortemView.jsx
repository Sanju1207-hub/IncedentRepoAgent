import { FileText } from "lucide-react";

function renderMarkdown(content) {
  if (!content) return [];
  return content.split(/\r?\n/).filter(Boolean).map((line, index) => {
    const recordedAtPrefix = "- Recorded at: ";
    if (line.startsWith(recordedAtPrefix)) {
      const timestamp = line.slice(recordedAtPrefix.length);
      const date = new Date(timestamp);
      const formatted = Number.isNaN(date.getTime())
        ? timestamp
        : `${new Intl.DateTimeFormat("en-US", {
            month: "short",
            day: "numeric",
            year: "numeric",
            timeZone: "UTC",
          }).format(date)}, ${new Intl.DateTimeFormat("en-US", {
            hour: "numeric",
            minute: "2-digit",
            timeZone: "UTC",
            timeZoneName: "short",
          }).format(date)}`;
      return <p key={index} className="text-[11px] leading-5 text-zinc-400">Recorded at: {formatted}</p>;
    }
    if (line.startsWith("# ")) {
      return <h3 key={index} className="text-sm font-semibold text-zinc-100">{line.slice(2)}</h3>;
    }
    if (line.startsWith("## ")) {
      return <h4 key={index} className="pt-3 text-xs font-semibold text-zinc-200">{line.slice(3)}</h4>;
    }
    if (line.startsWith("- ")) {
      return <p key={index} className="text-[11px] leading-5 text-zinc-400">{line.slice(2).replaceAll("`", "")}</p>;
    }
    return <p key={index} className="text-[11px] leading-5 text-zinc-400">{line.replaceAll("`", "")}</p>;
  });
}

export default function PostmortemView({ content, path }) {
  if (!content) {
    return (
      <div className="flex min-h-64 flex-col items-center justify-center gap-2 text-center">
        <FileText size={17} className="text-label" aria-hidden="true" />
        <p className="text-xs text-zinc-400">No postmortem yet</p>
        <p className="text-[11px] text-label">A report is written after verification.</p>
      </div>
    );
  }

  return (
    <article className="mx-auto flex max-w-2xl flex-col gap-2 rounded-md border border-zinc-800 bg-[#111113] p-5">
      <p className="mb-2 font-mono text-[10px] text-label">{path}</p>
      {renderMarkdown(content)}
    </article>
  );
}
