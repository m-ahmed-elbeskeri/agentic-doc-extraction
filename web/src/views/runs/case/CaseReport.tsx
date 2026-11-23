/** One case of a run; the view and field shown live in the URL (useCaseViewState), so links land on them. */
import { useEffect, useId, useMemo, useRef } from "react";

import type { EvalCase, FieldResult } from "@/api/types";
import { Alert } from "@/components/Alert";
import { NeedsPerson, TraceLinkView } from "@/components/RunMarks";
import { useHashParams } from "@/hooks/useAddress";
import { useLabels } from "@/hooks/useLabels";
import { flashRow, rowFor } from "@/lib/a11y";
import { bySection, flaggedPaths, STATUSES } from "@/lib/fields";
import { cx } from "@/lib/format";
import { gateWords } from "@/lib/gateWords";
import { caseName } from "@/lib/labels";

import { GateChecks } from "../gates/GateChecks";
import { thresholdsOf } from "../gates/gates";
import pageStyles from "./case.module.css";
import { changedAgainst, mistakesFirst } from "./caseFields";
import { CaseOnPage } from "./CaseOnPage";
import { CaseRepeats } from "./CaseRepeats";
import styles from "./CaseReport.module.css";
import { viewsFor } from "./caseViewState";
import type { ViewTab } from "./CaseViewTabs";
import { CaseViewTabs } from "./CaseViewTabs";
import { ChangedTable } from "./ChangedTable";
import { FieldMap } from "./FieldMap";
import { FieldTable } from "./FieldTable";
import { caseViewIds } from "./helpers";
import { repeatHref, viewedRepeat } from "./repeats";
import { useCaseViewState } from "./useCaseViewState";
import { useSectionSpy } from "./useSectionSpy";

/** Shared by a case report's tables, field map and page view; built once by CaseReport. */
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
  const inB = useMemo(() => (previous ? new Map(previous.fields.map((f) => [f.path, f])) : undefined), [previous]);
  const silent = useMemo(() => new Set(evalCase.review_quality?.silent_error_paths ?? []), [evalCase]);
  // Scored fields a check flagged, right or wrong; shared with the page view so the two never disagree.
  const flagged = useMemo(() => flaggedPaths(evalCase.ops?.review, evalCase.fields), [evalCase]);
  const mistakes = useMemo(() => mistakesFirst(evalCase.fields, silent), [evalCase.fields, silent]);
  const changed = useMemo(() => changedAgainst(evalCase.fields, inB), [evalCase.fields, inB]);
  const changedPaths = useMemo(() => new Set(changed.map((x) => x.f.path)), [changed]);
  // Checked against the views offered as it renders, so Changed opens as soon as B arrives.
  const { view, filter, flaggedOnly, focus, pulse, pageChoice, dispatch } = useCaseViewState(
    evalCase,
    viewsFor(Boolean(previous)),
    mistakes.length ? "mistakes" : "all",
  );
  // Another run of a document evaluated several times (`?repeat=k`): only what it read, on the page.
  const params = useHashParams();
  const viewing = viewedRepeat(params, evalCase);
  const body = useRef<HTMLDivElement>(null);
  const ids = caseViewIds(useId()); // the view tabs and the case body they switch
  const viewingTitle = useId();
  // Keyed by the tables' section headings, so the grid, the outline and its scroll targets agree.
  const sections = useMemo(() => bySection(evalCase.fields, groupOf), [evalCase.fields, groupOf]);
  const spy = useSectionSpy(body, sections, silent, {
    shown: view === "all" && viewing === null,
    listening: view === "all" && viewing === null,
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
  // A picked field: scroll to its row and flash it (the page view does its own).
  useEffect(() => {
    if (view !== "page") flashRow(rowFor(body.current, focus, "tr[data-path]"));
  }, [focus, pulse, view]);

  const views: ViewTab[] = [
    { id: "mistakes", label: "Mistakes", count: mistakes.length },
    ...(previous ? [{ id: "changed" as const, label: "Changed", count: changed.length }] : []),
    { id: "page", label: "On the page" },
    { id: "all", label: "All fields", count: evalCase.fields.length },
  ];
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
              {/* The title is a mouse extra: the limits in full are read out with the checks. */}
              {gateTitle && <span className="sr-only"> (the gate in full: {gateTitle})</span>}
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

      {/* Only for a document run more than once: its figures over the runs. */}
      <CaseRepeats run={run} evalCase={evalCase} viewing={viewing} />

      {viewing !== null && (
        <section className={styles["case-viewing"]} aria-labelledby={viewingTitle}>
          <h3 id={viewingTitle} className={styles["case-viewing-title"]}>
            Viewing run {viewing} of {evalCase.repeats}
          </h3>
          <p className="small">
            The pages show what run {viewing} read: its values and where it found them. Right and wrong are scored for
            the shown run only (run {evalCase.shown_repeat}, the worst), so its field map and tables are hidden while
            another run is in view.
          </p>
          <p className="small">
            <a href={repeatHref(run, params, null)}>Back to run {evalCase.shown_repeat}, the shown run</a>
          </p>
          <CaseOnPage
            run={run}
            evalCase={evalCase}
            repeat={viewing}
            order={[]}
            lens={lens}
            choice={pageChoice}
            onChoose={(page, scope) => dispatch({ type: "pageView", page, scope })}
          />
        </section>
      )}

      {/* The shown run: field map, view tabs and the view picked. */}
      {viewing === null && (
        <>
          {view !== "page" && <h3 className={pageStyles["sub-title"]}>Field map</h3>}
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
                <div className={cx(pageStyles["case-empty"], "muted small")}>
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
                  <div className={cx(pageStyles["case-empty"], "muted small")}>
                    No fields with the selected results.
                  </div>
                )}
              </>
            )}
          </div>
        </>
      )}
    </section>
  );
}
