/** The last line of defence around a page: an error while it renders shows what went wrong and a
 *  way out, instead of a blank app. */
import type { ErrorInfo, ReactNode } from "react";
import { Component } from "react";

import { messageOf } from "../lib/format";
import { pageHref, ROUTES } from "../lib/routes";
import { PageHead } from "./PageHead";

interface Props {
  /** Names the page shown: a new value (another URL) clears the error and renders it again. */
  resetKey: string;
  children: ReactNode;
}

export class ErrorBoundary extends Component<Props, { error: unknown; key: string }> {
  state = { error: null as unknown, key: this.props.resetKey };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  // Following the route while rendering, so the next page never flashes the old error.
  static getDerivedStateFromProps(props: Props, state: { error: unknown; key: string }) {
    return props.resetKey === state.key ? null : { error: null, key: props.resetKey };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error("Page failed to render", error, info.componentStack);
  }

  render() {
    if (this.state.error === null) return this.props.children;
    return (
      <div className="view">
        <PageHead
          title="This page failed"
          intro="Something went wrong while drawing it. The rest of the app still works."
        />
        <div className="alert confirm" role="alert">
          <span className="mono">{messageOf(this.state.error)}</span>
          <span className="row gap">
            <button type="button" onClick={() => window.location.reload()}>
              Reload
            </button>
            {/* Somewhere else to go: not the page that failed. */}
            {(["playground", "runs"] as const)
              .filter((view) => !window.location.hash.startsWith(pageHref(view)))
              .map((view) => (
                <a key={view} className="button" href={pageHref(view)}>
                  Go to {ROUTES.find((r) => r.id === view)?.label}
                </a>
              ))}
          </span>
        </div>
      </div>
    );
  }
}
