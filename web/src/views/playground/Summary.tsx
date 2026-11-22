/** The result at a glance: verdict, review load, the fields that need a look. */
import type { ExtractResponse, Issue, Report } from "@/api/types";
import { DiffValue } from "@/components/FieldMarks";
import { MetricStrip } from "@/components/MetricStrip";
import { TraceLinkView } from "@/components/RunMarks";
import { Tag } from "@/components/Tag";
import { useLabels } from "@/hooks/useLabels";
import { bySeverity } from "@/lib/fields";
import { cx, fmtValue, pct, plural, secs, tokens, usd } from "@/lib/format";
import { severityLabel, strategyLabel } from "@/lib/labels";

import type { Context } from "./panelState";
import shared from "./playground.module.css";
import styles from "./Summary.module.css";

/** A field sent for review, with its most severe check (none when no check names its path). */
interface Queued {
  path: string;
  issue?: Issue;
}

// Most severe first; a field with no check to show goes last.
const queueOrder = (a: Queued, b: Queued) =>
  a.issue && b.issue ? bySeverity(a.issue, b.issue) : Number(!a.issue) - Number(!b.issue);

/** The blocking and advisory issues behind "Needs a person" (advisory ones never make it yes). */
function issueSplit({ blocking_issues: blocking, advisory_issues: advisory }: Report["summary"]): string {
  if (blocking === undefined || advisory === undefined || blocking + advisory === 0) return "";
  const parts = [blocking && plural(blocking, "blocking issue"), advisory && `${advisory} advisory`].filter(Boolean);
  return ` (${parts.join(", ")})`;
}

export function Summary({
  result,
  ctx,
  onLocate,
  onChecks,
}: {
  result: ExtractResponse;
  ctx: Context;
  onLocate: (path: string) => void;
  onChecks: () => void;
}) {
  const { fieldTitle } = useLabels();
  const m = result.report.metrics;
  // One definition of "needs review" everywhere: the flagged paths the metrics count, every one
  // of them, so the count here is the metrics' count.
  const queue = m.review.flagged_paths
    .map((path): Queued => ({ path, issue: ctx.checks.get(path)?.[0] }))
    .sort(queueOrder);
  // With ground truth: mistakes that no check flagged, which a reviewer would never be shown.
  const mistakes = [...ctx.truth.values()].filter((f) => f.status !== "correct");
  const silent = mistakes.filter((f) => !ctx.flagged.has(f.path));
  const g = result.golden?.metrics;
  const stp = m.review.straight_through_rate;
  return (
    <section className={cx(shared["summary"], "card")}>
      <div className="summary-main">
        <div className={styles["summary-line"]}>
          {m.review.fields_extracted} fields read from {plural(m.pages.total, "page")}
        </div>
        {result.golden && (
          <div className="muted small">
            {result.golden.metrics.expected_fields} fields labelled in ground truth for this file
          </div>
        )}
        <div className={styles["summary-tags"]}>
          <Tag tone={result.report.summary.needs_human_review ? "warn" : "good"}>
            Needs a person: {result.report.summary.needs_human_review ? "yes" : "no"}
            {issueSplit(result.report.summary)}
          </Tag>
          <Tag tone={result.validation.valid ? "good" : "bad"}>
            {result.validation.valid ? "Schema valid" : "Schema errors"}
          </Tag>
          {g && <Tag>F1 {pct(g.f1)} on this file</Tag>}
          <Tag>{result.config.name ?? strategyLabel(result.report.strategy)}</Tag>
          {result.report.trace.url && <TraceLinkView url={result.report.trace.url} />}
        </div>
        <MetricStrip
          items={[
            {
              label: "Time",
              value: secs(m.latency.total_s),
              sub: m.latency.per_page_s !== null ? `${secs(m.latency.per_page_s)} per page` : undefined,
            },
            {
              label: "Model cost",
              value: `${m.cost.estimated && m.cost.usd ? "≈" : ""}${usd(m.cost.usd)}`,
              sub: m.cost.model_requests
                ? `${plural(m.cost.model_requests, "call")}, ${tokens(m.cost.input_tokens + m.cost.output_tokens)} tokens`
                : "no model calls",
            },
            {
              label: "Needs review",
              value: String(queue.length),
              sub: stp === null ? undefined : `${pct(stp, 0)} of fields not flagged`,
              title: "Fields with an error, a warning or low confidence.",
              tone: queue.length ? "warn" : "good",
            },
            {
              label: "Values repaired",
              value: String(m.review.repaired_fields),
              sub: "OCR fixes and cross-field matches",
              title:
                "Values changed by positional OCR repair or cross-field reconciliation. Each repair lowers confidence.",
            },
          ]}
        />
      </div>
      <div className={styles["summary-review"]}>
        {silent.length > 0 && (
          <>
            <div className="label tone-bad">
              Silent errors: {silent.length} of {plural(mistakes.length, "mistake")} not flagged for review
            </div>
            <ul className={styles["attention"]}>
              {silent.map((f) => (
                <li key={f.path}>
                  <button type="button" className={styles["attention-item"]} onClick={() => onLocate(f.path)}>
                    <span className={cx(shared["sev"], "sev-error")}>{f.status}</span>
                    <span className={styles["attention-where"]}>{fieldTitle(f.path)}</span>
                    <span className={styles["attention-what"]}>
                      {f.status === "missing" ? (
                        <>
                          not read; expected <span className="mono">{fmtValue(f.expected)}</span>
                        </>
                      ) : (
                        <>
                          read{" "}
                          <span className="mono">
                            <DiffValue value={fmtValue(f.predicted)} expected={fmtValue(f.expected)} />
                          </span>
                          , expected <span className="mono">{fmtValue(f.expected)}</span>
                        </>
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        <div className={styles["review-line"]}>
          <span className="label">
            {queue.length ? `Needs review: ${plural(queue.length, "field")}` : "Nothing needs review"}
          </span>
          {queue.length > 0 && (
            <button type="button" onClick={onChecks}>
              Review in the Checks tab
            </button>
          )}
        </div>
        {silent.length === 0 && queue.length > 0 && (
          <ul className={styles["attention"]}>
            {queue.slice(0, 5).map(({ path, issue }) => (
              <li key={path}>
                <button type="button" className={styles["attention-item"]} onClick={() => onLocate(path)}>
                  <span className={cx(shared["sev"], `sev-${issue?.severity ?? "warning"}`)}>
                    {issue ? severityLabel(issue) : "review"}
                  </span>
                  <span className={styles["attention-where"]}>{fieldTitle(path)}</span>
                  <span className={styles["attention-what"]}>{issue?.message ?? "sent for review"}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
