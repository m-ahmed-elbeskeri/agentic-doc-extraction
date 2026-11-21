/** Run before every test file (vitest.config.ts), with mocks restored and stubbed globals put
 *  back after each test (restoreMocks, unstubGlobals there). */
import { afterEach } from "vitest";

import { clearApiCache } from "./api/cache";

// The API cache is module state: cleared after each test, so one test's answers never reach the next.
afterEach(clearApiCache);

if (typeof document !== "undefined") {
  // jsdom lays nothing out, so it does not scroll: a no-op, which a test that wants to know who
  // asked to be scrolled to spies on (vi.spyOn(Element.prototype, "scrollIntoView")).
  Element.prototype.scrollIntoView = () => {};
  // What a test rendered goes after it.
  const { cleanup } = await import("@testing-library/react");
  afterEach(cleanup);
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
