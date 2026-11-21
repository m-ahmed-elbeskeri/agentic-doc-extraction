/** One field in the Playground's list: its row (name, value, confidence) and, while selected, its
 *  detail (ground truth, checks, where it was read). */
import type { KeyboardEvent } from "react";

import type { Field, FieldResult, Issue } from "../../api/types";
import { ConfidenceBar, DiffValue } from "../../components/FieldMarks";
import { Tag } from "../../components/Tag";
import { useLabels } from "../../hooks/useLabels";
import { activate } from "../../lib/a11y";
import { CONFIDENCE, cx, fmtValue, plural } from "../../lib/format";
import { agentName, severityLabel } from "../../lib/labels";
import { keyed } from "../../lib/lists";
import styles from "./FieldEntry.module.css";
import type { Context } from "./panelState";
import shared from "./playground.module.css";

const checkKey = (issue: Issue) => `${issue.code}:${issue.message}`;

export function FieldEntry({
  field,
  ctx,
  selected,
  tabStop,
  allChecks,
  onAllChecks,
  onSelect,
  onArrows,
}: {
  field: Field;
  ctx: Context;
  selected: boolean;
  tabStop: boolean; // the list's one Tab stop
  allChecks: boolean; // every check listed, not just the first
  onAllChecks: () => void;
  onSelect: (path: string) => void;
  onArrows: (e: KeyboardEvent) => void; // the list's arrow keys
}) {
  const { labelOf } = useLabels();
  const issues = ctx.checks.get(field.path) ?? [];
  const flag = ctx.flagged.has(field.path) ? issues[0] : undefined;
  const out = ctx.quarantined.has(field.path);
  const truth = ctx.truth.get(field.path);
  const wrong = truth && truth.status !== "correct" ? truth : undefined;
  return (
    // The row is the control; its detail sits beside it, not inside, since the detail holds
    // buttons of its own (interactive content must not nest).
    <div className={cx(styles["field-entry"], selected && "is-selected")}>
      <div
        data-path={field.path}
        role="button"
        tabIndex={tabStop ? 0 : -1}
        aria-expanded={selected}
        className={cx(styles["field-row"], out && styles["is-quarantined"], field.missing && styles["is-missing"])}
        onClick={() => onSelect(field.path)}
        onKeyDown={(e) => {
          onArrows(e);
          activate(() => onSelect(field.path))(e);
        }}
      >
        <div className={shared["field-name"]}>
          {labelOf(field.path)}
          {flag && <span className={cx(shared["sev"], `sev-${flag.severity}`)}> {severityLabel(flag)}</span>}
        </div>
        <div className={cx(styles["field-value"], "mono")}>
          <span className={styles["value-text"]}>
            {field.missing ? (
              "not read"
            ) : wrong ? (
              <DiffValue value={fmtValue(field.value)} expected={fmtValue(wrong.expected)} />
            ) : (
              fmtValue(field.value)
            )}
          </span>
          {out && <Tag tone="bad">not in output</Tag>}
          {wrong && !out && <Tag tone="bad">{wrong.status}</Tag>}
        </div>
        <div className={styles["field-conf"]}>
          {!field.missing && (
            <>
              {field.confidence < CONFIDENCE.high ? (
                <ConfidenceBar value={field.confidence} />
              ) : (
                <span className="conf-spacer" />
              )}
              <span className="conf-num">{field.confidence.toFixed(2)}</span>
            </>
          )}
        </div>
      </div>
      {selected && (
        <FieldDetail
          field={field}
          wrong={wrong}
          flagged={ctx.flagged.has(field.path)}
          issues={issues}
          allChecks={allChecks}
          onAllChecks={onAllChecks}
        />
      )}
    </div>
  );
}

/** A selected field's detail: what ground truth expected (when it differs), its checks, who read
 *  it and where, and its notes. */
function FieldDetail({
  field,
  wrong,
  flagged,
  issues,
  allChecks,
  onAllChecks,
}: {
  field: Field;
  wrong: FieldResult | undefined; // its ground truth, when the value is not correct
  flagged: boolean;
  issues: Issue[];
  allChecks: boolean;
  onAllChecks: () => void;
}) {
  const shown = allChecks ? issues : issues.slice(0, 1);
  return (
    <div className={cx(styles["field-detail"], "small")}>
      {wrong && (
        <div className={styles["field-check"]}>
          <span className={cx(shared["sev"], "sev-error")}>ground truth</span> expected{" "}
          <span className="mono">{fmtValue(wrong.expected)}</span>
          {!flagged && <span className="tone-bad">, and no check flagged it</span>}
        </div>
      )}
      {keyed(shown, checkKey).map(([key, issue]) => (
        <div key={key} className={styles["field-check"]}>
          <span className={cx(shared["sev"], `sev-${issue.severity}`)}>{issue.severity}</span> {issue.message}
        </div>
      ))}
      {issues.length > 1 && !allChecks && (
        <button
          type="button"
          className="link"
          onClick={(e) => {
            e.stopPropagation();
            onAllChecks();
          }}
        >
          and {plural(issues.length - 1, "more check")}
        </button>
      )}
      {field.missing ? (
        <div className="muted">
          The template located this answer box on page {field.page}, but nothing was read from it.
        </div>
      ) : (
        <div className="muted">
          Read by {agentName(field.source)}
          {field.page ? <> on page {field.page}</> : null}
          {field.raw !== null && field.raw !== fmtValue(field.value) && (
            <>
              ; raw reading <span className="mono">{field.raw}</span>
            </>
          )}
        </div>
      )}
      {keyed(field.notes, (note) => note).map(([key, note]) => (
        <div key={key} className={styles["note"]}>
          {note}
        </div>
      ))}
      <div className="mono muted">{field.path}</div>
    </div>
  );
}
