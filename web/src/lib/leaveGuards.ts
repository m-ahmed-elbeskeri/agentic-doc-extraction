import { WRITE_EVENT } from "./address";
import { onResetModuleState } from "./moduleState";

/**
 * Leave guards: a page with unsaved changes asks ("discard your changes?") before the app leaves it.
 * Each part of a page with unsaved changes registers a guard: a function that returns true to stay.
 * All their state is in `leave`:
 *   stays    the guards; any one that says "stay" keeps the page
 *   granted  a navigation the user already allowed: its address, or ANY (the page is being left on
 *            purpose). The popstate that navigation causes is not asked about a second time.
 *   keptUrl  the guarded page's address, put back when Back or Forward is answered with "stay"
 *            (Back has already changed the address by the time the app can ask)
 *
 * What happens on each event:
 *   event                         asks the guards?      then
 *   link click / go(to)           yes, unless ANY       yes: granted = to, navigate;  no: stay
 *   allowLeaving()                no                    granted = ANY
 *   popstate, no guard or keptUrl no                    nothing (no form, or our own put-back)
 *   popstate, granted matches     no                    keptUrl = here, granted = null
 *   popstate, otherwise           yes                   yes: keptUrl = here;  no: push keptUrl back
 *   writeParams (guards set)      no                    keptUrl = here
 *   last guard removed            -                     granted = null; click and beforeunload off
 */
const ANY = Symbol("any navigation");
const leave = {
  stays: new Set<() => boolean>(),
  granted: null as string | typeof ANY | null,
  keptUrl: "",
};
const guards = leave.stays;

/** Tests: drop every guard and its listeners, as a fresh page. */
onResetModuleState(() => {
  leave.stays.clear();
  leave.granted = null;
  leave.keptUrl = "";
  if (typeof window !== "undefined") detach();
});

/** Leaving on purpose (saved, or discarded after its own prompt): the next navigation skips the guards. */
function allowLeaving(): void {
  if (guards.size) leave.granted = ANY;
}

/** Whether the app may go to `to`. A yes is remembered for that navigation, so the popstate it causes
 *  does not ask the same guards a second time. */
function mayLeave(to?: string): boolean {
  if (leave.granted === ANY) return true;
  if ([...guards].some((stay) => stay())) return false;
  leave.granted = guards.size && to !== undefined && to !== window.location.hash ? to : null;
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
  if (!guards.size || window.location.href === leave.keptUrl) return;
  const allowed = leave.granted === ANY || (leave.granted !== null && window.location.hash === leave.granted);
  leave.granted = null;
  if (allowed || mayLeave()) {
    leave.keptUrl = window.location.href;
    return;
  }
  // A new entry, not history.forward()/back(): the move's direction and distance are unknown here,
  // so stepping back to the page could miss it. The cost: the entry the user left is replaced.
  history.pushState(history.state, "", leave.keptUrl);
  window.dispatchEvent(new Event(WRITE_EVENT));
}

/** Ask `stay` before leaving: links and go() before, Back/Forward after (see keptUrl), tab close via beforeunload. */
function guardLeaving(stay: () => boolean): () => void {
  if (!guards.size) {
    leave.keptUrl = window.location.href;
    document.addEventListener("click", onLinkClick);
    window.addEventListener("beforeunload", onUnload);
  }
  guards.add(stay);
  return () => {
    guards.delete(stay);
    if (guards.size) return;
    leave.granted = null;
    detach();
  };
}

function detach(): void {
  document.removeEventListener("click", onLinkClick);
  window.removeEventListener("beforeunload", onUnload);
}

const onAddressWrite = () => {
  // writeParams changed the guarded page's own URL: that is the one to put back.
  if (guards.size) leave.keptUrl = window.location.href;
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
 *  - `add(stay)`: ask `stay` before the app leaves the page; returns the cleanup.
 *  - `mayLeave(to)`: whether the app may go to `to` (go() and in-app links ask it).
 *  - `allowNext()`: the page is being left on purpose; the next navigation skips the guards. */
export const leaveGuards = { add: guardLeaving, mayLeave, allowNext: allowLeaving, install: installLeaveGuards };
