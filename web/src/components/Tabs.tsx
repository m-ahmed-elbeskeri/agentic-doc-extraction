import type { ReactNode } from "react";

import { rovingKeys } from "@/lib/a11y";
import { cx } from "@/lib/format";

export interface TabItem<T extends string> {
  id: T;
  content: ReactNode;
  tabId?: string; // the tab's element id, for a panel's aria-labelledby
  controls?: string; // the id of the panel it shows
}

export function Tabs<T extends string>({
  items,
  selected,
  onSelect,
  className,
  itemClass = "tab",
  vertical = false,
  label,
  labelledBy,
}: {
  items: TabItem<T>[];
  selected: T;
  /** `via`: "keys" while arrowing along (each step selects), "click" for a press. A page that keeps
   *  the tab in its history should add an entry only for a click, so Back skips the tabs passed. */
  onSelect: (id: T, via: "click" | "keys") => void;
  className?: string;
  itemClass?: string; // "tab" in a row, "side-link" in the sidebar
  vertical?: boolean;
  label?: string;
  labelledBy?: string;
}) {
  // Along the tabs' own direction only (WAI-ARIA tabs): the other arrows stay with the page.
  const keys = rovingKeys("[role=tab]", {
    group: "[role=tablist]",
    wrap: true,
    vertical,
    horizontal: !vertical,
    onMove: (tab) => {
      tab.focus();
      const id = items.find((t) => t.id === (tab as HTMLElement).dataset.tab)?.id;
      if (id !== undefined) onSelect(id, "keys");
    },
  });
  return (
    <div
      className={className}
      role="tablist"
      aria-label={label}
      aria-labelledby={labelledBy}
      aria-orientation={vertical ? "vertical" : undefined}
    >
      {items.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          data-tab={t.id}
          onKeyDown={keys}
          id={t.tabId}
          aria-controls={t.controls}
          aria-selected={t.id === selected}
          tabIndex={t.id === selected ? 0 : -1} // one Tab stop; the arrow keys move along
          className={cx(itemClass, t.id === selected && "is-active")}
          onClick={() => onSelect(t.id, "click")}
        >
          {t.content}
        </button>
      ))}
    </div>
  );
}
