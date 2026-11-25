import { WRITE_EVENT } from "./address";
import { onResetModuleState } from "./moduleState";

/**
 * Leave guards: a page with unsaved changes asks ("discard your changes?") before the app leaves it.
 * Each part of the page with unsaved changes registers its question (a guard). However many there
 * are, the user is asked once, with every question in one prompt, and one answer covers them all.
 * All their state is in `leave`:
 *   guards           the questions of the parts with unsaved changes
 *   allowed          a navigation the user already allowed: its address, or ANY (the page is being
 *                    left on purpose). The popstate that navigation causes is not asked again.
 *   guardedPageUrl   the guarded page's address, put back when Back or Forward is answered "stay"
 *                    (Back has already changed the address by the time the app can ask)
 *
 * What happens on each event:
 *   event                               asks?             then
 *   link click / go(to)                 yes, unless ANY   yes: allowed = to, navigate;  no: stay
 *   allowLeaving()                      no                allowed = ANY
 *   popstate, no guard, or our own      no                nothing (no form, or the put-back below)
 *   popstate, allowed matches           no                guardedPageUrl = here, allowed = null
 *   popstate, otherwise                 yes               yes: guardedPageUrl = here;  no: put it back
 *   writeParams (guards set)            no                guardedPageUrl = here
 *   last guard removed                  -                 allowed = null; click and beforeunload off
 */
const ANY = Symbol("any navigation");
interface Guard {
  question: string;
}
const leave = {
  guards: new Set<Guard>(),
  allowed: null as string | typeof ANY | null,
  guardedPageUrl: "",
};
const { guards } = leave;

/** Tests: drop every guard and its listeners, as a fresh page. */
onResetModuleState(() => {
  leave.guards.clear();
  leave.allowed = null;
  leave.guardedPageUrl = "";
  if (typeof window !== "undefined") detach();
});

/** Leaving on purpose (saved, or discarded after its own prompt): the next navigation skips the guards. */
function allowLeaving(): void {
  if (guards.size) leave.allowed = ANY;
}

/** Asks every guard's question in one prompt; true to leave. The same question from two parts is
 *  asked once. */
function userLetsGo(): boolean {
  const questions = [...new Set([...guards].map((g) => g.question))];
  return questions.length === 0 || window.confirm(questions.join("\n\n"));
}

/** Whether the app may go to `to`. A yes is remembered for that navigation, so the popstate it causes
 *  is not asked about a second time. */
function mayLeave(to?: string): boolean {
  if (leave.allowed === ANY) return true;
  if (!userLetsGo()) return false;
  leave.allowed = guards.size && to !== undefined && to !== window.location.hash ? to : null;
  return true;
}

/** Stops an in-app link when the page may not be left. A link whose own handler already acted (a
 *  form's Cancel calls preventDefault) is left alone. */
function onLinkClick(e: MouseEvent): void {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const link = (e.target as Element | null)?.closest?.('a[href^="#"]');
  const to = link?.getAttribute("href");
  if (link && to && !link.getAttribute("target") && to !== window.location.hash && !mayLeave(to)) e.preventDefault();
}
const onUnload = (e: BeforeUnloadEvent) => e.preventDefault();

function onHistoryMove(): void {
  if (!guards.size || window.location.href === leave.guardedPageUrl) return;
  const allowed = leave.allowed === ANY || (leave.allowed !== null && window.location.hash === leave.allowed);
  leave.allowed = null;
  if (allowed || mayLeave()) {
    leave.guardedPageUrl = window.location.href;
    return;
  }
  // A new entry, not history.forward()/back(): the move's direction and distance are unknown here,
  // so stepping back to the page could miss it. The cost: the entry the user left is replaced.
  history.pushState(history.state, "", leave.guardedPageUrl);
  window.dispatchEvent(new Event(WRITE_EVENT));
}

/** Asks `question` before the page is left: links and go() before they go, Back and Forward after
 *  they moved (see guardedPageUrl), closing the tab through the browser's own prompt. Returns the
 *  cleanup, which removes this guard. */
function guardLeaving(question: string): () => void {
  const guard: Guard = { question };
  if (!guards.size) {
    leave.guardedPageUrl = window.location.href;
    document.addEventListener("click", onLinkClick);
    window.addEventListener("beforeunload", onUnload);
  }
  guards.add(guard);
  return () => {
    guards.delete(guard);
    if (guards.size) return;
    leave.allowed = null;
    detach();
  };
}

function detach(): void {
  document.removeEventListener("click", onLinkClick);
  window.removeEventListener("beforeunload", onUnload);
}

const onAddressWrite = () => {
  // writeParams changed the guarded page's own URL: that is the one to put back.
  if (guards.size) leave.guardedPageUrl = window.location.href;
};
let installed = false;

/** Start listening for history moves. Called once, before the app's own URL listeners (main.tsx does,
 *  when it loads, before createRoot; testSetup.ts for the tests): in a browser React renders between
 *  two listeners of one event, so a form the new page unmounts would remove a listener added later
 *  before it could ask. Safe to call again. */
export function installLeaveGuards(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("popstate", onHistoryMove);
  window.addEventListener(WRITE_EVENT, onAddressWrite);
}

/** The one way in to the leave guards (their state is `leave`, above):
 *  - `add(question)`: ask `question` before the app leaves the page; returns the cleanup.
 *  - `mayLeave(to)`: whether the app may go to `to` (go() and in-app links ask it).
 *  - `allowNext()`: the page is being left on purpose; the next navigation skips the guards. */
export const leaveGuards = { add: guardLeaving, mayLeave, allowNext: allowLeaving, install: installLeaveGuards };
