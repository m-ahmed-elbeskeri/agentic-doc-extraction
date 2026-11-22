/** Run before every test file (vitest.config.ts), with mocks restored and stubbed globals put
 *  back after each test (restoreMocks, unstubGlobals there). */
import { afterEach } from "vitest";

import { resetAuthForTests } from "./api/auth";
import { clearApiCache } from "./api/cache";

// Module state and the tab's storage are cleared after each test, so nothing one test left
// (cached answers, a token, a prompt, what a page kept for a reload) reaches the next.
afterEach(() => {
  clearApiCache();
  resetAuthForTests();
  if (typeof sessionStorage !== "undefined") sessionStorage.clear();
});

if (typeof document !== "undefined") {
  // jsdom lays nothing out, so it does not scroll: a no-op, which a test that wants to know who
  // asked to be scrolled to spies on (vi.spyOn(Element.prototype, "scrollIntoView")).
  Element.prototype.scrollIntoView = () => {};
  // What a test rendered goes after it.
  const { cleanup, configure } = await import("@testing-library/react");
  afterEach(cleanup);
  // findBy*/waitFor wait 1 s by default; under coverage on a busy machine a page can take longer
  // to render, which made tests fail at random. 5 s stays well inside testTimeout (20 s).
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
