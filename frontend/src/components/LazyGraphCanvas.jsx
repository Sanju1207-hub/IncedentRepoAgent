import { lazy, Suspense } from "react";
import { CanvasErrorBoundary } from "./ErrorBoundary.jsx";
import DependencyGraph2D from "./DependencyGraph2D.jsx";

const GraphCanvas = lazy(() => import("./3DGraphCanvas.jsx"));

export default function LazyGraphCanvas(props) {
  const fallback = <DependencyGraph2D {...props} />;

  return (
    <CanvasErrorBoundary fallback={fallback}>
      <Suspense fallback={fallback}>
        <GraphCanvas {...props} />
      </Suspense>
    </CanvasErrorBoundary>
  );
}
