import { lazy, Suspense } from "react";

const GraphCanvas = lazy(() => import("./3DGraphCanvas.jsx"));

export default function LazyGraphCanvas(props) {
  return (
    <Suspense fallback={<div className="grid h-full min-h-40 place-items-center text-[10px] text-[#6B7280]">Loading architecture graph…</div>}>
      <GraphCanvas {...props} />
    </Suspense>
  );
}
