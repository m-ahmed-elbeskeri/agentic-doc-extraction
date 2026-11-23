import "@fontsource/ibm-plex-sans/latin-400.css";
import "@fontsource/ibm-plex-sans/latin-500.css";
import "@fontsource/ibm-plex-sans/latin-600.css";
import "@fontsource/ibm-plex-mono/latin-400.css";
import "@fontsource/ibm-plex-mono/latin-500.css";
import "@/styles/index.css";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { ErrorBoundary } from "@/components/shell/ErrorBoundary";
import { useAddress } from "@/hooks/useAddress";
import { installDropGuard } from "@/lib/dropGuard";
import { installLeaveGuards } from "@/lib/leaveGuards";

import { App } from "./App";

/** A shell error (outside any page) shows a way out instead of a blank window; another URL retries. */
function Root() {
  return (
    <ErrorBoundary resetKey={useAddress()}>
      <App />
    </ErrorBoundary>
  );
}

// Before the app renders, so the leave guards hear a history move before any of the app's own URL
// listeners (lib/leaveGuards).
installLeaveGuards();
// A PDF dropped outside the Playground's drop zone does nothing, rather than replace the app.
installDropGuard();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
