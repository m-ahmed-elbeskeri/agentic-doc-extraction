/** How to look at a case's fields (Mistakes, Changed, On the page, All fields): the switch and an
 *  outline of the form's sections go in the run page's right sidebar (RunDetail's slot), and the
 *  page keeps a title saying which view it shows. */
import { useId } from "react";
import { createPortal } from "react-dom";

import { Tabs } from "@/components/Tabs";
import { cx, plural } from "@/lib/format";

import shared from "../runs.module.css";
import caseShared from "./case.module.css";
import type { CaseView } from "./caseViews";
import styles from "./CaseViewTabs.module.css";

export interface ViewTab {
  id: CaseView;
  label: string;
  count?: number;
}
export interface SectionOutline {
  name: string;
  wrong: number;
  silent: number;
}

/** The ids that tie the view tabs to the panel they switch (CaseReport's case body): made once
 *  by CaseReport from its own `useId`, since the tabs and the panel are drawn by two components. */
export interface CaseViewIds {
  body: string;
  tab: (v: CaseView) => string;
}

export const caseViewIds = (base: string): CaseViewIds => ({
  body: `${base}body`,
  tab: (v) => `${base}view-${v}`,
});

export function CaseViewTabs({
  ids,
  views,
  view,
  onView,
  navSlot,
  outline,
  here,
  onSection,
}: {
  ids: CaseViewIds;
  views: ViewTab[];
  view: CaseView;
  onView: (v: CaseView) => void;
  navSlot: HTMLElement; // the run page's sidebar slot
  outline: SectionOutline[];
  here: string | null; // the section in view, while scrolling All fields
  onSection: (name: string) => void;
}) {
  const showLabel = useId();
  // Each view tab switches the case body below it (CaseReport's panel).
  const tabIds = (v: ViewTab) => ({ tabId: ids.tab(v.id), controls: ids.body });
  const current = views.find((v) => v.id === view);
  return (
    <>
      {createPortal(
        <>
          <div className={shared["side-group"]}>
            <div className={shared["side-label"]} id={showLabel}>
              Show
            </div>
            <Tabs
              className={shared["side-list"]}
              itemClass="side-link"
              labelledBy={showLabel}
              vertical
              selected={view}
              onSelect={onView}
              items={views.map((v) => ({
                id: v.id,
                ...tabIds(v),
                content: (
                  <>
                    <span className={shared["side-text"]}>{v.label}</span>
                    {v.count !== undefined && (
                      <span className={shared["side-count"]}>
                        <span className="sr-only">, </span>
                        {v.count}
                      </span>
                    )}
                  </>
                ),
              }))}
            />
          </div>
          <nav className={shared["side-group"]} aria-label="Sections of the form">
            <div className={shared["side-label"]}>Sections</div>
            {outline.map((o) => (
              <button
                key={o.name}
                type="button"
                className={cx("side-link", styles["side-sub"], here === o.name && styles["is-here"])}
                aria-current={here === o.name ? "location" : undefined}
                onClick={() => onSection(o.name)}
                title={
                  o.wrong
                    ? `${plural(o.wrong, "mistake")}${o.silent ? `, ${o.silent} not flagged` : ""}`
                    : "No mistakes"
                }
              >
                <span className={shared["side-text"]}>{o.name}</span>
                {o.wrong > 0 && (
                  <span className={cx(shared["side-count"], o.silent ? "tone-bad" : "tone-warn")}>{o.wrong}</span>
                )}
              </button>
            ))}
          </nav>
        </>,
        navSlot,
      )}
      {/* With the switch in the sidebar, the page still says which view it shows. */}
      <h3 className={cx(caseShared["sub-title"], styles["case-view-title"])}>
        {current?.label}
        {current?.count !== undefined && <span className="muted"> {current.count}</span>}
      </h3>
    </>
  );
}
