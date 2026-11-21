/** One case of a run: its field map, then its fields as a table (mistakes, changes, all) or on the
 *  page. Which view and field are shown lives in the URL (useCaseViewState), so links land
 *  on them. */
import { useEffect, useId, useMemo, useRef } from "react";

import type { EvalCase, FieldResult } from "../../../api/types";
import { Alert } from "../../../components/Alert";
import { NeedsPerson, TraceLinkView } from "../../../components/RunMarks";
import { useLabels } from "../../../hooks/useLabels";
import { flashRow, rowFor } from "../../../lib/a11y";
import { bySection, flaggedPaths, STATUSES } from "../../../lib/fields";
import { cx } from "../../../lib/format";
import { caseName } from "../../../lib/labels";
import { GateChecks } from "../gates/GateChecks";
import { gateWords, thresholdsOf } from "../gates/gates";
import shared from "../runs.module.css";
import { changedAgainst, mistakesFirst } from "./caseFields";
import { CaseOnPage } from "./CaseOnPage";
import styles from "./CaseReport.module.css";
import { viewsFor } from "./caseViewState";
import type { ViewTab } from "./CaseViewTabs";
import { caseViewIds, CaseViewTabs } from "./CaseViewTabs";
import { ChangedTable } from "./ChangedTable";
import { FieldMap } from "./FieldMap";
import { FieldTable } from "./FieldTable";
import { useCaseViewState } from "./useCaseViewState";
import { useSectionSpy } from "./useSectionSpy";

/** What the parts of a case report (its tables, field map and page view) read about the case
 *  shown, built once by CaseReport and passed down as one object: the lookups by path, the
 *  field focused, and what picking or locating a field does. */
export interface CaseLens {
  silent: ReadonlySet<string>; // mistakes no check flagged
  flagged: ReadonlySet<string>; // fields a check sent for review (lib/fields flaggedPaths)
  focus: string | null;
  inB?: ReadonlyMap<string, FieldResult>; // B's result by path, when comparing
  bTitle?: string; // B's name, for its column
  onSelect: (path: string | null) => void; // focus a field (null: none)
  onPage: (path: string) => void; // show a field in the page view
}

export function CaseReport({
  run,
  evalCase,
  previous,
  titles,
  navSlot,
}: {
  run: string;
  evalCase: EvalCase;
  previous?: EvalCase;
  titles: { now: string; before: string } | null;
  navSlot: HTMLElement; // the run page's sidebar slot, for the view tabs and the section outline
}) {
  const { groupOf } = useLabels();
  // B's result for each field, by path: built once for the grid, the tables and the page view.
  const inB = useMemo(() => (previous ? new Map(previous.fields.map((f) => [f.path, f])) : undefined), [previous]);
  const silent = useMemo(() => new Set(evalCase.review_quality?.silent_error_paths ?? []), [evalCase]);
  // Every field a check sent for review, right or wrong: what "fields not flagged" counts against.
  // Only fields that are scored: a flagged path with no ground-truth entry has no row to show.
  // The page view is given this set too, so the tables and the page never disagree.
  const flagged = useMemo(() => flaggedPaths(evalCase.ops?.review, evalCase.fields), [evalCase]);
  const mistakes = useMemo(() => mistakesFirst(evalCase.fields, silent), [evalCase.fields, silent]);
  const changed = useMemo(() => changedAgainst(evalCase.fields, inB), [evalCase.fields, inB]);
  const changedPaths = useMemo(() => new Set(changed.map((x) => x.f.path)), [changed]);
  // What is shown: the view, filters and focused field (all kept in the URL). Checked against
  // the views on offer as it renders, so Changed opens as soon as the compared run arrives.
  const { view, filter, flaggedOnly, focus, pulse, pageChoice, dispatch } = useCaseViewState(
    evalCase,
    viewsFor(Boolean(previous)),
    mistakes.length ? "mistakes" : "all",
  );
  const body = useRef<HTMLDivElement>(null);
  const ids = caseViewIds(useId()); // the view tabs and the case body they switch
  // By the names the tables head their sections with, so the grid's rows, the sidebar's outline
  // and the headings it scrolls to all agree (two trustees are two sections).
  const sections = useMemo(() => bySection(evalCase.fields, groupOf), [evalCase.fields, groupOf]);
  // The sidebar's section outline: jump to a section in All fields, and mark the one in view.
  const spy = useSectionSpy(body, sections, silent, {
    shown: view === "all",
    listening: view === "all",
    layout: `${filter.join()}|${flaggedOnly}`,
  });
  const toSection = (name: string) => {
    dispatch({ type: "sections" });
    spy.jumpTo(name);
  };

  const pick = (field: FieldResult) =>
    dispatch({
      type: "pick",
      field,
      shown: view,
      changed: changedPaths.has(field.path),
      flagged: flagged.has(field.path),
    });
  // One object for the tables, the grid and the page view, kept while what it holds is.
  const bTitle = titles?.before;
  const lens = useMemo<CaseLens>(
    () => ({
      silent,
      flagged,
      focus,
      inB,
      bTitle,
      onSelect: (path) => dispatch({ type: "focus", path }),
      onPage: (path) => dispatch({ type: "locate", path }),
    }),
    [silent, flagged, focus, inB, bTitle, dispatch],
  );
  // A picked field: scroll to its row and flash it (table views; the page view does its own).
  useEffect(() => {
    if (view !== "page") flashRow(rowFor(body.current, focus, "tr[data-path]"));
  }, [focus, pulse, view]);

  const views: ViewTab[] = [
    { id: "mistakes", label: "Mistakes", count: mistakes.length },
    ...(previous ? [{ id: "changed" as const, label: "Changed", count: changed.length }] : []),
    { id: "page", label: "On the page" },
    { id: "all", label: "All fields", count: evalCase.fields.length },
  ];
  // All fields: in form order, grouped by section (the Mistakes tab is the severity-ordered view).
  const rows = evalCase.fields.filter((f) => filter.includes(f.status) && (!flaggedOnly || flagged.has(f.path)));

  const recorded = thresholdsOf(evalCase);
  const gateTitle = recorded ? gateWords(recorded).full : undefined;
  return (
    <section className={cx(styles["case"], "card")} id={`case-${evalCase.id}`}>
      <div className={styles["case-head"]}>
        <div>
          <h2 className={styles["case-title"]}>{caseName(evalCase.id)}</h2>
          <div className={cx(styles["case-meta"], "small")}>
            <span className="muted">{evalCase.input}</span>
            <span className="muted" title={gateTitle}>
              <GateChecks evalCase={evalCase} />
            </span>
            <NeedsPerson yes={evalCase.ops?.review.needs_person} />
            {evalCase.trace?.url && <TraceLinkView url={evalCase.trace.url} />}
          </div>
        </div>
        <div className={cx(styles["case-counts"], "small")}>
          {STATUSES.map((s) => (
            <span key={s} className={cx("count", `status-${s}`, evalCase.metrics[s] === 0 && styles["is-zero"])}>
              <b>{evalCase.metrics[s]}</b> {s}
            </span>
          ))}
        </div>
      </div>

      {evalCase.regressions.length > 0 && (
        <Alert soft>
          <b>Correct in the baseline, not now:</b>
          {evalCase.regressions.map((f) => (
            <div key={f}>{f}</div>
          ))}
        </Alert>
      )}

      {view !== "page" && <h3 className={shared["sub-title"]}>Field map</h3>}
      {view !== "page" && (
        <FieldMap evalCase={evalCase} sections={sections} changed={changedPaths} lens={lens} onPick={pick} />
      )}

      <CaseViewTabs
        ids={ids}
        views={views}
        view={view}
        onView={(v) => dispatch({ type: "view", view: v })}
        navSlot={navSlot}
        outline={spy.outline}
        here={spy.here}
        onSection={toSection}
      />
      <div className={styles["case-body"]} ref={body} id={ids.body} role="tabpanel" aria-labelledby={ids.tab(view)}>
        {view === "mistakes" &&
          (mistakes.length ? (
            <FieldTable rows={mistakes} lens={lens} />
          ) : (
            <div className={cx(shared["case-empty"], "muted small")}>
              No mistakes: every field matches ground truth.
            </div>
          ))}

        {view === "changed" && <ChangedTable changed={changed} titles={titles} onPage={lens.onPage} />}

        {view === "page" && (
          <CaseOnPage
            run={run}
            evalCase={evalCase}
            order={mistakes.map((f) => f.path)}
            lens={lens}
            choice={pageChoice}
            onChoose={(page, scope) => dispatch({ type: "pageView", page, scope })}
          />
        )}

        {view === "all" && (
          <>
            <div className="table-tools status-filter">
              <span className="label">Show</span>
              {STATUSES.map((st) => (
                <label key={st} className="check">
                  <input
                    type="checkbox"
                    checked={filter.includes(st)}
                    onChange={() => dispatch({ type: "status", status: st })}
                  />
                  {st} <span className="muted">{evalCase.metrics[st]}</span>
                </label>
              ))}
              <label className="check">
                <input type="checkbox" checked={flaggedOnly} onChange={() => dispatch({ type: "flaggedOnly" })} />
                sent for review only{" "}
                <span className="muted">
                  {flagged.size} in {caseName(evalCase.id).toLowerCase()}
                </span>
              </label>
            </div>
            {rows.length ? (
              <FieldTable rows={rows} lens={lens} grouped />
            ) : (
              <div className={cx(shared["case-empty"], "muted small")}>No fields with the selected results.</div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
