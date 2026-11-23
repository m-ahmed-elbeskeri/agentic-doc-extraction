/** Runs before every test file; vitest.config.ts also restores mocks and unstubs globals after each test. */
import { afterEach } from "vitest";

import { resetAuthForTests } from "@/api/auth";
import { clearApiCache } from "@/api/cache";
import { resetImageStatusForTests } from "@/hooks/useImageStatus";
import { installLeaveGuards, resetGuardsForTests } from "@/lib/leaveGuards";

// As main.tsx does when it loads, before createRoot; tests render pages without main.tsx.
installLeaveGuards();

// Clear module state and storage after each test, so nothing reaches the next.
afterEach(() => {
  clearApiCache();
  resetAuthForTests();
  resetImageStatusForTests();
  if (typeof window !== "undefined") resetGuardsForTests();
  if (typeof sessionStorage !== "undefined") sessionStorage.clear();
  if (typeof localStorage !== "undefined") localStorage.clear();
});

if (typeof document !== "undefined") {
  // jsdom does no layout or scrolling: a no-op that tests can spy on.
  Element.prototype.scrollIntoView = () => {};
  const { cleanup, configure } = await import("@testing-library/react");
  afterEach(cleanup);
  // The 1 s default flaked under coverage on a busy machine; 5 s stays well inside testTimeout (20 s).
  configure({ asyncUtilTimeout: 5000 });
  // jsdom has <dialog> but not its modal methods: enough of them for components that use one.
  type Modal = HTMLDialogElement & { returnFocus?: Element | null };
  if (!("showModal" in HTMLDialogElement.prototype))
    Object.assign(HTMLDialogElement.prototype, {
      showModal(this: Modal) {
        this.returnFocus = document.activeElement;
        this.setAttribute("open", "");
      },
      close(this: Modal) {
        if (!this.open) return;
        this.removeAttribute("open");
        if (this.returnFocus instanceof HTMLElement) this.returnFocus.focus();
        this.dispatchEvent(new Event("close"));
      },
    });
}
