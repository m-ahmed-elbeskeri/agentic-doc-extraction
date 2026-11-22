/** A case's view switch and section outline, drawn into the run page's right sidebar (RunDetail's slot). */
import { useId } from "react";
import { createPortal } from "react-dom";

import { Tabs } from "@/components/Tabs";
import { cx, plural } from "@/lib/format";

import pageStyles from "../runs.module.css";
import caseStyles from "./case.module.css";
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

/** Ids tying the view tabs to the case body they switch; made once by CaseReport, as two components draw them. */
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
  const tabIds = (v: ViewTab) => ({ tabId: ids.tab(v.id), controls: ids.body });
  const current = views.find((v) => v.id === view);
  return (
    <>
      {createPortal(
        <>
          <div className={pageStyles["side-group"]}>
            <div className={pageStyles["side-label"]} id={showLabel}>
              Show
            </div>
            <Tabs
              className={pageStyles["side-list"]}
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
                    <span className={pageStyles["side-text"]}>{v.label}</span>
                    {v.count !== undefined && (
                      <span className={pageStyles["side-count"]}>
                        <span className="sr-only">, </span>
                        {v.count}
                      </span>
                    )}
                  </>
                ),
              }))}
            />
          </div>
          <nav className={pageStyles["side-group"]} aria-label="Sections of the form">
            <div className={pageStyles["side-label"]}>Sections</div>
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
                <span className={pageStyles["side-text"]}>{o.name}</span>
                {o.wrong > 0 && (
                  <span className={cx(pageStyles["side-count"], o.silent ? "tone-bad" : "tone-warn")}>{o.wrong}</span>
                )}
              </button>
            ))}
          </nav>
        </>,
        navSlot,
      )}
      {/* With the switch in the sidebar, the page still says which view it shows. */}
      <h3 className={cx(caseStyles["sub-title"], styles["case-view-title"])}>
        {current?.label}
        {current?.count !== undefined && <span className="muted"> {current.count}</span>}
      </h3>
    </>
  );
}
