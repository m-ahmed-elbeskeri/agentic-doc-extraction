import type { ReactNode } from "react";

import type { ExtractResponse, Issue, Report } from "@/api/types";
import { DiffValue } from "@/components/domain/FieldMarks";
import { MetricStrip } from "@/components/domain/MetricStrip";
import { TraceLinkView } from "@/components/domain/RunMarks";
import { Tag } from "@/components/ui/Tag";
import { bySeverity } from "@/domain/fields";
import { severityLabel, strategyLabel } from "@/domain/labels";
import { useLabels } from "@/hooks/useLabels";
import { cx, fmtValue, pct, plural, secs, tokens, usd } from "@/lib/format";

import type { Context } from "./panelState";
import pageStyles from "./playground.module.css";
import styles from "./Summary.module.css";

interface Queued {
  path: string;
  issue?: Issue;
}

// Orders fields most severe first; a field with no check to show goes last.
const queueOrder = (a: Queued, b: Queued) =>
  a.issue && b.issue ? bySeverity(a.issue, b.issue) : Number(!a.issue) - Number(!b.issue);

/** The blocking and advisory issues behind "Needs a person" (advisory ones never make it yes). */
function issueSplit({ blocking_issues: blocking, advisory_issues: advisory }: Report["summary"]): string {
  if (blocking === undefined || advisory === undefined || blocking + advisory === 0) return "";
  const parts = [blocking && plural(blocking, "blocking issue"), advisory && `${advisory} advisory`].filter(Boolean);
  return ` (${parts.join(", ")})`;
}

/** One field in an attention list: its tag, its name and what is wrong; clicking locates it. */
function AttentionItem({
  sev,
  tag,
  title,
  onLocate,
  children,
}: {
  sev: string; // the tag's severity class, "sev-<sev>"
  tag: ReactNode;
  title: string;
  onLocate: () => void;
  children: ReactNode; // what is wrong with it
}) {
  return (
    <li>
      <button type="button" className={styles["attention-item"]} onClick={onLocate}>
        <span className={cx(pageStyles["sev"], `sev-${sev}`)}>{tag}</span>
        <span className={styles["attention-where"]}>{title}</span>
        <span className={styles["attention-what"]}>{children}</span>
      </button>
    </li>
  );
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
  // Every flagged path the metrics count, so this count matches theirs.
  const queue = m.review.flagged_paths
    .map((path): Queued => ({ path, issue: ctx.checks.get(path)?.[0] }))
    .sort(queueOrder);
  // With ground truth: mistakes that no check flagged, which a reviewer would never be shown.
  const mistakes = [...ctx.truth.values()].filter((f) => f.status !== "correct");
  const silent = mistakes.filter((f) => !ctx.flagged.has(f.path));
  const g = result.golden?.metrics;
  const notFlagged = m.review.not_flagged_rate;
  return (
    <section className={cx(pageStyles["summary"], "card")}>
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
              sub: notFlagged === null ? undefined : `${pct(notFlagged, 0)} of fields not flagged`,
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
                <AttentionItem
                  key={f.path}
                  sev="error"
                  tag={f.status}
                  title={fieldTitle(f.path)}
                  onLocate={() => onLocate(f.path)}
                >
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
                </AttentionItem>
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
              <AttentionItem
                key={path}
                sev={issue?.severity ?? "warning"}
                tag={issue ? severityLabel(issue) : "review"}
                title={fieldTitle(path)}
                onLocate={() => onLocate(path)}
              >
                {issue?.message ?? "sent for review"}
              </AttentionItem>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
