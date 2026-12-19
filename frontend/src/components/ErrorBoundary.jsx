import { Component } from "react";

export default class ErrorBoundary extends Component {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return (
        <main className="grid min-h-screen place-items-center bg-[#111318] px-5 text-[#EDF0F4]">
          <section role="alert" className="w-full max-w-md rounded-xl border border-[#2A303C] bg-[#181B22] p-6">
            <p className="text-sm font-semibold">This view ran into a problem.</p>
            <p className="mt-2 text-sm leading-6 text-[#A2AAB6]">Your work is still safe. Reload the view to try again.</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 h-9 rounded-md bg-[#4C8BF5] px-3 text-sm font-medium text-white transition-colors hover:bg-[#3978E2]"
            >
              Reload view
            </button>
          </section>
        </main>
      );
    }

    return this.props.children;
  }
}

export class CanvasErrorBoundary extends Component {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  render() {
    return this.state.hasError ? this.props.fallback : this.props.children;
  }
}
