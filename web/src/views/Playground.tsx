import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { api } from "../api";
import { JsonView } from "../components/JsonView";
import { PageViewer } from "../components/PageViewer";
import { PipelineDiagram, type AgentId } from "../components/PipelineDiagram";
import { PipelinePicker, strategyLabel } from "../components/PipelinePicker";
import { ConfidenceBar, DiffValue, Dropzone, Empty, MetricStrip, Spinner, Tag, TraceLinkView } from "../components/ui";
import { agentName, cx, fmtValue, groupOf, labelOf, pct, plural, secs, tokens, usd } from "../format";
import type { ExtractResponse, Field, FieldResult, FieldStatus, Issue, JobStatus, Meta, Report, Severity, TunableValues } from "../types";

type Tab = "fields" | "issues" | "json" | "golden";
const TABS: Tab[] = ["fields", "issues", "json", "golden"];
const TAB_LABEL: Record<Tab, string> = { fields: "Fields", issues: "Checks", json: "JSON", golden: "Ground truth" };
const RANK: Record<Severity, number> = { error: 0, warning: 1, info: 2 };

/** Read fields plus the unread answer areas worth showing (ground truth expects them, or a check
 *  flagged them), in reading order: page, then top to bottom, then left to right. */
export function withGaps(report: Report, truth?: FieldResult[]): Field[] {
  const truthMissing = new Set((truth ?? []).filter((f) => f.status === "missing").map((f) => f.path));
  const flaggedPaths = new Set(report.issues.map((i) => i.path));
  const gaps = (report.unread ?? [])
    .filter((u) => truthMissing.has(u.path) || flaggedPaths.has(u.path))
    .map((u): Field => ({
      path: u.path, value: null, raw: null, confidence: 0, source: "", page: u.page, bbox: u.bbox, kind: "", notes: [], missing: true,
    }));
  const pos = (f: Field) => [f.page ?? 99, f.bbox?.[1] ?? 2, f.bbox?.[0] ?? 2];
  return [...report.fields, ...gaps].sort((a, b) => {
    const [pa, ya, xa] = pos(a);
    const [pb, yb, xb] = pos(b);
    return pa - pb || ya - yb || xa - xb;
  });
}

/** Enter or Space activates; used for every clickable non-button element. */
export const activate = (fn: () => void) => (e: KeyboardEvent) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    fn();
  }
};

interface Context {
  checks: Map<string, Issue[]>; // issues per output path, most severe first
  quarantined: Set<string>; // values kept out of the output
  truth: Map<string, FieldResult>; // ground-truth result per path, when the file is in the dataset
  flagged: Set<string>;
}

export function Playground({
  meta,
  result,
  setResult,
}: {
  meta: Meta;
  result: ExtractResponse | null;
  setResult: (r: ExtractResponse | null) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [sample, setSample] = useState(meta.samples.includes("DataExtraction.pdf") ? "DataExtraction.pdf" : (meta.samples[0] ?? ""));
  const [profile, setProfile] = useState("offline.yaml");
  const [overrides, setOverrides] = useState<TunableValues>({});
  const [running, setRunning] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [job, setJob] = useState<JobStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string | null>(null);
  const [flash, setFlash] = useState(0);
  const [scope, setScope] = useState<"page" | "all">("page");
  const [openedAt, setOpenedAt] = useState<string | null>(null); // why the viewer opened on this page
  const [agent, setAgent] = useState<AgentId | null>(null);
  const [tab, setTab] = useState<Tab>("fields");
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const chosen = meta.profiles.find((p) => p.file === profile);
  const strategy = chosen?.strategy ?? "rules";
  const blocked = chosen?.ready === false;

  useEffect(() => {
    if (!running) return;
    const start = Date.now();
    const t = setInterval(() => setElapsed(Math.round((Date.now() - start) / 1000)), 500);
    return () => clearInterval(t);
  }, [running]);

  // Unread answer areas worth showing: ones ground truth expects, or ones a check flagged.
  const fieldsWithGaps: Field[] = useMemo(() => (result ? withGaps(result.report, result.golden?.fields) : []), [result]);

  const ctx: Context = useMemo(() => {
    const checks = new Map<string, Issue[]>();
    for (const i of result?.report.issues ?? []) {
      if (i.path) checks.set(i.path, [...(checks.get(i.path) ?? []), i].sort((a, b) => RANK[a.severity] - RANK[b.severity]));
    }
    return {
      checks,
      quarantined: new Set((result?.report.issues ?? []).filter((i) => i.code === "QUARANTINED" && i.path).map((i) => i.path!)),
      truth: new Map((result?.golden?.fields ?? []).map((f) => [f.path, f])),
      flagged: new Set(result?.report.metrics.review.flagged_paths ?? []),
    };
  }, [result]);

  const run = async () => {
    setRunning(true);
    setElapsed(0);
    setJob(null);
    setError(null);
    setSelected(null);
    setAgent(null);
    try {
      const res = await api.extractJob({ file: file ?? undefined, sample: file ? undefined : sample, profile, overrides }, setJob);
      setResult(res);
      // Open on the page of the first field that needs review, else the first page with values.
      const first = res.report.metrics.review.flagged_paths
        .map((p) => res.report.fields.find((f) => f.path === p)?.page)
        .find((p): p is number => !!p);
      setPage(first ?? res.report.fields.find((f) => f.page)?.page ?? 1);
      setOpenedAt(first ? "first page with a field to review" : null);
      setTab("fields");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRunning(false);
    }
  };

  /** Select a field everywhere: page, box, list row (scrolled to and briefly highlighted). */
  const locate = (path: string | null, opts: { keepTab?: boolean; reveal?: boolean } = {}) => {
    setSelected(path);
    setOpenedAt(null);
    if (!path) return;
    const f = fieldsWithGaps.find((x) => x.path === path);
    if (f?.page) setPage(f.page);
    else setScope("all");
    if (!opts.keepTab) setTab("fields");
    setFlash((n) => n + 1);
    // From the summary: bring the page image and the field list into view.
    if (opts.reveal) document.querySelector(".split")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  // ARIA tabs: arrow keys move between tabs.
  const tabKeys = (e: KeyboardEvent) => {
    const i = TABS.indexOf(tab);
    const next = e.key === "ArrowRight" ? TABS[(i + 1) % TABS.length] : e.key === "ArrowLeft" ? TABS[(i + TABS.length - 1) % TABS.length] : null;
    if (!next) return;
    e.preventDefault();
    setTab(next);
    tabRefs.current[next]?.focus({ preventScroll: true });
  };

  return (
    <div className="view">
      <header className="page-head">
        <h1 className="page-title">Playground</h1>
        <p className="page-intro">Extract one PDF with a pipeline and check what it read.</p>
      </header>

      <section className="card setup setup-2">
        <div className="setup-col">
          <div className="label">Document</div>
          <Dropzone file={file} onFile={setFile} />
          <label className="inline-field">
            <span className="muted small">or use a sample</span>
            <select value={sample} onChange={(e) => { setSample(e.target.value); setFile(null); }}>
              {meta.samples.map((s) => <option key={s}>{s}</option>)}
            </select>
          </label>
        </div>

        <div className="setup-col">
          <div className="label">Pipeline</div>
          <PipelinePicker meta={meta} profile={profile} onProfile={setProfile} overrides={overrides} onOverrides={setOverrides} />
        </div>

        <div className="setup-foot">
          <div className="small">
            {running ? (
              <span className="muted">A scanned PDF takes a minute or two the first time. Reruns are cached.</span>
            ) : blocked ? (
              <span className="hint-text">This pipeline calls a model and no API key is set for it. <a href="#/settings">Add one in Settings</a>.</span>
            ) : (
              <span className="muted">{file?.name ?? sample} · {chosen?.name ?? profile}</span>
            )}
          </div>
          <button className="primary" onClick={run} disabled={running || blocked} aria-busy={running}>
            {running ? (
              <>
                <Spinner />{" "}
                {job?.status === "queued"
                  ? `Queued${job.position ? `, ${job.position} ahead` : ""}, ${elapsed}s`
                  : `Extracting, ${elapsed}s`}
              </>
            ) : "Extract"}
          </button>
        </div>
      </section>
      {error && <div className="alert">{error}</div>}

      {result && !running && (
        <Summary result={result} ctx={ctx} onLocate={(p) => locate(p, { reveal: true })} onChecks={() => { setTab("issues"); document.querySelector(".split")?.scrollIntoView({ behavior: "smooth", block: "start" }); }} />
      )}

      {!result && !running && <Empty title="No extraction yet">Choose a document and a pipeline, then press Extract.</Empty>}

      {result && (
        <section className="split" onKeyDown={(e) => {
          const target = e.target as HTMLElement;
          if (target.closest("select, input, textarea, [role=tablist]")) return;
          if (e.key === "ArrowRight" && page < result.pages.length) setPage(page + 1);
          else if (e.key === "ArrowLeft" && page > 1) setPage(page - 1);
          else return;
          e.preventDefault();
        }}>
          <div className="card viewer-card">
            <PageViewer pages={result.pages} page={page} onPage={(n) => { setOpenedAt(null); setPage(n); }} note={openedAt} src={(n) => api.runPage(result.run_id, n)}
              fields={fieldsWithGaps} selected={selected} onSelect={locate} quarantined={ctx.quarantined} truth={ctx.truth} />
          </div>
          <div className="card panel">
            <div className="tabs" role="tablist" onKeyDown={tabKeys}>
              {TABS.map((t) => (
                <button key={t} ref={(el) => { tabRefs.current[t] = el; }} role="tab" aria-selected={tab === t} tabIndex={tab === t ? 0 : -1}
                  className={cx("tab", tab === t && "is-active")} onClick={() => setTab(t)}>
                  {TAB_LABEL[t]}
                  <span className="tab-count">
                    {t === "fields" ? result.report.fields.length : t === "issues" ? result.report.issues.length : ""}
                  </span>
                </button>
              ))}
            </div>
            <div className="panel-body" role="tabpanel">
              {tab === "fields" && (
                <FieldList fields={fieldsWithGaps} page={page} scope={scope} onScope={setScope} ctx={ctx}
                  selected={selected} flash={flash} onSelect={locate} />
              )}
              {tab === "issues" && <IssueList issues={result.report.issues} selected={selected} onSelect={(p) => locate(p, { keepTab: true })} onOpen={(p) => locate(p)} />}
              {tab === "json" && <JsonPanel result={result} />}
              {tab === "golden" && <GoldenDiff result={result} onSelect={locate} />}
            </div>
          </div>
        </section>
      )}

      <section className="card">
        <div className="card-head">
          <h2>Agent pipeline</h2>
          {result && (
            <span className="muted small">
              {plural(Object.keys(result.report.timings_s).length, "agent")}, {plural(result.report.agent_trace.length, "message")},{" "}
              {secs(result.report.metrics.latency.total_s)}
            </span>
          )}
        </div>
        <PipelineDiagram
          strategy={result && !running ? result.report.strategy : strategy}
          trace={running ? undefined : result?.report.agent_trace}
          timings={running ? undefined : result?.report.timings_s}
          running={running}
          runKey={result?.run_id}
          selected={agent}
          onSelect={setAgent}
        />
      </section>
    </div>
  );
}

function Summary({ result, ctx, onLocate, onChecks }: { result: ExtractResponse; ctx: Context; onLocate: (path: string) => void; onChecks: () => void }) {
  const m = result.report.metrics;
  // One definition of "needs review" everywhere: the flagged paths the metrics count.
  const queue = m.review.flagged_paths
    .map((path) => ({ path, issue: ctx.checks.get(path)?.[0] }))
    .filter((q): q is { path: string; issue: Issue } => !!q.issue)
    .sort((a, b) => RANK[a.issue.severity] - RANK[b.issue.severity]);
  // With ground truth: mistakes that no check flagged, which a reviewer would never be shown.
  const mistakes = [...ctx.truth.values()].filter((f) => f.status !== "correct");
  const silent = mistakes.filter((f) => !ctx.flagged.has(f.path));
  const g = result.golden?.metrics;
  const stp = m.review.straight_through_rate;
  return (
    <section className="summary card">
      <div className="summary-main">
        <div className="summary-line">
          {m.review.fields_extracted} fields read from {plural(m.pages.total, "page")}
        </div>
        {result.golden && (
          <div className="muted small">{result.golden.metrics.expected_fields} fields labelled in ground truth for this file</div>
        )}
        <div className="summary-tags">
          <Tag tone={result.validation.valid ? "good" : "bad"}>{result.validation.valid ? "Schema valid" : "Schema errors"}</Tag>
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
              sub: stp === null ? undefined : `${pct(stp, 0)} clean`,
              title: "Fields with an error, a warning or low confidence.",
              tone: queue.length ? "warn" : "good",
            },
            {
              label: "Values repaired",
              value: String(m.review.repaired_fields),
              sub: "OCR fixes and cross-field matches",
              title: "Values changed by positional OCR repair or cross-field reconciliation. Each repair lowers confidence.",
            },
          ]}
        />
      </div>
      <div className="summary-review">
        {silent.length > 0 && (
          <>
            <div className="label tone-bad">Silent errors: {silent.length} of {plural(mistakes.length, "mistake")} not flagged for review</div>
            <ul className="attention">
              {silent.map((f) => (
                <li key={f.path}>
                  <button className="attention-item" onClick={() => onLocate(f.path)}>
                    <span className="sev sev-error">{f.status}</span>
                    <span className="attention-where">{groupOf(f.path)}: {labelOf(f.path)}</span>
                    <span className="attention-what">
                      {f.status === "missing" ? <>not read; expected <span className="mono">{fmtValue(f.expected)}</span></> : (
                        <>read <span className="mono"><DiffValue value={fmtValue(f.predicted)} expected={fmtValue(f.expected)} /></span>, expected <span className="mono">{fmtValue(f.expected)}</span></>
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        <div className="review-line">
          <span className="label">{queue.length ? `Needs review: ${plural(queue.length, "field")}` : "Nothing needs review"}</span>
          {queue.length > 0 && <button onClick={onChecks}>Review in the Checks tab</button>}
        </div>
        {silent.length === 0 && queue.length > 0 && (
          <ul className="attention">
            {queue.slice(0, 5).map(({ path, issue }) => (
              <li key={path}>
                <button className="attention-item" onClick={() => onLocate(path)}>
                  <span className={cx("sev", `sev-${issue.severity}`)}>{issue.code === "LOW_CONFIDENCE" ? "low confidence" : issue.severity}</span>
                  <span className="attention-where">{groupOf(path)}: {labelOf(path)}</span>
                  <span className="attention-what">{issue.message}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function FieldList({
  fields, page, scope, onScope, ctx, selected, flash, onSelect,
}: {
  fields: Field[];
  page: number;
  scope: "page" | "all";
  onScope: (s: "page" | "all") => void;
  ctx: Context;
  selected: string | null;
  flash: number;
  onSelect: (p: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [allChecks, setAllChecks] = useState<string | null>(null);
  const visible = scope === "page" ? fields.filter((f) => f.page === page) : fields;
  const groups = useMemo(() => {
    const out = new Map<string, Field[]>();
    for (const f of visible) out.set(groupOf(f.path), [...(out.get(groupOf(f.path)) ?? []), f]);
    return [...out.entries()];
  }, [visible]);

  useEffect(() => {
    if (!selected || !box.current) return;
    const row = [...box.current.querySelectorAll<HTMLElement>("[data-path]")].find((el) => el.dataset.path === selected);
    if (!row) return;
    row.scrollIntoView({ block: "center", behavior: "smooth" });
    row.classList.remove("flash");
    void row.offsetWidth; // restart the animation
    row.classList.add("flash");
  }, [flash, selected]);

  // One Tab stop for the list; Up and Down select the next field (and sync the page image).
  const move = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const rows = [...(box.current?.querySelectorAll<HTMLElement>("[data-path]") ?? [])];
    const i = rows.indexOf(document.activeElement as HTMLElement);
    const next = rows[Math.max(0, Math.min(rows.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))];
    if (next) {
      e.preventDefault();
      next.focus({ preventScroll: true });
      if (next.dataset.path) onSelect(next.dataset.path);
    }
  };
  const tabStop = selected && visible.some((f) => f.path === selected) ? selected : visible[0]?.path;

  return (
    <div className="field-groups" ref={box} onKeyDown={move} title="Up and down arrows move between fields">
      <div className="list-tools">
        <span className="kbd-hint">↑ ↓ next field · ← → page</span>
        <div className="segmented" role="radiogroup" aria-label="Which fields">
          <button role="radio" aria-checked={scope === "page"} className={cx("segment", scope === "page" && "is-active")} onClick={() => onScope("page")}>
            Page {page}<span className="seg-count">{fields.filter((f) => f.page === page && !f.missing).length}</span>
          </button>
          <button role="radio" aria-checked={scope === "all"} className={cx("segment", scope === "all" && "is-active")} onClick={() => onScope("all")}>
            All pages<span className="seg-count">{fields.filter((f) => !f.missing).length}</span>
          </button>
        </div>
      </div>
      {!visible.length && <div className="muted small">No values were read on this page.</div>}
      {groups.map(([group, items]) => (
        <div key={group} className="field-group">
          <div className="field-group-head">{group}</div>
          {items.map((f) => {
            const issues = ctx.checks.get(f.path) ?? [];
            const flag = ctx.flagged.has(f.path) ? issues[0] : undefined;
            const out = ctx.quarantined.has(f.path);
            const truth = ctx.truth.get(f.path);
            const wrong = truth && truth.status !== "correct";
            const shown = allChecks === f.path ? issues : issues.slice(0, 1);
            return (
              <div key={f.path} data-path={f.path} role="button" tabIndex={f.path === tabStop ? 0 : -1} aria-expanded={selected === f.path}
                className={cx("field-row", selected === f.path && "is-selected", out && "is-quarantined", f.missing && "is-missing")}
                onClick={() => onSelect(f.path)} onKeyDown={activate(() => onSelect(f.path))}>
                <div className="field-name">
                  {labelOf(f.path)}
                  {flag && <span className={cx("sev", `sev-${flag.severity}`)}> {flag.code === "LOW_CONFIDENCE" ? "low confidence" : flag.severity}</span>}
                </div>
                <div className="field-value mono">
                  <span className="value-text">
                    {f.missing ? "not read" : wrong ? <DiffValue value={fmtValue(f.value)} expected={fmtValue(truth.expected)} /> : fmtValue(f.value)}
                  </span>
                  {out && <Tag tone="bad">not in output</Tag>}
                  {wrong && !out && <Tag tone="bad">{truth.status}</Tag>}
                </div>
                <div className="field-conf">
                  {!f.missing && (
                    <>
                      {f.confidence < 0.9 ? <ConfidenceBar value={f.confidence} /> : <span className="conf-spacer" />}
                      <span className="conf-num">{f.confidence.toFixed(2)}</span>
                    </>
                  )}
                </div>
                {selected === f.path && (
                  <div className="field-detail small">
                    {wrong && (
                      <div className="field-check">
                        <span className="sev sev-error">ground truth</span> expected <span className="mono">{fmtValue(truth.expected)}</span>
                        {!ctx.flagged.has(f.path) && <span className="tone-bad">, and no check flagged it</span>}
                      </div>
                    )}
                    {shown.map((i, k) => (
                      <div key={k} className="field-check"><span className={cx("sev", `sev-${i.severity}`)}>{i.severity}</span> {i.message}</div>
                    ))}
                    {issues.length > 1 && allChecks !== f.path && (
                      <button className="link" onClick={(e) => { e.stopPropagation(); setAllChecks(f.path); }}>
                        and {plural(issues.length - 1, "more check")}
                      </button>
                    )}
                    {f.missing ? (
                      <div className="muted">The template located this answer box on page {f.page}, but nothing was read from it.</div>
                    ) : (
                    <div className="muted">
                      Read by {agentName(f.source)}
                      {f.page ? <> on page {f.page}</> : null}
                      {f.raw !== null && f.raw !== fmtValue(f.value) && <>; raw reading <span className="mono">{f.raw}</span></>}
                    </div>
                    )}
                    {f.notes.map((n, i) => <div key={i} className="note">{n}</div>)}
                    <div className="mono muted">{f.path}</div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

function IssueList({ issues, selected, onSelect, onOpen }: {
  issues: Issue[]; selected: string | null; onSelect: (p: string) => void; onOpen: (p: string) => void;
}) {
  if (!issues.length) return <Empty title="All checks passed" />;
  // One row per field (a bad date raises format, schema and quarantine checks), most severe first.
  const byField = new Map<string, Issue[]>();
  for (const i of issues) byField.set(i.path ?? "", [...(byField.get(i.path ?? "") ?? []), i]);
  const rows = [...byField.entries()]
    .map(([path, list]) => ({ path, list: list.sort((a, b) => RANK[a.severity] - RANK[b.severity]) }))
    .sort((a, b) => RANK[a.list[0].severity] - RANK[b.list[0].severity]);
  return (
    <div className="issues">
      <div className="muted small issues-count">{plural(rows.length, "field")}, {plural(issues.length, "check")}</div>
      {rows.map(({ path, list }) => {
        const top = list[0];
        const open = !!path && path === selected;
        return (
          <div key={path || "document"} className={cx("issue", `issue-${top.severity}`, open && "is-selected")}
            role={path ? "button" : undefined} tabIndex={path ? 0 : undefined}
            onClick={() => path && onSelect(path)} onKeyDown={activate(() => path && onSelect(path))}>
            <span className={cx("sev", `sev-${top.severity}`)}>{top.severity}</span>
            <div>
              <div className="issue-head">
                <span>{path ? `${groupOf(path)}: ${labelOf(path)}` : "Document"}</span>
                <span className="muted small">{list.length > 1 ? plural(list.length, "check") : top.code}</span>
              </div>
              {(open ? list : list.slice(0, 1)).map((i, k) => (
                <div key={k} className="small muted">{list.length > 1 && open && <span className="mono">{i.code}: </span>}{i.message}</div>
              ))}
              {open && path && <button className="link" onClick={(e) => { e.stopPropagation(); onOpen(path); }}>Open field</button>}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function JsonPanel({ result }: { result: ExtractResponse }) {
  const download = (name: string, data: unknown) => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  };
  const stem = result.filename.replace(/\.pdf$/i, "");
  return (
    <div>
      <div className="row gap">
        <button onClick={() => download(`${stem}.json`, result.document)}>Download JSON</button>
        <button onClick={() => download(`${stem}.report.json`, result.report)}>Download run report</button>
        <button onClick={() => navigator.clipboard.writeText(JSON.stringify(result.document, null, 2))}>Copy</button>
      </div>
      <JsonView value={result.document} />
    </div>
  );
}

const STATUS_ORDER: FieldStatus[] = ["wrong", "missing", "unexpected", "correct"];

function GoldenDiff({ result, onSelect }: { result: ExtractResponse; onSelect: (p: string) => void }) {
  if (!result.golden) return <Empty title="No ground truth for this file">Only files in the dataset can be scored.</Empty>;
  const g = result.golden.metrics;
  const rows = [...result.golden.fields].sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status));
  return (
    <>
      <div className="golden-summary small">
        <b>F1 {pct(g.f1)}</b>
        <span className="status-correct"><b>{g.correct}</b> correct</span>
        <span className="status-wrong"><b>{g.wrong}</b> wrong</span>
        <span className="status-missing"><b>{g.missing}</b> missing</span>
        <span className="status-unexpected"><b>{g.unexpected}</b> unexpected</span>
      </div>
      <table className="table golden-table">
        <colgroup><col className="c-field" /><col className="c-val" /><col className="c-val" /><col className="c-res" /></colgroup>
        <thead>
          <tr><th>Field</th><th>Expected</th><th>Extracted</th><th>Result</th></tr>
        </thead>
        <tbody>
          {rows.map((f) => (
            <tr key={f.path} className="clickable" tabIndex={0} onClick={() => onSelect(f.path)} onKeyDown={activate(() => onSelect(f.path))}>
              <td>{groupOf(f.path)}: {labelOf(f.path)}{f.critical && <span className="crit">critical</span>}</td>
              <td className="mono small">{fmtValue(f.expected)}</td>
              <td className="mono small">
                {f.status === "wrong" ? <DiffValue value={fmtValue(f.predicted)} expected={fmtValue(f.expected)} /> : fmtValue(f.predicted)}
              </td>
              <td><span className={cx("status", `status-${f.status}`)}>{f.status}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
