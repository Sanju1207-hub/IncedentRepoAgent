import { cn } from "../../lib/utils.js";

const tones = {
  neutral: "border-zinc-700 bg-zinc-900 text-zinc-300",
  red: "border-red-900/70 bg-red-950/40 text-red-300",
  green: "border-green-900/70 bg-green-950/40 text-green-300",
  amber: "border-amber-900/70 bg-amber-950/40 text-amber-300",
};

export function Badge({ className, tone = "neutral", ...props }) {
  return (
    <span
      className={cn(
        "inline-flex h-5 items-center rounded border px-1.5 text-[10px] font-medium uppercase tracking-[0.08em]",
        tones[tone],
        className,
      )}
      {...props}
    />
  );
}
