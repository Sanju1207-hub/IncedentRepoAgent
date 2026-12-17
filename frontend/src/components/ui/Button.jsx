import { cn } from "../../lib/utils.js";

const variants = {
  primary: "border border-zinc-300 bg-zinc-100 text-zinc-950 hover:bg-white",
  secondary: "border border-zinc-700 bg-[#18181B] text-zinc-200 hover:bg-zinc-800",
  ghost: "border border-transparent text-zinc-400 hover:border-zinc-700 hover:bg-zinc-900 hover:text-zinc-100",
  danger: "border border-red-900/80 bg-red-950/40 text-red-300 hover:bg-red-950/70",
};

export function Button({
  className,
  variant = "secondary",
  size = "default",
  ...props
}) {
  return (
    <button
      className={cn(
        "inline-flex min-h-9 items-center justify-center gap-2 rounded-md px-3 text-[13px] font-medium transition-[background-color,border-color,color,transform] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-400 disabled:pointer-events-none disabled:opacity-45",
        size === "icon" && "size-9 min-h-9 p-0",
        variants[variant],
        className,
      )}
      {...props}
    />
  );
}
