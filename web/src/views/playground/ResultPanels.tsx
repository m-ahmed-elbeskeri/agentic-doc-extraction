/** The page viewer beside the result tabs, all following one PanelView. */
import type { Dispatch, Ref, SetStateAction } from "react";
import { useId } from "react";

import { urls } from "@/api/client";
import type { ExtractResponse, Field } from "@/api/types";
import { PageViewer } from "@/components/domain/PageViewer";
import { Tabs } from "@/components/ui/Tabs";
import { cx } from "@/lib/format";

import { FieldList } from "./FieldList";
import { GoldenDiff } from "./GoldenDiff";
import { IssueList } from "./IssueList";
import { JsonPanel } from "./JsonPanel";
import type { Context, PanelView } from "./panelState";
import { TAB_LABEL, TABS, turnTo } from "./panelState";
import pageStyles from "./playground.module.css";
import styles from "./ResultPanels.module.css";
import { SaveCase } from "./SaveCase";

export function ResultPanels({
  result,
  previous,
  view,
  setView,
  fields: fieldsWithGaps,
  ctx,
  onSelect: select,
  sectionRef,
}: {
  result: ExtractResponse;
  previous: boolean; // a new extraction runs: this is the last one's, dimmed
  view: PanelView;
  setView: Dispatch<SetStateAction<PanelView>>;
  fields: Field[]; // the fields read, with the unread areas worth showing
  ctx: Context;
  onSelect: (path: string | null, opts?: { keepTab?: boolean }) => void;
  sectionRef: Ref<HTMLElement>; // the page keys, and where the summary scrolls to
}) {
  const ids = useId(); // the result tabs and the panel they switch
  const { page, tab } = view;
  const setPage = (n: number) => setView((v) => turnTo(v, n));
  return (
    <section
      className={cx(pageStyles["split"], previous && pageStyles["is-previous"])}
      // While a new run goes on, the previous result can be looked at but not used (Save case, tabs).
      inert={previous}
      ref={sectionRef}
      aria-label="Result"
    >
      <div className={cx(styles["viewer-card"], "card")}>
        <PageViewer
          pages={result.pages}
          page={page}
          onPage={setPage}
          note={view.openNote}
          src={(n) => urls.runPage(result.run_id, n)}
          fields={fieldsWithGaps}
          selected={view.selected}
          onSelect={select}
          quarantined={ctx.quarantined}
          truth={ctx.truth}
        />
      </div>
      <div className={cx(styles["panel"], "card")}>
        <Tabs
          className="tabs"
          label="Result"
          selected={tab}
          onSelect={(t) => setView((v) => ({ ...v, tab: t }))}
          items={TABS.map((t) => ({
            id: t,
            tabId: `${ids}tab-${t}`,
            controls: `${ids}panel`,
            content: (
              <>
                {TAB_LABEL[t]}
                {/* A count only where there is one: JSON and Golden have none. */}
                {(t === "fields" || t === "issues") && (
                  <span className="tab-count">
                    {t === "fields" ? fieldsWithGaps.length : result.report.issues.length}
                  </span>
                )}
              </>
            ),
          }))}
        />
        <div className={styles["panel-body"]} role="tabpanel" id={`${ids}panel`} aria-labelledby={`${ids}tab-${tab}`}>
          {tab === "fields" && (
            <FieldList
              fields={fieldsWithGaps}
              page={page}
              scope={view.scope}
              onScope={(scope) => setView((v) => ({ ...v, scope }))}
              ctx={ctx}
              selected={view.selected}
              flash={view.flash}
              onSelect={select}
            />
          )}
          {tab === "issues" && (
            <IssueList
              issues={result.report.issues}
              selected={view.selected}
              onSelect={(p) => select(p, { keepTab: true })}
              onOpen={(p) => select(p)}
            />
          )}
          {tab === "json" && <JsonPanel result={result} />}
          {tab === "golden" && (
            <>
              <GoldenDiff result={result} onSelect={select} />
              {/* Keyed by run: a new result starts the form afresh. */}
              <SaveCase key={result.run_id} result={result} />
            </>
          )}
        </div>
      </div>
    </section>
  );
}
