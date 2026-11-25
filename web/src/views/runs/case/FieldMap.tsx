/** A case's fields as coloured cells, a row per section; one Tab stop, arrow keys move, up/down change section. */
import { useId, useState } from "react";

import type { EvalCase, FieldResult } from "@/api/types";
import { StatusPill } from "@/components/domain/FieldMarks";
import { STATUSES } from "@/domain/fields";
import { useLabels } from "@/hooks/useLabels";
import { rovingKeys } from "@/lib/a11y";
import { cx, fmtValue } from "@/lib/format";

import pageStyles from "./case.module.css";
import type { CaseLens } from "./CaseReport";
import styles from "./FieldMap.module.css";

export function FieldMap({
  evalCase,
  sections,
  changed,
  lens,
  onPick,
}: {
  evalCase: EvalCase;
  sections: [string, FieldResult[]][]; // the case's fields, by form section (as the tables head them)
  changed: ReadonlySet<string>; // fields whose result differs from B's
  lens: CaseLens;
  onPick: (field: FieldResult) => void;
}) {
  const { fieldTitle } = useLabels();
  const { silent, focus, inB } = lens;
  // Announced for keyboard focus only: a pointer sweep would read out every cell. Derived, not reset
  // in an effect, so a field picked elsewhere replaces it without a stale frame.
  const [pointed, setPointed] = useState<{ field: FieldResult; by: "pointer" | "keyboard"; focus: string | null }>();
  const hover = pointed?.focus === focus ? pointed : undefined;
  const setHover = (field: FieldResult, by: "pointer" | "keyboard") => setPointed({ field, by, focus });
  const [cursor, setCursor] = useState<string | null>(null);
  const tabStop = cursor ?? evalCase.fields[0]?.path;
  const shown = hover?.field ?? evalCase.fields.find((f) => f.path === focus) ?? null;

  const move = rovingKeys("button[data-cell]", {
    group: `.${styles["matrix"]}`,
    rows: `.${styles["matrix-row"]}`,
    onMove: (cell) => cell.focus(),
  });
  const describe = (f: FieldResult) =>
    `${fieldTitle(f.path)}, ${f.status}${f.critical ? ", critical" : ""}${silent.has(f.path) ? ", not flagged" : ""}${changed.has(f.path) ? ", changed since B" : ""}`;

  const rowIds = useId();
  return (
    <div
      className={styles["matrix"]}
      role="group"
      aria-label="Field grid. Arrow keys move between fields; Enter shows one."
    >
      <div className={styles["matrix-rows"]}>
        {sections.map(([name, fields], i) => (
          <div key={name} className={styles["matrix-row"]} role="group" aria-labelledby={`${rowIds}-${i}`}>
            <div className={styles["matrix-label"]} id={`${rowIds}-${i}`}>
              {name}
            </div>
            <div className={styles["matrix-cells"]}>
              {fields.map((f) => (
                <button
                  key={f.path}
                  type="button"
                  data-cell={f.path}
                  tabIndex={f.path === tabStop ? 0 : -1}
                  className={cx(
                    "cell",
                    `status-${f.status}`,
                    f.critical && styles["is-critical"],
                    silent.has(f.path) && pageStyles["is-silent"],
                    changed.has(f.path) && "is-changed",
                    focus === f.path && "is-focus",
                  )}
                  aria-label={describe(f)}
                  title={`${fieldTitle(f.path)} (${f.status})`}
                  onMouseEnter={() => setHover(f, "pointer")}
                  onMouseLeave={() => setPointed(undefined)}
                  onFocus={() => {
                    setHover(f, "keyboard");
                    setCursor(f.path);
                  }}
                  onBlur={() => setPointed(undefined)}
                  onKeyDown={move}
                  onClick={() => {
                    setCursor(f.path);
                    onPick(f);
                  }}
                />
              ))}
            </div>
          </div>
        ))}
      </div>
      <div
        className={cx(styles["matrix-detail"], "small")}
        data-testid="field-readout"
        aria-live={hover?.by === "pointer" ? "off" : "polite"}
      >
        {shown ? (
          <ReadoutLine field={shown} silent={silent} inB={inB?.get(shown.path)} />
        ) : (
          <span className="muted">
            Point at a field to see what was expected and what was read; click it to find it below.
          </span>
        )}
      </div>
      <div className={cx(styles["matrix-foot"], "small")}>
        <span className={styles["legend"]}>
          {STATUSES.filter((s) => evalCase.metrics[s] > 0).map((s) => (
            <span key={s}>
              <i className={cx("cell", `status-${s}`)} />
              {s}
            </span>
          ))}
          {silent.size > 0 && (
            <span>
              <i className={cx(pageStyles["is-silent"], "cell status-wrong")} />
              silent error (not flagged)
            </span>
          )}
          <span>
            <i className={cx(styles["is-critical"], "cell status-correct")} />
            critical
          </span>
          {changed.size > 0 && (
            <span>
              <i className="cell status-correct is-changed" />
              changed since B
            </span>
          )}
        </span>
      </div>
    </div>
  );
}

/** "wrong Donor: Surname. Expected Doe, got Dee, not flagged for review. B got Doe (correct)" */
function ReadoutLine({ field, silent, inB }: { field: FieldResult; silent: ReadonlySet<string>; inB?: FieldResult }) {
  const { fieldTitle } = useLabels();
  return (
    <>
      <StatusPill status={field.status} always /> {fieldTitle(field.path)}. Expected{" "}
      <b className="mono">{fmtValue(field.expected)}</b>, got <b className="mono">{fmtValue(field.predicted)}</b>
      {silent.has(field.path) && <span className="tone-bad">, not flagged for review</span>}
      {inB && (
        <span className="muted">
          . B got <span className="mono">{fmtValue(inB.predicted)}</span> ({inB.status})
        </span>
      )}
    </>
  );
}
