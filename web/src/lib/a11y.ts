/** Keyboard and pointer helpers with no React in them: activating, row picks, roving focus. */
import type { KeyboardEvent, MouseEvent } from "react";

/** Enter and Space activate an element that is not a native button. */
export const activate = (fn: () => void) => (e: KeyboardEvent) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    fn();
  }
};

/** What a click on a row leaves to itself: a control of its own (which does its own thing, or is
 *  the row's `.row-pick` button or link, which picks it already), or a cell marked
 *  `data-own-click` (a checkbox's cell, so a near miss does not open the row). */
const OWN_CLICK = "a, button, input, select, textarea, label, [data-own-click]";

/** A row's click handler: a click anywhere on the row picks it, except on a control of its own
 *  (OWN_CLICK). Keyboards use the row's button or link, so the row itself is not a control. */
export const rowPick = (fn: () => void) => (e: MouseEvent) => {
  if (!(e.target as Element).closest(OWN_CLICK)) fn();
};

/** Where an arrow key moves in a list of `count` items from item `i`: `step` (+1 or -1) along,
 *  stopping at the ends, or going round with `wrap`. From no item (-1) it goes to the first. */
export function nextIndex(i: number, count: number, step: number, wrap = false): number {
  if (count === 0) return -1;
  if (i < 0) return 0;
  return wrap ? (((i + step) % count) + count) % count : Math.max(0, Math.min(count - 1, i + step));
}

type Item = HTMLElement | SVGElement;

export interface RovingOptions {
  /** The group, as a selector the handler's element sits in (the handler is on each item); by
   *  default the element the handler is on is the group. Found from the event, not a ref, so the
   *  handler can be made while rendering. */
  group?: string;
  wrap?: boolean; // past the last item comes the first (tabs, radios)
  vertical?: boolean; // only up and down move: left and right are left to the page (turning pages)
  rows?: string; // a grid's rows: up and down change row, keeping the column
  current?: (group: Element) => Element | null; // the item moved from when focus is on none; else the focused one
  onMove: (item: Item) => void; // focus it, and select it if moving selects
}

/** Focus the item and click it: arrow keys on tabs and radios select as they move. */
export const focusAndClick = (item: Item): void => {
  item.focus();
  if (item instanceof HTMLElement) item.click();
};

/**
 * Arrow keys for a group with one Tab stop (a roving tabindex): the `selector` items in the group
 * (`opts.group`), in document order. Returns the keydown handler, for the items or the group.
 * Right and down go forward, left and up back; in a grid (`rows`) left and right run on through
 * every item while up and down change row. Home and End go to the first and last item (of the
 * row, in a grid).
 */
export function rovingKeys(selector: string, opts: RovingOptions) {
  return (e: KeyboardEvent): void => {
    const upDown = e.key === "ArrowDown" || e.key === "ArrowUp";
    const across = e.key === "ArrowRight" || e.key === "ArrowLeft";
    const ends = e.key === "Home" || e.key === "End";
    const here = e.currentTarget;
    const root = opts.group ? here.closest(opts.group) : here;
    if (!root || !(upDown || ends || (across && !opts.vertical))) return;
    const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : -1;
    const from = opts.current ? opts.current(root) : (e.target as Element).closest(selector);
    const items = (within: Element) => [...within.querySelectorAll<Item>(selector)];
    let target: Item | undefined;
    if (ends) {
      // In a grid, the ends of the row; otherwise of the whole set.
      const row = opts.rows ? [...root.querySelectorAll(opts.rows)].find((r) => from && r.contains(from)) : null;
      const all = items(row ?? root);
      target = e.key === "Home" ? all[0] : all[all.length - 1];
    } else if (opts.rows && upDown) {
      const rows = [...root.querySelectorAll(opts.rows)];
      const r = rows.findIndex((row) => from && row.contains(from));
      const fromRow = rows[r];
      const col = fromRow ? Math.max(0, items(fromRow).indexOf(from as Item)) : 0;
      const row = rows[nextIndex(r, rows.length, step)];
      const cells = row ? items(row) : [];
      target = cells[Math.min(col, cells.length - 1)];
    } else {
      const all = items(root);
      target = all[nextIndex(from ? all.indexOf(from as Item) : -1, all.length, step, opts.wrap)];
    }
    if (!target) return;
    e.preventDefault();
    opts.onMove(target);
  };
}

/** The element inside `container` whose `data-path` is `path` (field rows and boxes carry one). */
export function rowFor<T extends HTMLElement | SVGElement = HTMLElement>(
  container: Element | null,
  path: string | null,
  selector = "[data-path]",
): T | null {
  if (!container || !path) return null;
  return [...container.querySelectorAll<T>(selector)].find((el) => el.dataset.path === path) ?? null;
}

/** Flash a row so the eye finds what a click jumped to, scrolling it into view first unless
 *  `scroll` is false. Instant, not smooth: smooth scrolling is skipped in some embedded and
 *  background tabs, which made a jump look as if nothing happened. */
export function flashRow(row: HTMLElement | null, scroll: ScrollLogicalPosition | false = "center"): void {
  if (!row) return;
  if (scroll) row.scrollIntoView({ block: scroll, behavior: "auto" });
  row.classList.remove("flash");
  void row.offsetWidth; // restart the animation
  row.classList.add("flash");
}
