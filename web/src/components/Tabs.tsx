import type { ReactNode } from "react";

import { focusAndClick, rovingKeys } from "../lib/a11y";
import { cx } from "../lib/format";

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
  onSelect: (id: T) => void;
  className?: string;
  itemClass?: string; // "tab" in a row, "side-link" in the sidebar
  vertical?: boolean;
  label?: string;
  labelledBy?: string;
}) {
  const keys = rovingKeys("[role=tab]", { group: "[role=tablist]", wrap: true, onMove: focusAndClick });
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
          onKeyDown={keys}
          id={t.tabId}
          aria-controls={t.controls}
          aria-selected={t.id === selected}
          tabIndex={t.id === selected ? 0 : -1} // one Tab stop; the arrow keys move along
          className={cx(itemClass, t.id === selected && "is-active")}
          onClick={() => onSelect(t.id)}
        >
          {t.content}
        </button>
      ))}
    </div>
  );
}
