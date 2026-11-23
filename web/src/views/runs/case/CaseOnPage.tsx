import { useEffect, useMemo, useRef } from "react";

import { predatesCaseReports, urls } from "@/api/client";
import { queries } from "@/api/queries";
import type { EvalCase } from "@/api/types";
import { useApi } from "@/api/useApi";
import { Skeleton } from "@/components/feedback";
import { DiffValue } from "@/components/FieldMarks";
import { PageViewer } from "@/components/PageViewer";
import { SafeButton } from "@/components/SafeButton";
import { Segmented } from "@/components/Segmented";
import { useKeysWithin } from "@/hooks/useKeys";
import { useLabels } from "@/hooks/useLabels";
import { flashRow, rowFor } from "@/lib/a11y";
import { quarantinedPaths, withGaps } from "@/lib/fields";
import { cx, fmtValue, plural } from "@/lib/format";

import styles from "./CaseOnPage.module.css";
import type { PageScope } from "./casePage";
import { locatedMistakes, pageRows, stepFrom, unplacedMistakes } from "./casePage";
import { CasePageRow } from "./CasePageRow";
import type { CaseLens } from "./CaseReport";
import type { PageChoice } from "./caseViewState";
import { pageViewOf } from "./caseViewState";

/** A case drawn on its pages: the run's boxes coloured against ground truth, beside the page's results. */
export function CaseOnPage({
  run,
  evalCase,
  order,
  lens,
  choice,
  onChoose,
}: {
  run: string;
  evalCase: EvalCase;
  order: string[]; // the Mistakes tab's order of paths
  lens: CaseLens; // the case report's, so the tables and the page never disagree on what is flagged
  choice: PageChoice | null; // the page and list chosen here, kept in the case report's state
  onChoose: (page: number | null, scope: PageScope) => void;
}) {
  const { fieldTitle } = useLabels();
  const { silent, flagged, focus, inB, onSelect: onFocus } = lens;
  // Cached by run and case, so returning to this view is instant.
  const { data, error, failure } = useApi(queries.caseReport({ run, caseId: evalCase.id }));
  const list = useRef<HTMLDivElement>(null);

  const truth = useMemo(() => new Map(evalCase.fields.map((f) => [f.path, f])), [evalCase.fields]);
  const fields = useMemo(() => (data ? withGaps(data.report, evalCase.fields) : []), [data, evalCase.fields]);
  const quarantined = useMemo(() => quarantinedPaths(data?.report.issues), [data]);
  const where = useMemo(() => new Map(fields.flatMap((f) => (f.page ? [[f.path, f.page] as const] : []))), [fields]);

  const located = useMemo(() => locatedMistakes(fields, order), [fields, order]);
  const shown = pageViewOf(choice, focus, focus ? truth.get(focus)?.status : undefined);
  const { scope } = shown;
  const page = shown.page ?? (focus ? where.get(focus) : undefined) ?? located[0]?.page ?? 1;
  const setPage = (n: number) => onChoose(n, scope);
  const setScope = (next: PageScope) => onChoose(shown.page, next);
  const at = located.findIndex((f) => f.path === focus);
  const step = (d: number) => {
    const next = stepFrom(located, focus, d);
    if (next) onFocus(next);
  };
  // J and K step only while focus is inside this view (WCAG 2.1.4: a single-key shortcut must not
  // fire from anywhere on the page, where a speech or typing user may press it by accident).
  const stepKeys = useKeysWithin((e) => {
    if ((e.key !== "j" && e.key !== "k") || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    step(e.key === "j" ? 1 : -1);
  });
  // Flash the picked field's row in the side list. Scroll only the panel, never the window: with the
  // list stacked under the scan, that would hide the box.
  useEffect(() => {
    const panel = list.current;
    const row = rowFor(panel, focus);
    if (!panel || !row) return;
    if (getComputedStyle(panel).position === "sticky" && panel.scrollHeight > panel.clientHeight) {
      panel.scrollTo({ top: row.offsetTop - panel.clientHeight / 2, behavior: "auto" });
    }
    flashRow(row, false);
  }, [focus, page, scope, data]);

  if (error && !data)
    return (
      <div className={cx(styles["case-page-note"], "muted small")}>
        {predatesCaseReports(failure)
          ? "This run was made before runs kept field positions, so it cannot be drawn on the page. Runs started now keep them."
          : error}
      </div>
    );
  if (!data) return <Skeleton rows={1} />;
  const current = focus ? fields.find((f) => f.path === focus) : undefined;
  const currentTruth = focus ? truth.get(focus) : undefined;

  const rows = pageRows(fields, truth, page, scope);
  const elsewhere = unplacedMistakes(evalCase.fields, where);

  return (
    <div className="case-page" ref={stepKeys}>
      <div className={styles["case-page-steps"]}>
        <SafeButton type="button" onClick={() => step(-1)} off={!located.length}>
          ← Previous mistake
        </SafeButton>
        <span className={cx(styles["step-status"], "small muted")} aria-live="polite">
          {located.length
            ? at >= 0
              ? `Mistake ${at + 1} of ${located.length}`
              : plural(located.length, "mistake")
            : "No mistakes on the pages"}
        </span>
        <SafeButton type="button" onClick={() => step(1)} off={!located.length}>
          Next mistake →
        </SafeButton>
        <span className="small faint">J and K step too, from inside this view</span>
        {current && (
          <span className={cx(styles["case-page-current"], "small")}>
            <b>{fieldTitle(current.path)}</b>{" "}
            {current.missing ? (
              <span className="muted">nothing read</span>
            ) : currentTruth?.status === "wrong" ? (
              <span className="mono">
                <DiffValue value={fmtValue(current.value)} expected={fmtValue(currentTruth.expected)} />
              </span>
            ) : (
              <span className="mono">{fmtValue(current.value)}</span>
            )}
            {currentTruth && currentTruth.status !== "correct" && (
              <span className="muted">
                , expected <span className="mono">{fmtValue(currentTruth.expected)}</span>
              </span>
            )}
          </span>
        )}
      </div>
      <PageViewer
        pages={data.pages}
        page={page}
        onPage={setPage}
        src={(n) => urls.documentPage(data.input, n)}
        fields={fields}
        selected={focus}
        onSelect={onFocus}
        quarantined={quarantined}
        truth={truth}
      />
      <div className={styles["case-page-side"]} ref={list}>
        <div className={styles["case-page-head"]}>
          <h3>Page {page}</h3>
          <Segmented
            label="Fields to list"
            value={scope}
            onChange={setScope}
            options={[
              { id: "issues", content: "Not correct" },
              { id: "all", content: "All" },
            ]}
          />
        </div>
        {rows.length ? (
          <ul className={styles["case-page-list"]}>
            {rows.map(({ field, truth: result }) => (
              <li key={field.path}>
                <CasePageRow
                  field={field}
                  truth={result}
                  inB={inB?.get(field.path)}
                  selected={focus === field.path}
                  silent={silent.has(field.path)}
                  flagged={flagged.has(field.path)}
                  quarantined={quarantined.has(field.path)}
                  onFocus={onFocus}
                />
              </li>
            ))}
          </ul>
        ) : (
          <div className={cx(styles["case-page-note"], "muted small")}>
            {scope === "issues" ? "Every field on this page is correct." : "No fields on this page."}
          </div>
        )}
        {elsewhere > 0 && (
          <div className={cx(styles["case-page-note"], "muted small")}>
            {plural(elsewhere, "mistake")} with no place on the page: nothing was located for{" "}
            {elsewhere === 1 ? "it" : "them"}. See the field table.
          </div>
        )}
      </div>
    </div>
  );
}
