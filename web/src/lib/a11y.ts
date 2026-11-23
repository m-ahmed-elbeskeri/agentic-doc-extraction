/** React-free keyboard and pointer helpers: activation, row picks, roving focus. */
import type { KeyboardEvent, MouseEvent } from "react";

/** Enter and Space activate an element that is not a native button. */
export const activate = (fn: () => void) => (e: KeyboardEvent) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    fn();
  }
};

/** Ignored by row clicks: own controls (incl. `.row-pick`) and `data-own-click` cells, so near misses don't open it. */
const OWN_CLICK = "a, button, input, select, textarea, label, [data-own-click]";

/** Picks the row on a click outside OWN_CLICK. Keyboards use the row's button or link; the row is not a control. */
export const rowPick = (fn: () => void) => (e: MouseEvent) => {
  if (!(e.target as Element).closest(OWN_CLICK)) fn();
};

/** Arrow-key target from `i`: `step` along, clamped at the ends or wrapping with `wrap`. From -1 it goes to 0. */
export function nextIndex(i: number, count: number, step: number, wrap = false): number {
  if (count === 0) return -1;
  if (i < 0) return 0;
  return wrap ? (((i + step) % count) + count) % count : Math.max(0, Math.min(count - 1, i + step));
}

type Item = HTMLElement | SVGElement;

export interface RovingOptions {
  /** Selector of the group around the item (default: the handler's element); found from the event, not a ref. */
  group?: string;
  wrap?: boolean; // past the last item comes the first (tabs, radios)
  vertical?: boolean; // only up and down move: left and right are left to the page (turning pages)
  horizontal?: boolean; // only left and right move: up and down are left to the page (a row of tabs)
  rows?: string; // a grid's rows: up and down change row, keeping the column
  current?: (group: Element) => Element | null; // the item moved from when focus is on none; else the focused one
  onMove: (item: Item) => void; // focus it, and select it if moving selects
}

/** Focus the item and click it: arrow keys on tabs and radios select as they move. */
export const focusAndClick = (item: Item): void => {
  item.focus();
  if (item instanceof HTMLElement) item.click();
};

/** Roving-tabindex keydown handler over the group's `selector` items. Right/down forward, left/up back; with `rows`,
 *  left/right run through every item and up/down change row. Home/End go to the ends (of the row, in a grid). */
export function rovingKeys(selector: string, opts: RovingOptions) {
  return (e: KeyboardEvent): void => {
    const upDown = e.key === "ArrowDown" || e.key === "ArrowUp";
    const across = e.key === "ArrowRight" || e.key === "ArrowLeft";
    const ends = e.key === "Home" || e.key === "End";
    const here = e.currentTarget;
    const root = opts.group ? here.closest(opts.group) : here;
    if (!root || !((upDown && !opts.horizontal) || ends || (across && !opts.vertical))) return;
    const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : -1;
    const from = opts.current ? opts.current(root) : (e.target as Element).closest(selector);
    const items = (within: Element) => [...within.querySelectorAll<Item>(selector)];
    let target: Item | undefined;
    if (ends) {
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

/** Flash a row, scrolling it into view unless `scroll` is false; instantly, as some background tabs skip smooth. */
export function flashRow(row: HTMLElement | null, scroll: ScrollLogicalPosition | false = "center"): void {
  if (!row) return;
  if (scroll) row.scrollIntoView({ block: scroll, behavior: "auto" });
  row.classList.remove("flash");
  void row.offsetWidth; // restart the animation
  row.classList.add("flash");
}
