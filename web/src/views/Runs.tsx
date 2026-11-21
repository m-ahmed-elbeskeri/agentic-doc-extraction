import React, { createContext, Fragment, useContext, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { PageNavSlot } from "../components/PageNav";
import { api } from "../api";
import { strategyLabel } from "../components/PipelinePicker";
import { PageViewer } from "../components/PageViewer";
import { DiffValue, Empty, MetricStrip, Tag, Th, TraceLinkView } from "../components/ui";
import { caseName, cx, fmtValue, per1000, groupOf, labelOf, pct, plural, runTitle, secs, section, usd } from "../format";
import type { EvalCase, EvalResult, Field, FieldResult, FieldStatus, RunCase, RunSummary } from "../types";
import { activate, withGaps } from "./Playground";

const STATUSES: FieldStatus[] = ["correct", "wrong", "missing", "unexpected"];
const RUN_TABS = ["summary", "metrics", "fields", "config"] as const;
type RunTab = (typeof RUN_TABS)[number];
/** The run tab the address names; a link to a field or view opens Fields, anything else Summary. */
const tabFrom = (p: URLSearchParams): RunTab => {
  const t = p.get("tab");
  if (t && (RUN_TABS as readonly string[]).includes(t)) return t as RunTab;
  return p.get("view") || p.get("field") ? "fields" : "summary";
};
const NA = <span className="null" title="Not recorded: this run predates the metric">—</span>;

/** The run page keeps its own state in the hash query (case, view, field), so a link opens on
 *  one mistake. Writes replace the history entry and do not re-route the app. */
const hashParams = () => new URLSearchParams(window.location.hash.split("?")[1] ?? "");
/** Update the address's query. `push` adds a history entry (Back returns to the old state);
 *  otherwise it is replaced, for state too fine-grained to step back through. */
function writeParams(patch: Record<string, string | null | undefined>, push = false) {
  const [path, query = ""] = window.location.hash.split("?");
  const p = new URLSearchParams(query);
  for (const [k, v] of Object.entries(patch)) {
    if (v) p.set(k, v);
    else p.delete(k);
  }
  const qs = p.toString();
  const url = `${window.location.pathname}${window.location.search}${path}${qs ? `?${qs}` : ""}`;
  if (push) history.pushState(history.state, "", url);
  else history.replaceState(history.state, "", url);
}

/** One scale for every mode and run, unlike the gates, which differ by mode and case:
 *  98% and above green, 95-98% plain, 90-95% amber, below 90% red. */
type Band = "good" | "warn" | "bad" | undefined;
const band = (x: number): Band => (x >= 0.98 ? "good" : x >= 0.95 ? undefined : x >= 0.9 ? "warn" : "bad");
const SCALE_NOTE = "Dot: one quality scale for every mode (98% and above green, 95-98% grey, 90-95% amber, below 90% red), so runs from different modes compare. Pass or fail is the gate column.";
// Jumps the user asked for are instant: smooth scrolling is skipped in some embedded and
// background tabs, which made a click look as if it did nothing.
const motion = (): ScrollBehavior => "auto";
/** The worst case's F1: what the gates judge. */
const worstF1 = (r: RunSummary) => Math.min(...r.cases.map((c) => c.f1));

const runHref = (name: string, vs?: string | null) =>
  `#/runs/${encodeURIComponent(name)}${vs ? `?vs=${encodeURIComponent(vs)}` : ""}`;

export function Runs({ name, vs }: { name: string | null; vs: string | null }) {
  const [runs, setRuns] = useState<RunSummary[] | null>(null);
  useEffect(() => {
    api.runs().then(setRuns).catch(() => setRuns([]));
  }, [name]);

  // Keyed by run: every view, filter and open disclosure starts fresh on another run.
  if (name) return <RunDetail key={name} name={name} vs={vs} runs={runs ?? []} />;
  return (
    <div className="view">
      <header className="page-head">
        <h1 className="page-title">Runs</h1>
        <p className="page-intro">Every evaluation, newest first. Open one to see its mistakes, or tick two to compare.</p>
      </header>
      <section className="card">
        <RunsTable runs={runs} empty="No runs yet. Start one on the Evaluate page." />
      </section>
    </div>
  );
}

type SortKey = "created" | "silent" | "caught" | "time" | "cost" | "per1000" | "f1" | "review";

const meanF1 = (r: RunSummary) => r.cases.reduce((n, c) => n + c.f1, 0) / Math.max(1, r.cases.length);
const meanReview = (r: RunSummary) =>
  r.cases.every((c) => c.straight_through != null)
    ? r.cases.reduce((n, c) => n + (c.straight_through ?? 0), 0) / Math.max(1, r.cases.length)
    : null;

const silentOf = (r: RunSummary) =>
  r.cases.every((c) => c.silent_errors !== null && c.silent_errors !== undefined)
    ? r.cases.reduce((n, c) => n + (c.silent_errors ?? 0), 0)
    : null;

export function RunsTable({ runs, empty, compact }: { runs: RunSummary[] | null; empty: string; compact?: boolean }) {
  const anyModel = (runs ?? []).some((r) => r.config?.model);
  const [picked, setPicked] = useState<string[]>([]);
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "created", desc: true });
  const sorted = useMemo(() => {
    const value = (r: RunSummary): number | string | null => {
      if (sort.key === "created") return r.created;
      if (sort.key === "silent") return silentOf(r);
      if (sort.key === "caught") {
        const errors = r.cases.reduce((n, c) => n + (c.errors ?? 0), 0);
        return r.cases.every((c) => c.errors != null) && errors ? r.cases.reduce((n, c) => n + (c.errors_flagged ?? 0), 0) / errors : null;
      }
      if (sort.key === "time") return r.elapsed_s || null;
      if (sort.key === "cost") return r.usd;
      if (sort.key === "per1000") return r.usd === null ? null : r.usd / Math.max(1, r.cases.length);
      if (sort.key === "f1") return worstF1(r);
      return meanReview(r);
    };
    return [...(runs ?? [])].sort((a, b) => {
      const x = value(a);
      const y = value(b);
      if (x === null) return 1; // missing values last, whatever the direction
      if (y === null) return -1;
      return (x < y ? -1 : x > y ? 1 : 0) * (sort.desc ? -1 : 1);
    });
  }, [runs, sort]);
  const head = (key: SortKey, label: string, tip?: string, num = true) => (
    <Th className={cx(num && "num")} tip={tip} sort={sort.key === key ? (sort.desc ? "descending" : "ascending") : undefined}
      onSort={() => setSort((s) => ({ key, desc: s.key === key ? !s.desc : true }))}>
      {label}
    </Th>
  );
  // Show which dataset each run was scored on once runs come from more than one.
  const anyDataset = new Set((runs ?? []).map((r) => r.suite ?? "")).size > 1;
  const SORT_NAMES: Record<string, string> = {
    created: "date", silent: "silent errors", caught: "errors caught", time: "total time", cost: "cost", per1000: "cost per 1,000 docs", f1: "worst-case F1", review: "share needing no review",
  };
  const sortName = SORT_NAMES[sort.key];
  const toggle = (name: string) =>
    setPicked((p) => (p.includes(name) ? p.filter((x) => x !== name) : [...p, name].slice(-2)));
  if (runs === null) return <div aria-busy="true"><div className="skeleton" /><div className="skeleton" /><div className="skeleton short" /></div>;
  if (!runs.length) return <Empty title="No evaluation runs">{empty}</Empty>;
  return (
    <>
    {!compact && (
      <div className={cx("table-tools", "compare-bar", picked.length > 0 && "is-active")}>
        <span className="muted small">
          {picked.length === 0 && `${sort.key === "created" ? (sort.desc ? "Newest first" : "Oldest first") : `By ${sortName}, ${sort.desc ? "highest first" : "lowest first"}`}. Tick two runs to compare.`}
          {picked.length === 1 && "1 run selected. Tick one more to compare."}
          {picked.length === 2 && (() => {
            const name = (n: string) => runTitle(runs.find((r) => r.name === n) ?? { name: n });
            return <>Compare <b>{name(picked[1])}</b> against <b>{name(picked[0])}</b> (the first one ticked).</>;
          })()}
        </span>
        {picked.length > 0 && (
          <span className="row gap">
            <a className={cx("button primary-link", picked.length !== 2 && "is-disabled")} aria-disabled={picked.length !== 2}
              href={picked.length === 2 ? runHref(picked[1], picked[0]) : undefined}>Compare</a>
            <button onClick={() => setPicked([])}>Clear</button>
          </span>
        )}
      </div>
    )}
    <div className="table-scroll">
      <table className="table runs-table">
        <thead>
          <tr>
            {!compact && <th className="pick"><span className="sr-only">Select</span></th>}
            {head("created", "Run", "The run's label, or its pipeline if it has none, and when it ran. Click a row to open it; sort to order by date.", false)}
            <Th tip={`The config profile the run used (a file in configs/), and under it the vision model it called${anyModel ? "" : " (none: offline)"}.`}>Pipeline</Th>
            {head("f1", "Worst-case F1", `F1 balances precision (share of extracted values that are right) and recall (share of the form's values extracted correctly). This is the lowest of any case, which is what the gates judge; hover a cell for each case and the mean. ${SCALE_NOTE}`)}
            {!compact && head("review", "No review", "Share of extracted values that no check flagged, averaged over cases. These would go straight through without a person looking. Higher means less manual work.")}
            {!compact && head("caught", "Mistakes flagged", "Of the values that are wrong or missing, how many the review queue flags for a person. Higher is safer.")}
            {head("silent", "Silent errors", "Wrong or missing values that no check flagged, so they would reach the output unseen. The number to keep at zero.")}
            {!compact && head("time", "Total time", "Wall time to extract every case in the run, added up. Scanned pages are mostly OCR time.")}
            {head("cost", "Cost", "Model (API) cost of the run at list prices. ≈ marks an estimate from token counts rather than billed usage. The offline pipeline costs nothing.")}
            {!compact && head("per1000", "Per 1,000 docs", "Model cost per document in this run, times 1,000. The run's documents differ in size (an 8-page scan and a 1-page form), so this is their average.")}
            <Th tip="Whether every case met its gate: minimum F1, minimum critical-field accuracy and a schema-valid output, set per case and mode in the dataset's suite file.">Gates</Th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((r) => {
            // Runs recorded before ops metrics existed have no silent-error or cost data.
            const silent = silentOf(r);
            const hasOps = silent !== null;
            const open = () => { window.location.hash = runHref(r.name); };
            return (
              <tr key={r.name} className={cx("clickable", picked.includes(r.name) && "is-selected")} onClick={open}>
                {!compact && (
                  <td className="pick" onClick={(e) => e.stopPropagation()}>
                    <input type="checkbox" aria-label={`Select ${runTitle(r)} to compare`} checked={picked.includes(r.name)}
                      onChange={() => toggle(r.name)} />
                  </td>
                )}
                <td className="run-cell">
                  <a href={runHref(r.name)} onClick={(e) => e.stopPropagation()}>{runTitle(r)}</a>
                  <div className="muted small">{anyDataset && r.suite ? <>{r.suite} · </> : null}{r.created.replace("T", " ")}</div>
                </td>
                <td className="small clip" title={[r.config?.name ?? strategyLabel(r.strategy), r.config?.model].filter(Boolean).join(", ")}>
                  {r.config?.name ?? strategyLabel(r.strategy)}
                  {anyModel && <div className="mono muted">{r.config?.model ?? (r.strategy === "rules" ? "no model" : "—")}</div>}
                </td>
                <td className="num" title={`${r.cases.map((c) => `${caseName(c.id)}: ${pct(c.f1)}`).join("\n")}\nMean: ${pct(meanF1(r))}`}>
                  <span className={cx("band-dot", `band-${band(worstF1(r)) ?? "plain"}`)} aria-hidden="true" />{pct(worstF1(r))}
                </td>
                {!compact && <td className="num">{meanReview(r) === null ? NA : pct(meanReview(r)!, 0)}</td>}
                {!compact && <td className="num">
                  {hasOps && r.cases.every((c) => c.errors != null)
                    ? `${r.cases.reduce((n, c) => n + (c.errors_flagged ?? 0), 0)} / ${r.cases.reduce((n, c) => n + (c.errors ?? 0), 0)}`
                    : NA}
                </td>}
                <td className={cx("num", silent ? "tone-bad" : undefined)}>{silent ?? NA}</td>
                {!compact && <td className="num">{r.elapsed_s ? secs(r.elapsed_s) : NA}</td>}
                <td className="num">{hasOps ? `${r.usd_estimated && r.usd ? "≈" : ""}${usd(r.usd)}` : NA}</td>
                {!compact && <td className="num">{hasOps ? per1000(r.usd === null ? null : r.usd / Math.max(1, r.cases.length), Boolean(r.usd_estimated && r.usd)) : NA}</td>}
                <td><Tag tone={r.passed ? "good" : "bad"}>{r.passed ? "passes" : "fails"}</Tag></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
    </>
  );
}

interface Gate { short: string; full: string; min_f1: number; min_critical: number; schema: boolean }
type Gates = Record<string, Gate>;

/** The gate's checks against a case: "F1 ≥ 95% (93.6%)", the number in red when it misses. */
function GateChecks({ c, g }: { c: EvalCase; g?: Gate }) {
  if (!g) return <>{c.passed ? "passes its gate" : c.failures.join(", ")}</>;
  const checks: [string, string, boolean][] = [
    ["F1", pct(c.metrics.f1), c.metrics.f1 >= g.min_f1],
    ["critical fields", pct(c.metrics.critical_accuracy), c.metrics.critical_accuracy >= g.min_critical],
  ];
  return (
    <>
      Gate:{" "}
      {checks.map(([name, value, ok], i) => (
        <span key={name}>
          {i > 0 && " · "}
          {name} ≥ {pct(name === "F1" ? g.min_f1 : g.min_critical, 0)} (<span className={ok ? undefined : "tone-bad"}>{value}</span>)
        </span>
      ))}
      {g.schema && !c.schema_valid && <span className="tone-bad"> · output not schema-valid</span>}
      {c.regressions.length > 0 && <span className="tone-bad"> · {plural(c.regressions.length, "field")} worse than the baseline</span>}
    </>
  );
}


/** Settings that differ between two runs, for the comparison line. */
function configDiff(a: EvalResult, b: EvalResult): [string, string, string][] {
  const flat = (r: EvalResult): Record<string, string> => {
    const c = r.config ?? {};
    const out: Record<string, string> = { pipeline: c.name ?? r.strategy, model: c.model ?? "none" };
    if (c.effort) out.effort = c.effort;
    for (const [k, v] of Object.entries(c.overrides ?? {})) out[k.split(".").pop()!.replace(/_/g, " ")] = String(v);
    return out;
  };
  const x = flat(a);
  const y = flat(b);
  return [...new Set([...Object.keys(x), ...Object.keys(y)])]
    .filter((k) => x[k] !== y[k])
    .map((k) => [k, x[k] ?? "default", y[k] ?? "default"]);
}

/** Left and right arrows move between tabs, as in any tab list. */
function tabKeys(e: React.KeyboardEvent<HTMLElement>) {
  const forward = e.key === "ArrowRight" || e.key === "ArrowDown";
  if (!forward && e.key !== "ArrowLeft" && e.key !== "ArrowUp") return;
  const tabs = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("[role=tab]")];
  const i = tabs.indexOf(document.activeElement as HTMLButtonElement);
  if (i < 0) return;
  const next = tabs[(i + (forward ? 1 : tabs.length - 1)) % tabs.length];
  next.focus();
  next.click();
  e.preventDefault();
}

function RunDetail({ name, vs, runs }: { name: string; vs: string | null; runs: RunSummary[] }) {
  // Wide screens: the app sidebar shows this run's outline and view tabs; the case report
  // draws its part of it (views, sections) into `navSlot`.
  const pageNav = useContext(PageNavSlot);
  const wide = pageNav !== null;
  const [navSlot, setNavSlot] = useState<HTMLDivElement | null>(null);
  // The run page's parts are tabs on the page; the choice is kept in the address (?tab=).
  // The address is the source of truth: the tab and case are read from it on load and whenever
  // it changes (a pasted link, an edited address, Back and Forward).
  const [tab, setTabState] = useState<RunTab>(() => tabFrom(hashParams()));
  const setTab = (t: RunTab) => {
    if (t === tabFrom(hashParams())) return setTabState(t);
    setTabState(t);
    // Written even for Summary: a view or field left in the address would otherwise read as Fields.
    writeParams({ tab: t }, true); // Back returns to the previous tab
  };
  useEffect(() => {
    const sync = () => {
      const p = hashParams();
      setTabState(tabFrom(p));
      setCaseIdState(p.get("case"));
    };
    window.addEventListener("hashchange", sync);
    window.addEventListener("popstate", sync);
    return () => {
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("popstate", sync);
    };
  }, []);
  const [run, setRun] = useState<EvalResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [compare, setCompare] = useState<EvalResult | null>(null);
  const [gates, setGates] = useState<Gates | null>(null);
  const [caseId, setCaseIdState] = useState<string | null>(() => hashParams().get("case"));
  const setCaseId = (id: string) => {
    setCaseIdState(id);
    writeParams({ case: id, view: null, field: null });
    setTab("fields");
  };
  const [ask, setAsk] = useState<{ what: "flagged" | "mistakes"; n: number }>({ what: "mistakes", n: 0 });
  const drill = (what: "flagged" | "mistakes") => {
    // The Fields tab opens on the view asked for (it reads the address when it appears).
    writeParams({ view: what === "mistakes" ? "mistakes" : "all", review: what === "flagged" ? "1" : null, field: null });
    setAsk((x) => ({ what, n: x.n + 1 }));
    setTab("fields");

  };

  useEffect(() => {
    setRun(null);
    setError(null);
    setGates(null);
    api.run(name).then(setRun).catch((e: Error) => setError(e.message));
  }, [name]);
  useEffect(() => {
    setCompare(null);
    if (!vs) return;
    api.run(vs).then(setCompare).catch(() => setCompare(null));
  }, [vs]);
  // Gate thresholds for this run's strategy, from the dataset it was scored on.
  const strategy = run?.strategy;
  const datasetFile = run?.config?.dataset;
  useEffect(() => {
    if (!strategy) return;
    api.dataset(datasetFile).catch(() => api.dataset()).then((d) => {
      const out: Gates = {};
      for (const c of d.cases) {
        const g = c.thresholds[strategy] ?? c.thresholds.rules;
        if (!g) continue;
        out[c.id] = {
          short: `F1 ≥ ${pct(g.min_f1, 0)}, critical ≥ ${pct(g.min_critical_accuracy, 0)}`,
          full: `Gate for ${strategy}: F1 at least ${pct(g.min_f1, 0)}, critical fields at least ${pct(g.min_critical_accuracy, 0)}${g.require_schema_valid ? ", output schema-valid" : ""}, and no regression against the baseline`,
          min_f1: g.min_f1,
          min_critical: g.min_critical_accuracy,
          schema: g.require_schema_valid,
        };
      }
      setGates(out);
    }).catch(() => setGates(null));
  }, [strategy, datasetFile]);

  if (error) return <div className="view run-view"><a href="#/runs" className="crumb">← All runs</a><div className="alert">{error}</div></div>;
  if (!run)
    return (
      <div className="view run-view" aria-busy="true">
        <a href="#/runs" className="crumb">← All runs</a>
        <h1 className="page-title">Run</h1>
        <section className="card"><div className="skeleton" /><div className="skeleton" /><div className="skeleton short" /></section>
      </div>
    );
  const cfg = run.config ?? {};
  const created = runs.find((r) => r.name === name)?.created.replace("T", " ");
  const overrides = Object.entries(cfg.overrides ?? {});
  const method = strategyLabel(cfg.strategy ?? run.strategy);
  const pipeline = cfg.name ?? method;
  const handoff = cfg.provider === "handoff";
  // The case shown: the one picked, else the first that failed its gate, else the first.
  const active = run.cases.find((c) => c.id === caseId) ?? run.cases.find((c) => !c.passed) ?? run.cases[0];
  const failing = run.cases.filter((c) => !c.passed);
  const a = totals(run.cases);
  const b = compare ? totals(compare.cases) : null;
  const pts = { unit: " pts", better: "up" as Dir, scale: 100 };
  const diff = compare ? configDiff(run, compare) : [];
  const worst = run.cases.reduce((m, c) => (c.metrics.f1 < m.metrics.f1 ? c : m), run.cases[0]);
  const worstGate = gates?.[worst.id];
  const worstB = compare?.cases.find((c) => c.id === worst.id);
  const worstCrit = run.cases.reduce((m, c) => (c.metrics.critical_accuracy < m.metrics.critical_accuracy ? c : m), run.cases[0]);
  const critGate = gates?.[worstCrit.id];
  const worstCritB = compare?.cases.find((c) => c.id === worstCrit.id);

  const mistakesTotal = run.cases.reduce((n, c) => n + c.metrics.wrong + c.metrics.missing + c.metrics.unexpected, 0);
  const TABS: { id: RunTab; label: string; count?: number }[] = [
    { id: "summary", label: "Summary" },
    { id: "metrics", label: run.cases.length > 1 ? "Case by case" : "Every metric" },
    { id: "fields", label: "Fields", count: mistakesTotal || undefined },
    { id: "config", label: "Configuration" },
  ];

  return (
    <div className={cx("view run-view", wide && "has-nav")}>
      {pageNav && tab === "fields" && createPortal(
        <div className="run-nav">
          {run.cases.length > 1 && (
            <div className="side-group">
              <div className="side-label" id="nav-cases">Case</div>
              <div role="tablist" aria-labelledby="nav-cases" aria-orientation="vertical" className="side-list" onKeyDown={tabKeys}>
                {run.cases.map((c) => (
                  <button key={c.id} role="tab" aria-selected={c.id === active.id} tabIndex={c.id === active.id ? 0 : -1}
                    className={cx("side-link", c.id === active.id && "is-active")} onClick={() => setCaseId(c.id)}
                    aria-label={`${caseName(c.id)}, F1 ${pct(c.metrics.f1)}${c.passed ? "" : ", fails its gate"}`}>
                    <span className="side-text">{caseName(c.id)}</span>
                    <span className={cx("side-count", !c.passed && "tone-bad")}>{pct(c.metrics.f1)}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          <div ref={setNavSlot} />
        </div>,
        pageNav,
      )}
      <div className="run-main">
      <header className="run-header">
        <div className="run-header-main">
          <a href="#/runs" className="crumb">← All runs</a>
          <div className="run-head">
            <h1 className="page-title">{runTitle(run)}</h1>
            {run.passed && (a.silent ?? 0) > 0
              ? <Tag tone="warn">Passes its {method.toLowerCase()} gates, with {plural(a.silent ?? 0, "silent error")}</Tag>
              : <Tag tone={run.passed ? "good" : "bad"}>{run.passed ? "Passes" : "Fails"} its {method.toLowerCase()} gates{!run.passed && (a.silent ?? 0) > 0 ? `, with ${plural(a.silent ?? 0, "silent error")}` : ""}</Tag>}
          </div>
          <p className="run-verdict">
            {run.passed
              ? <>
                  {run.cases.map((c, i) => {
                    const g = gates?.[c.id];
                    return (
                      <span key={c.id}>
                        {i > 0 && "; "}{caseName(c.id)}: F1 {pct(c.metrics.f1)}{g ? ` (needs ${pct(g.min_f1, 0)})` : ""}, critical fields {pct(c.metrics.critical_accuracy)}{g ? ` (needs ${pct(g.min_critical, 0)})` : ""}
                      </span>
                    );
                  })}
                  {(a.silent ?? 0) > 0 && ". Silent errors are not part of the gate; they are listed first under Mistakes"}
                </>
              : failing.map((c, i) => (
                  <span key={c.id}>
                    {i > 0 && "; "}
                    <button type="button" className="link" onClick={() => setCaseId(c.id)}>{caseName(c.id)}</button>
                    {": "}
                    {(() => {
                      const g = gates?.[c.id];
                      if (!g) return c.failures.join(", ");
                      const f1Miss = c.metrics.f1 < g.min_f1;
                      const critMiss = c.metrics.critical_accuracy < g.min_critical;
                      return <>
                        F1 <span className={f1Miss ? "verdict-miss" : undefined}>{pct(c.metrics.f1)}</span> (needs {pct(g.min_f1, 0)}),
                        critical fields <span className={critMiss ? "verdict-miss" : undefined}>{pct(c.metrics.critical_accuracy)}</span> (needs {pct(g.min_critical, 0)})
                      </>;
                    })()}
                  </span>
                ))}
          </p>
          <div className="run-facts">
            <span>{pipeline}{pipeline.toLowerCase().includes(method.toLowerCase()) ? "" : ` (${method})`}</span>
            {cfg.model && <span>Model <span className="mono">{cfg.model}</span>{cfg.effort ? `, effort ${cfg.effort}` : ""}</span>}
            {handoff && <span title="Answers came through the hand-off provider, not an API call; cost is estimated from tokens">answers by hand-off</span>}
            {created && <span>{created}</span>}
            {(cfg.file || overrides.length > 0) && (
              <button type="button" className="link" onClick={() => setTab("config")}>
                Config{cfg.file ? `: ${cfg.file}` : ""}{overrides.length ? ` + ${plural(overrides.length, "override")}` : ""}
              </button>
            )}
          </div>
        </div>
      </header>

      <div className={cx("compare-bar-run small", compare && "is-on")}>
        <label className="compare-control">
          <span className="muted">Compare with</span>
          <select value={vs ?? ""} onChange={(e) => {
            const p = hashParams();
            if (e.target.value) p.set("vs", e.target.value);
            else p.delete("vs");
            window.location.hash = `#/runs/${encodeURIComponent(name)}${p.toString() ? `?${p}` : ""}`;
          }}>
            <option value="">no other run</option>
            {(["Runs", "Baselines"] as const).map((group) => {
              const items = runs.filter((r) => r.name !== name && (group === "Baselines") === r.name.startsWith("baseline:"));
              return items.length ? (
                <optgroup key={group} label={group}>
                  {items.map((r) => (
                    <option key={r.name} value={r.name}>
                      {runTitle(r)} · {strategyLabel(r.strategy).toLowerCase()} · {r.created.slice(5, 16).replace("T", " ")} · {r.passed ? "passes" : "fails"}
                    </option>
                  ))}
                </optgroup>
              ) : null;
            })}
          </select>
        </label>
        {compare && (
          <span className="compare-actions">
            <a className="button small" href={runHref(compare.name, name)}>Swap A and B</a>
            <a className="button small" href={runHref(name)}>Stop comparing</a>
          </span>
        )}
      </div>
      {compare && (
        <div className="compare-info small">
          <dl className="compare-list">
            <dt>A</dt><dd>This run</dd>
            <dt>B</dt><dd>{runTitle(compare)} <span className="muted">({compare.passed ? "passes" : "fails"} its gates)</span></dd>
            {diff.map(([k, here, there]) => (
              <Fragment key={k}><dt className="muted">{k}</dt><dd><span className="mono">{here}</span> <span className="muted">in A,</span> <span className="mono">{there}</span> <span className="muted">in B</span></dd></Fragment>
            ))}
          </dl>
          {compare.strategy !== run.strategy && (
            <p className="muted">Judged against different gates ({method.toLowerCase()} and {strategyLabel(compare.strategy).toLowerCase()}): compare the figures, not the pass/fail badges.</p>
          )}
        </div>
      )}

      <div className="tabs page-tabs" role="tablist" aria-label="Run" onKeyDown={tabKeys}>
        {TABS.map((t) => (
          <button key={t.id} role="tab" id={`tab-${t.id}`} aria-controls={`panel-${t.id}`} aria-selected={tab === t.id}
            tabIndex={tab === t.id ? 0 : -1} className={cx("tab", tab === t.id && "is-active")} onClick={() => setTab(t.id)}
            aria-label={t.count !== undefined ? `${t.label}, ${plural(t.count, "mistake")}` : undefined}>
            {t.label}{t.count !== undefined && <span className="tab-count tone-bad">{t.count}</span>}
          </button>
        ))}
      </div>

      {tab === "summary" && (
      <section className="run-panel" role="tabpanel" id="panel-summary" aria-labelledby="tab-summary">
      <div className="card run-summary">
        <VsName.Provider value="B">
          <MetricStrip items={[
            { label: run.cases.length > 1 ? "Worst-case F1" : "F1", value: pct(worst.metrics.f1),
              tone: worstGate && worst.metrics.f1 < worstGate.min_f1 ? "bad" : undefined,
              title: `Lowest F1 of any case (${caseName(worst.id)}); the gate applies per case. Mean across cases: ${pct(a.f1)}`,
              sub: <>
                {[worstGate ? `gate ${pct(worstGate.min_f1, 0)}` : "", run.cases.length > 1 ? caseName(worst.id) : ""].filter(Boolean).join(" · ")}
                <Change now={worst.metrics.f1} before={worstB?.metrics.f1} show={worstB ? pct(worstB.metrics.f1) : undefined} {...pts} />
              </> },
            { label: run.cases.length > 1 ? "Worst-case critical fields" : "Critical fields", value: pct(worstCrit.metrics.critical_accuracy),
              tone: critGate && worstCrit.metrics.critical_accuracy < critGate.min_critical ? "bad" : undefined,
              title: "Share of identity, bank-account and consent fields that are exactly right, for the case where it is lowest; the gate checks it per case",
              sub: <>
                {[critGate ? `gate ${pct(critGate.min_critical, 0)}` : "", run.cases.length > 1 ? caseName(worstCrit.id) : ""].filter(Boolean).join(" · ")}
                <Change now={worstCrit.metrics.critical_accuracy} before={worstCritB?.metrics.critical_accuracy} show={worstCritB ? pct(worstCritB.metrics.critical_accuracy) : undefined} {...pts} />
              </> },
            { label: run.cases.length > 1 ? "Silent errors, all cases" : "Silent errors", tone: a.silent ? "bad" : a.silent === 0 ? "good" : undefined,
              value: a.silent ? <button type="button" className="metric-link" onClick={() => drill("mistakes")} title="Show the mistakes, silent errors first">{a.silent}<span className="metric-go" aria-hidden="true">›</span></button> : (a.silent ?? "—"),
              title: "Wrong or missing values that no check flagged, so nobody would be asked to look at them",
              sub: <>
                {a.errors ? `${a.flagged} of ${plural(a.errors ?? 0, "mistake")} flagged` : "no mistakes"}
                <Change now={a.silent} before={b?.silent} unit="" better="down" digits={0} show={b?.silent != null ? String(b.silent) : undefined} />
              </> },
            { label: run.cases.length > 1 ? "Needs no review, mean" : "Needs no review", value: a.review === null ? "—" : (
                <button type="button" className="metric-link" title="Show the fields sent for review" onClick={() => drill("flagged")}>
                  {pct(a.review, 0)}<span className="metric-go" aria-hidden="true">›</span>
                </button>
              ),
              title: "Mean share of extracted values with no error, warning or low-confidence flag",
              sub: <Change now={a.review} before={b?.review} {...pts} digits={0} show={b?.review != null ? pct(b.review, 0) : undefined} /> },
            { label: "Time", title: "Wall time to extract every case, added up. Scanned pages are mostly OCR time.", value: secs(a.elapsed), sub: <TimeChange now={a.elapsed} before={b?.elapsed} /> },
            { label: "Model cost", value: `${a.estimated && a.usd ? "≈" : ""}${usd(a.usd)}`,
              title: a.estimated ? "Estimated from the tokens these requests would use through the API, at the model's list price; thinking tokens not included" : "What the model calls in this run cost at list prices. The offline pipeline costs nothing.",
              sub: <>
                {a.usd !== null && `${per1000(a.usd / Math.max(1, run.cases.length), Boolean(a.estimated && a.usd))} per 1,000 docs${a.estimated ? ", estimated" : ""}`}
                {b && <CostChange now={a.usd} before={b.usd} estimated={b.estimated} />}
              </> },
          ]} />
        </VsName.Provider>
      </div>
      </section>
      )}

      {tab === "metrics" && (
      <section className="run-panel" role="tabpanel" id="panel-metrics" aria-labelledby="tab-metrics">
        <p className="section-intro muted small">
          F1 balances precision (share of extracted values that are right) and recall (share of the form&apos;s values
          extracted correctly). Critical covers identity, bank and consent fields. Hover a heading for more.
        </p>
        <div className="card">
          <ResultsTable run={run} compare={compare} gates={gates} />
        </div>
      </section>
      )}

      {tab === "fields" && (
      <section className="run-panel" role="tabpanel" id="panel-fields" aria-labelledby="tab-fields">

      {run.cases.length > 1 && !wide && (
        <div className="tabs case-tabs" role="tablist" aria-label="Cases" onKeyDown={tabKeys}>
          {run.cases.map((c) => (
            <button key={c.id} role="tab" aria-selected={c.id === active.id} tabIndex={c.id === active.id ? 0 : -1}
              className={cx("tab", c.id === active.id && "is-active")} onClick={() => setCaseId(c.id)}
              aria-label={`${caseName(c.id)}, F1 ${pct(c.metrics.f1)}${c.passed ? "" : ", fails its gate"}`}>
              {caseName(c.id)}
              <span className="tab-count">F1 <span className={gates?.[c.id] && c.metrics.f1 < gates[c.id].min_f1 ? "tone-bad" : undefined}>{pct(c.metrics.f1)}</span>{gates?.[c.id] ? ` / ${pct(gates[c.id].min_f1, 0)}` : ""}</span>
              {!c.passed && <span className="tab-dot" aria-hidden="true" />}
            </button>
          ))}
        </div>
      )}
      <CaseReport key={`${name}:${active.id}`} run={name} c={active} previous={compare?.cases.find((p) => p.id === active.id)}
        titles={compare ? { now: "This run (A)", before: `${runTitle(compare)} (B)` } : null} gate={gates?.[active.id]} ask={ask}
        navSlot={wide ? navSlot : null} />
      </section>
      )}

      {tab === "config" && (
      <section className="run-panel" role="tabpanel" id="panel-config" aria-labelledby="tab-config">
        <div className="card">
          <dl className="config-list">
            <dt>Pipeline</dt><dd>{pipeline} <span className="muted">({method})</span>{cfg.description ? <div className="muted small">{cfg.description}</div> : null}</dd>
            {cfg.file && <><dt>Profile</dt><dd className="mono">configs/{cfg.file}</dd></>}
            {cfg.dataset && <><dt>Dataset</dt><dd>{run.suite} <span className="mono muted">evals/{cfg.dataset}</span></dd></>}
            {(cfg.provider || cfg.model) && <><dt>Model</dt><dd><span className="mono">{cfg.model ?? "none"}</span>{cfg.provider ? <span className="muted"> via {cfg.provider}</span> : null}{cfg.effort ? <span className="muted">, effort {cfg.effort}</span> : null}</dd></>}
            <dt>Settings changed</dt>
            <dd>{overrides.length
              ? overrides.map(([k, v]) => <div key={k} className="mono">{k} = {String(v)}</div>)
              : <span className="muted">none; the profile as it is</span>}</dd>
            {cfg.tracing !== undefined && <><dt>Tracing</dt><dd>{cfg.tracing ? "on" : "off"}</dd></>}
            {created && <><dt>Ran</dt><dd>{created}</dd></>}
            <dt>Results</dt><dd className="mono">evals/reports/{name}/</dd>
          </dl>
        </div>
      </section>
      )}
      </div>
    </div>
  );
}

type Dir = "up" | "down";

// Short name of the compared run, shown before its values ("300 dpi: 86.0%").
const VsName = createContext("B");
// In the case-by-case table each cell shows only the change; B's figure is in its tooltip.
const DeltaOnly = createContext(false);

/** Change against the compared run: green when better, red when worse, muted when equal. */
function Change({ now, before, unit, better, scale = 1, digits = 1, noise = 0, show }: {
  now: number | null | undefined; before: number | null | undefined; unit: string; better: Dir; scale?: number; digits?: number; noise?: number;
  show?: string; // the compared run's value, as displayed
}) {
  const vs = useContext(VsName);
  const only = useContext(DeltaOnly);
  if (now === null || now === undefined || before === null || before === undefined) return null;
  // Differences of the values as displayed, so "87.0% was 86.0%" reads +1.0, not +0.9.
  const round = (x: number) => Math.round(x * scale * 10 ** digits) / 10 ** digits;
  const d = round(now) - round(before);
  if (Math.abs(d) < 1e-9) return only ? null : <span className="delta-line"><span className="was">same as {vs}</span></span>;
  // Changes inside the noise band (e.g. timing jitter) are shown but not coloured.
  const tone = Math.abs(d) <= noise ? "same" : (better === "up" ? d > 0 : d < 0) ? "up" : "down";
  return (
    <span className="delta-line">
      {show && !only && <span className="was">vs {vs} {show}</span>}
      <span className={cx("delta", tone)} title={show ? `This run minus ${vs} (${show})` : undefined}>{only ? "" : "("}{d > 0 ? "+" : "−"}{Math.abs(d).toFixed(digits)}{unit}{only ? "" : ")"}</span>
    </span>
  );
}

/** B's cost and the ratio to it: "B ≈$0.0161, 16x cheaper". */
function CostChange({ now, before, estimated }: { now: number | null; before: number | null; estimated: boolean }) {
  if (now === null || before === null) return null;
  const prefix = estimated && before ? "≈" : "";
  if (!now || !before || Math.abs(now / before - 1) < 0.1)
    return <span className="delta-line"><span className="was">vs B {prefix}{usd(before)}</span></span>;
  const cheaper = now < before;
  const factor = cheaper ? before / now : now / before;
  return (
    <span className="delta-line">
      <span className="was">vs B {prefix}{usd(before)}</span>
      <span className={cx("delta", cheaper ? "up" : "down")}>({factor.toFixed(factor >= 10 ? 0 : 1)}x {cheaper ? "cheaper" : "dearer"})</span>
    </span>
  );
}

/** "was 4.6s, 55x slower": ratios read better than percentages for big timing swings. */
function TimeChange({ now, before }: { now: number; before?: number }) {
  const vs = useContext(VsName);
  if (before === undefined || before <= 0 || now <= 0) return null;
  const ratio = now / before;
  if (Math.abs(ratio - 1) < 0.1 || Math.abs(now - before) < 0.05) // timing jitter
    return <span className="delta-line"><span className="was">vs {vs} {secs(before)}</span></span>;
  const slower = ratio > 1;
  const factor = slower ? ratio : 1 / ratio;
  const text = factor >= 1.5 ? `${factor.toFixed(factor >= 10 ? 0 : 1)}x ${slower ? "slower" : "faster"}` : `${slower ? "+" : "−"}${Math.abs((ratio - 1) * 100).toFixed(0)}%`;
  return (
    <span className="delta-line">
      <span className="was">vs {vs} {secs(before)}</span>
      <span className={cx("delta", slower ? "down" : "up", factor >= 2 && "big")}>({text})</span>
    </span>
  );
}

interface Totals {
  f1: number; precision: number; recall: number; critical: number; similarity: number; correct: number; expected: number;
  review: number | null; flagged: number | null; errors: number | null; silent: number | null; elapsed: number; usd: number | null;
  estimated: boolean;
}

/** All cases together: means of the rates, sums of the counts, time and cost. */
function totals(cases: EvalCase[]): Totals {
  const mean = (f: (c: EvalCase) => number) => cases.reduce((n, c) => n + f(c), 0) / Math.max(1, cases.length);
  const sum = (f: (c: EvalCase) => number) => cases.reduce((n, c) => n + f(c), 0);
  const ops = cases.every((c) => c.ops && c.review_quality);
  return {
    f1: mean((c) => c.metrics.f1),
    precision: mean((c) => c.metrics.precision),
    recall: mean((c) => c.metrics.recall),
    critical: mean((c) => c.metrics.critical_accuracy),
    similarity: mean((c) => c.metrics.mean_char_similarity),
    correct: sum((c) => c.metrics.correct),
    expected: sum((c) => c.metrics.expected_fields),
    review: ops ? mean((c) => c.ops!.review.straight_through_rate ?? 0) : null,
    flagged: ops ? sum((c) => c.review_quality!.errors_flagged) : null,
    errors: ops ? sum((c) => c.review_quality!.errors) : null,
    silent: ops ? sum((c) => c.review_quality!.silent_errors) : null,
    elapsed: sum((c) => c.elapsed_s),
    usd: ops && cases.every((c) => c.ops!.cost.usd !== null) ? sum((c) => c.ops!.cost.usd ?? 0) : null,
    estimated: cases.some((c) => c.ops?.cost.estimated),
  };
}

function TotalsRow({ run, compare }: { run: EvalResult; compare: EvalResult | null }) {
  const a = totals(run.cases);
  const b = compare ? totals(compare.cases) : null;
  const pts = { unit: " pts", better: "up" as Dir, scale: 100 };
  return (
    <tr className="totals">
      <td>All cases<div className="muted small">mean of rates, sum of counts</div></td>
      <td><Tag tone={run.passed ? "good" : "bad"}>{run.passed ? "passes" : "fails"}</Tag></td>
      <td className="num strong">{pct(a.f1)}<Change now={a.f1} before={b?.f1} show={b ? pct(b.f1) : undefined} {...pts} /></td>
      <td className="num">{pct(a.critical)}<Change now={a.critical} before={b?.critical} show={b ? pct(b.critical) : undefined} {...pts} /></td>
      <td className="num">{pct(a.similarity)}<Change now={a.similarity} before={b?.similarity} show={b ? pct(b.similarity) : undefined} {...pts} /></td>
      <td className="num">{a.correct} / {a.expected}<Change now={a.correct} before={b?.correct} unit="" better="up" digits={0} show={b ? `${b.correct} / ${b.expected}` : undefined} /></td>
      <td className="num">{a.review === null ? NA : pct(a.review, 0)}<Change now={a.review} before={b?.review} {...pts} digits={0} show={b?.review != null ? pct(b.review, 0) : undefined} /></td>
      <td className="num">{a.flagged === null ? NA : `${a.flagged} / ${a.errors}`}<Change now={a.flagged} before={b?.flagged} unit="" better="up" digits={0} noise={1e9} show={b?.flagged != null ? `${b.flagged} / ${b.errors}` : undefined} /></td>
      <td className={cx("num", a.silent ? "tone-bad" : "tone-good")}>{a.silent ?? NA}<Change now={a.silent} before={b?.silent} unit="" better="down" digits={0} show={b?.silent != null ? String(b.silent) : undefined} /></td>
      <td className="num">{secs(a.elapsed)}<TimeChange now={a.elapsed} before={b?.elapsed} /></td>
      <td className="num">{per1000(a.usd === null ? null : a.usd / Math.max(1, run.cases.length), Boolean(a.estimated && a.usd))}</td>
      {run.cases.some((c) => c.trace?.url) && <td />}
    </tr>
  );
}

function ResultsTable({ run, compare, gates }: { run: EvalResult; compare: EvalResult | null; gates: Gates | null }) {
  return (
    <div className="table-scroll">
      <table className="table results">
        <thead>
          <tr>
            <Th tip="A document in the dataset, with its hand-labelled ground truth.">Case</Th>
            <Th tip="The minimums this case must meet in this mode, and whether it did. A miss is shown in red.">Gate</Th>
            <Th className="num" tip="Balance of precision (share of extracted values that are right) and recall (share of the form's values extracted correctly). 100% means every value right and none missed.">F1</Th>
            <Th className="num" tip="Share of identity, bank-account and consent fields that are exactly right. These are the fields where a mistake costs most.">Critical</Th>
            <Th className="num" tip="Mean character similarity of each value to the ground truth (100% = identical). Shows how near the misses are: a high score with a low F1 means small slips, not wrong fields.">Char. similarity</Th>
            <Th className="num" tip="Values that match the ground truth, out of all values the form should have.">Correct</Th>
            <Th className="num" tip="Share of extracted values with no error, warning or low-confidence flag: they would need no human look.">No review</Th>
            <Th className="num" tip="Of the mistakes, how many the review queue flags for a person.">Mistakes flagged</Th>
            <Th className="num" tip="Mistakes that no check flags, so nobody would be asked to look at them.">Silent errors</Th>
            <Th className="num" tip="Wall time to extract this document.">Time</Th>
            <Th className="num th-per1000" tip="This document's model cost, times 1,000.">Per 1,000 docs</Th>
            {run.cases.some((c) => c.trace?.url) && <Th tip="The run's trace in your tracing tool: every agent step, prompt and model call.">Trace</Th>}
          </tr>
        </thead>
        <VsName.Provider value="B">
        <DeltaOnly.Provider value={true}>
        <tbody>
          {run.cases.length > 1 && <TotalsRow run={run} compare={compare} />}
          {run.cases.map((c) => {
            const p = compare?.cases.find((x) => x.id === c.id);
            const rq = c.review_quality;
            const ops = c.ops;
            const pts = { unit: " pts", better: "up" as Dir, scale: 100 };
            return (
              <tr key={c.id}>
                <td>
                  {caseName(c.id)}
                  <div className="muted small mono">{c.id}</div>
                </td>
                <td>
                  <Tag tone={c.passed ? "good" : "bad"}>{c.passed ? "passes" : "fails"}</Tag>
                  {gates?.[c.id] && (
                    <div className="gate-rule small muted" title={gates[c.id].full}>{gates[c.id].short}</div>
                  )}
                </td>
                <td className={cx("num strong", gates?.[c.id] && c.metrics.f1 < gates[c.id].min_f1 && "tone-bad")}>{pct(c.metrics.f1)}<Change now={c.metrics.f1} before={p?.metrics.f1} show={p && pct(p.metrics.f1)} {...pts} /></td>
                <td className={cx("num", gates?.[c.id] && c.metrics.critical_accuracy < gates[c.id].min_critical && "tone-bad")}>{pct(c.metrics.critical_accuracy)}<Change now={c.metrics.critical_accuracy} before={p?.metrics.critical_accuracy} show={p && pct(p.metrics.critical_accuracy)} {...pts} /></td>
                <td className="num">{pct(c.metrics.mean_char_similarity)}<Change now={c.metrics.mean_char_similarity} before={p?.metrics.mean_char_similarity} show={p && pct(p.metrics.mean_char_similarity)} {...pts} /></td>
                <td className="num">{c.metrics.correct} / {c.metrics.expected_fields}<Change now={c.metrics.correct} before={p?.metrics.correct} unit="" better="up" digits={0} show={p && String(p.metrics.correct)} /></td>
                <td className="num">
                  {ops?.review.straight_through_rate != null ? pct(ops.review.straight_through_rate, 0) : NA}
                  <Change now={ops?.review.straight_through_rate} before={p?.ops?.review.straight_through_rate} {...pts} digits={0}
                    show={p?.ops?.review.straight_through_rate != null ? pct(p.ops.review.straight_through_rate, 0) : undefined} />
                </td>
                <td className="num">
                  {rq ? `${rq.errors_flagged} / ${rq.errors}` : NA}
                  <Change now={rq?.errors_flagged} before={p?.review_quality?.errors_flagged} unit="" better="up" digits={0} noise={1e9}
                    show={p?.review_quality ? `${p.review_quality.errors_flagged} / ${p.review_quality.errors}` : undefined} />
                </td>
                <td className={cx("num", rq && (rq.silent_errors ? "tone-bad" : "tone-good"))}>
                  {rq ? rq.silent_errors : NA}
                  <Change now={rq?.silent_errors} before={p?.review_quality?.silent_errors} unit="" better="down" digits={0} show={p?.review_quality ? String(p.review_quality.silent_errors) : undefined} />
                </td>
                <td className="num">
                  {secs(c.elapsed_s)}
                  <TimeChange now={c.elapsed_s} before={p?.elapsed_s} />
                </td>
                <td className="num">{ops ? per1000(ops.cost.usd, Boolean(ops.cost.estimated && ops.cost.usd)) : NA}</td>
                {run.cases.some((x) => x.trace?.url) && <td><TraceLinkView url={c.trace?.url} /></td>}
              </tr>
            );
          })}
        </tbody>
        </DeltaOnly.Provider>
        </VsName.Provider>
      </table>
    </div>
  );
}

function FieldName({ path, critical, short }: { path: string; critical?: boolean; short?: boolean }) {
  return (
    <>
      <div title={short ? path : undefined}>
        {groupOf(path)}: {labelOf(path)}
        {critical && <span className="crit">critical</span>}
      </div>
      {!short && <div className="mono small muted">{path}</div>}
    </>
  );
}

type CaseView = "mistakes" | "changed" | "page" | "all";

function CaseReport({ run, c, previous, titles, gate, ask, navSlot }: {
  run: string; c: EvalCase; previous?: EvalCase; titles: { now: string; before: string } | null; gate?: Gate;
  ask?: { what: "flagged" | "mistakes"; n: number };
  navSlot: HTMLElement | null; // the sidebar on wide screens; null draws the view tabs inline
}) {
  const silent = useMemo(() => new Set(c.review_quality?.silent_error_paths ?? []), [c]);
  // Every field a check sent for review, right or wrong: what "needs no review" counts against.
  // Only fields that are scored: a flagged path with no ground-truth entry has no row to show.
  const flagged = useMemo(() => {
    const scored = new Set(c.fields.map((f) => f.path));
    return new Set((c.ops?.review.flagged_paths ?? []).filter((p) => scored.has(p)));
  }, [c]);
  // Silent errors first (nobody would look at them), then critical fields, then form order.
  const mistakes = useMemo(() => {
    const rank = (f: FieldResult) => (silent.has(f.path) ? 0 : 2) + (f.critical ? 0 : 1);
    return c.fields.filter((f) => f.status !== "correct").map((f, i) => ({ f, i }))
      .sort((x, y) => rank(x.f) - rank(y.f) || x.i - y.i).map(({ f }) => f);
  }, [c.fields, silent]);
  const changed = useMemo(() => previous
    ? c.fields.map((f) => ({ f, before: previous.fields.find((p) => p.path === f.path) })).filter(({ f, before }) => before?.status !== f.status)
    : [], [c.fields, previous]);
  const changedPaths = useMemo(() => new Set(changed.map((x) => x.f.path)), [changed]);
  // A link may name this case's view and field; otherwise open on the mistakes.
  const fromUrl = useMemo(() => {
    const p = hashParams();
    const mine = !p.get("case") || p.get("case") === c.id;
    const v = mine ? p.get("view") : null;
    const ok = ["mistakes", "page", "all", ...(previous ? ["changed"] : [])];
    const f = mine ? p.get("field") : null;
    return { view: v && ok.includes(v) ? (v as CaseView) : null, field: f && c.fields.some((x) => x.path === f) ? f : null };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [view, setView] = useState<CaseView>(fromUrl.view ?? (mistakes.length ? "mistakes" : "all"));
  useEffect(() => {
    const ok = ["mistakes", "page", "all", ...(previous ? ["changed"] : [])];
    const sync = () => {
      const p = hashParams();
      if (p.get("case") && p.get("case") !== c.id) return; // another case's link; the parent remounts us
      const v = p.get("view");
      if (v && ok.includes(v)) setView(v as CaseView);
      const f = p.get("field");
      setFocus(f && c.fields.some((x) => x.path === f) ? f : null);
    };
    window.addEventListener("hashchange", sync);
    window.addEventListener("popstate", sync);
    return () => {
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("popstate", sync);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.id, previous]);
  const [filter, setFilter] = useState<FieldStatus[]>(STATUSES);
  const [flaggedOnly, setFlaggedOnly] = useState(() => hashParams().get("review") === "1");
  const seenAsk = useRef(ask?.n ?? 0);
  useEffect(() => {
    if (!ask?.n || ask.n === seenAsk.current) return;
    seenAsk.current = ask.n;
    if (ask.what === "mistakes") setView("mistakes");
    else {
      setView("all");
      setFilter(STATUSES);
      setFlaggedOnly(true);
    }
    // After the new view renders (a timeout, not an animation frame: those never run in a hidden tab).
    setTimeout(() => {
      const target = body.current;
      target?.scrollIntoView({ block: "start", behavior: motion() });
      target?.querySelector<HTMLElement>("tbody tr, .case-empty")?.setAttribute("tabindex", "-1");
      target?.querySelector<HTMLElement>("tbody tr, .case-empty")?.focus({ preventScroll: true });
    }, 0);
  }, [ask]);
  const [focus, setFocus] = useState<string | null>(fromUrl.field);
  useEffect(() => { writeParams({ case: c.id, view, field: focus, review: flaggedOnly && view === "all" ? "1" : null }); }, [c.id, view, focus, flaggedOnly]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [pulse, setPulse] = useState(0);
  const body = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const bySection = useMemo(() => {
    const m = new Map<string, FieldResult[]>();
    for (const f of c.fields) m.set(section(f.path), [...(m.get(section(f.path)) ?? []), f]);
    return [...m.values()];
  }, [c.fields]);
  const [hover, setHover] = useState<FieldResult | null>(null);
  useEffect(() => setHover(null), [focus]);

  // The sidebar's section outline: jump to a section in All fields, and mark the one in view.
  const outline = useMemo(() => bySection.map((fs) => ({
    name: groupOf(fs[0].path),
    wrong: fs.filter((f) => f.status !== "correct").length,
    silent: fs.filter((f) => silent.has(f.path)).length,
  })), [bySection, silent]);
  const [jump, setJump] = useState<{ name: string; n: number } | null>(null);
  const [here, setHere] = useState<string | null>(null);
  const toSection = (name: string) => {
    setFilter(STATUSES);
    setFlaggedOnly(false);
    setView("all");
    setJump((j) => ({ name, n: (j?.n ?? 0) + 1 }));
  };
  useEffect(() => {
    if (!jump || view !== "all") return;
    // After the table renders (a timeout, not an animation frame: those never run in a hidden tab).
    const t = setTimeout(() => {
      const head = body.current?.querySelector<HTMLElement>(`[data-section="${CSS.escape(jump.name)}"]`);
      head?.scrollIntoView({ block: "start", behavior: motion() });
      setHere(jump.name);
    }, 0);
    return () => clearTimeout(t);
  }, [jump, view]);
  useEffect(() => {
    if (!navSlot || view !== "all") {
      setHere(null);
      return;
    }
    const spy = () => {
      const heads = [...(body.current?.querySelectorAll<HTMLElement>("[data-section]") ?? [])];
      const line = (parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--topbar-h")) || 52) + 90;
      let current = heads[0]?.dataset.section ?? null;
      for (const h of heads) if (h.getBoundingClientRect().top <= line) current = h.dataset.section ?? current;
      setHere(current);
    };
    spy();
    window.addEventListener("scroll", spy, { passive: true });
    return () => window.removeEventListener("scroll", spy);
  }, [navSlot, view, filter, flaggedOnly]);
  const counts = STATUSES.filter((s) => c.metrics[s] > 0);

  // A field picked in the grid: show it in the current view if it is there, else in one that has it.
  const pick = (f: FieldResult) => {
    if (view === "mistakes" && f.status === "correct") setView("all");
    if (view === "changed" && !changedPaths.has(f.path)) setView(f.status === "correct" ? "all" : "mistakes");
    if (view === "all" && !filter.includes(f.status)) setFilter((fs) => [...fs, f.status]);
    if (flaggedOnly && !flagged.has(f.path)) setFlaggedOnly(false);
    setFocus(f.path);
    setCursor(f.path);
    setPulse((n) => n + 1);
  };
  const onPage = (path: string) => {
    setView("page");
    setFocus(path);
  };
  // The grid is one Tab stop; the arrow keys move through it (up and down change section).
  const gridKeys = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step: Record<string, [number, number]> = { ArrowRight: [0, 1], ArrowLeft: [0, -1], ArrowDown: [1, 0], ArrowUp: [-1, 0] };
    const d = step[e.key];
    if (!d) return;
    e.preventDefault();
    const here = cursor ?? c.fields[0]?.path;
    const r = bySection.findIndex((fs) => fs.some((f) => f.path === here));
    const col = Math.max(0, bySection[r]?.findIndex((f) => f.path === here) ?? 0);
    let target: FieldResult | undefined;
    if (d[0]) {
      const row = bySection[Math.max(0, Math.min(bySection.length - 1, r + d[0]))];
      target = row[Math.min(col, row.length - 1)];
    } else {
      const flat = bySection.flat();
      const i = flat.findIndex((f) => f.path === here);
      target = flat[Math.max(0, Math.min(flat.length - 1, i + d[1]))];
    }
    if (!target) return;
    setCursor(target.path);
    setHover(target);
    grid.current?.querySelector<HTMLButtonElement>(`[data-cell="${CSS.escape(target.path)}"]`)?.focus();
  };
  // ...then scroll to its row and flash it (table views; the page view does its own).
  useEffect(() => {
    if (!focus || !body.current || view === "page") return;
    const row = [...body.current.querySelectorAll<HTMLElement>("tr[data-path]")].find((el) => el.dataset.path === focus);
    if (!row) return;
    row.scrollIntoView({ block: "center", behavior: motion() });
    row.classList.remove("flash");
    void row.offsetWidth;
    row.classList.add("flash");
  }, [focus, pulse, view]);

  const views: { id: CaseView; label: string; count?: number }[] = [
    { id: "mistakes", label: "Mistakes", count: mistakes.length },
    ...(previous ? [{ id: "changed" as CaseView, label: "Changed", count: changed.length }] : []),
    { id: "page", label: "On the page" },
    { id: "all", label: "All fields", count: c.fields.length },
  ];
  // All fields: in form order, grouped by section (the Mistakes tab is the severity-ordered view).
  const rows = c.fields.filter((f) => filter.includes(f.status) && (!flaggedOnly || flagged.has(f.path)));
  const tabStop = cursor ?? c.fields[0]?.path;

  return (
    <section className="card case" id={`case-${c.id}`}>
      <div className="case-head">
        <div>
          <h3 className="case-title">{caseName(c.id)}</h3>
          <div className="case-meta small">
            <span className="muted">{c.input}</span>
            <span className="muted" title={gate?.full}><GateChecks c={c} g={gate} /></span>
            {c.trace?.url && <TraceLinkView url={c.trace.url} />}
          </div>
        </div>
        <div className="case-counts small">
          {STATUSES.map((s) => (
            <span key={s} className={cx("count", `status-${s}`, c.metrics[s] === 0 && "is-zero")}><b>{c.metrics[s]}</b> {s}</span>
          ))}
        </div>
      </div>

      {c.regressions.length > 0 && (
        <div className="alert subtle">
          <b>Correct in the baseline, not now:</b>
          {c.regressions.map((f) => <div key={f}>{f}</div>)}
        </div>
      )}

      {view !== "page" && <h3 className="sub-title">Field map</h3>}
      {view !== "page" && <div className="matrix" ref={grid} role="group" aria-label="Field grid. Arrow keys move between fields; Enter shows one." onKeyDown={gridKeys}>
        <div className="matrix-rows">
        {bySection.map((fields) => (
          <div key={fields[0].path} className="matrix-row">
            <div className="matrix-label">{groupOf(fields[0].path)}</div>
            <div className="matrix-cells">
              {fields.map((f) => (
                <button key={f.path} type="button" data-cell={f.path} tabIndex={f.path === tabStop ? 0 : -1}
                  className={cx("cell", `status-${f.status}`, f.critical && "is-critical", silent.has(f.path) && "is-silent",
                    changedPaths.has(f.path) && "is-changed", focus === f.path && "is-focus")}
                  aria-label={`${groupOf(f.path)}: ${labelOf(f.path) || f.path}, ${f.status}${f.critical ? ", critical" : ""}${silent.has(f.path) ? ", not flagged" : ""}${changedPaths.has(f.path) ? ", changed since B" : ""}`}
                  title={`${groupOf(f.path)}: ${labelOf(f.path)} (${f.status})`}
                  onMouseEnter={() => setHover(f)} onMouseLeave={() => setHover(null)}
                  onFocus={() => { setHover(f); setCursor(f.path); }} onBlur={() => setHover(null)} onClick={() => pick(f)} />
              ))}
            </div>
          </div>
        ))}
        </div>
        <div className="matrix-detail small" aria-live="polite">
          {(() => {
            const shown = hover ?? c.fields.find((f) => f.path === focus) ?? null;
            return shown;
          })() ? (
            <>
              <ReadoutLine f={(hover ?? c.fields.find((x) => x.path === focus))!} silent={silent} previous={previous} />
            </>
          ) : <span className="muted">Point at a field to see what was expected and what was read; click it to find it below.</span>}
        </div>
        <div className="matrix-foot small">
          <span className="legend">
            {counts.map((s) => <span key={s}><i className={cx("cell", `status-${s}`)} />{s}</span>)}
            {silent.size > 0 && <span><i className="cell status-wrong is-silent" />silent error (not flagged)</span>}
            <span><i className="cell status-correct is-critical" />critical</span>
            {changed.length > 0 && <span><i className="cell status-correct is-changed" />changed since B</span>}
          </span>
        </div>
      </div>}

      {navSlot ? createPortal(
        <>
          <div className="side-group">
            <div className="side-label" id="nav-views">Show</div>
            <div className="side-list" role="tablist" aria-labelledby="nav-views" aria-orientation="vertical" onKeyDown={tabKeys}>
              {views.map((v) => (
                <button key={v.id} role="tab" aria-selected={view === v.id} tabIndex={view === v.id ? 0 : -1}
                  className={cx("side-link", view === v.id && "is-active")} onClick={() => setView(v.id)}
                  aria-label={v.count !== undefined ? `${v.label}, ${v.count}` : v.label}>
                  <span className="side-text">{v.label}</span>
                  {v.count !== undefined && <span className="side-count">{v.count}</span>}
                </button>
              ))}
            </div>
          </div>
          <nav className="side-group" aria-label="Sections of the form">
            <div className="side-label">Sections</div>
            {outline.map((o) => (
              <button key={o.name} type="button" className={cx("side-link side-sub", here === o.name && "is-here")}
                aria-current={here === o.name ? "location" : undefined} onClick={() => toSection(o.name)}
                title={o.wrong ? `${plural(o.wrong, "mistake")}${o.silent ? `, ${o.silent} not flagged` : ""}` : "No mistakes"}>
                <span className="side-text">{o.name}</span>
                {o.wrong > 0 && <span className={cx("side-count", o.silent ? "tone-bad" : "tone-warn")}>{o.wrong}</span>}
              </button>
            ))}
          </nav>
        </>,
        navSlot,
      ) : (
        <div className="tabs case-views" role="tablist" aria-label="Fields" onKeyDown={tabKeys}>
          {views.map((v) => (
            <button key={v.id} role="tab" aria-selected={view === v.id} tabIndex={view === v.id ? 0 : -1}
              className={cx("tab", view === v.id && "is-active")} onClick={() => setView(v.id)}
              aria-label={v.count !== undefined ? `${v.label}, ${v.count}` : v.label}>
              {v.label}{v.count !== undefined && <span className="tab-count">{v.count}</span>}
            </button>
          ))}
        </div>
      )}

      {navSlot && (
        <h3 className="sub-title case-view-title">
          {views.find((v) => v.id === view)?.label}
          {views.find((v) => v.id === view)?.count !== undefined && <span className="muted"> {views.find((v) => v.id === view)?.count}</span>}
        </h3>
      )}
      <div className="case-body" ref={body}>
        {view === "mistakes" && (mistakes.length
          ? <FieldTable rows={mistakes} silent={silent} flagged={flagged} focus={focus} onPage={onPage} onSelect={setFocus} previous={previous} bTitle={titles?.before} />
          : <div className="muted small case-empty">No mistakes: every field matches ground truth.</div>)}

        {view === "changed" && (changed.length ? (
          <div className="table-scroll"><table className="table field-table">
            <thead><tr><Th tip="The form field, as section and field name.">Field</Th><Th tip="The value in the ground truth, the hand-labelled golden file for this case.">Expected</Th><Th tip="What this run read.">{titles?.now}</Th><Th tip="What the run you are comparing against read.">{titles?.before}</Th><th><span className="sr-only">Show on the page</span></th></tr></thead>
            <tbody>
              {changed.map(({ f, before }) => (
                <tr key={f.path} data-path={f.path}>
                  <td><FieldName path={f.path} critical={f.critical} short /></td>
                  <td className="mono small">{fmtValue(f.expected)}</td>
                  <td className="small">{f.status === "wrong"
                    ? <><span className="status status-wrong">wrong</span> <span className="mono"><DiffValue value={fmtValue(f.predicted)} expected={fmtValue(f.expected)} /></span></>
                    : <StatusValue status={f.status} value={f.predicted} />}</td>
                  <td className="small">{before ? <StatusValue status={before.status} value={before.predicted} /> : "—"}</td>
                  <td className="row-action"><button type="button" className="row-locate small" onClick={() => onPage(f.path)} aria-label={`Locate ${groupOf(f.path)}: ${labelOf(f.path)} on the page`} title="Locate on the page">⌖ Locate</button></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        ) : <div className="muted small case-empty">No field changed result against B.</div>)}

        {view === "page" && <CaseOnPage run={run} c={c} silent={silent} focus={focus} onFocus={setFocus} order={mistakes.map((f) => f.path)} previous={previous} />}

        {view === "all" && (
          <>
            <div className="table-tools status-filter">
              <span className="label">Show</span>
              {STATUSES.map((st) => (
                <label key={st} className="check">
                  <input type="checkbox" checked={filter.includes(st)}
                    onChange={() => setFilter((fs) => (fs.includes(st) ? fs.filter((x) => x !== st) : [...fs, st]))} />
                  {st} <span className="muted">{c.metrics[st]}</span>
                </label>
              ))}
              <label className="check">
                <input type="checkbox" checked={flaggedOnly} onChange={() => setFlaggedOnly((x) => !x)} />
                sent for review only <span className="muted">{flagged.size} in {caseName(c.id).toLowerCase()}</span>
              </label>
            </div>
            {rows.length
              ? <FieldTable rows={rows} silent={silent} flagged={flagged} focus={focus} onPage={onPage} onSelect={setFocus} grouped previous={previous} bTitle={titles?.before} />
              : <div className="muted small case-empty">No fields with the selected results.</div>}
          </>
        )}
      </div>
    </section>
  );
}

function StatusValue({ status, value }: { status: FieldStatus; value: unknown }) {
  return <>{status === "correct" ? <span className="muted small">correct</span> : <span className={cx("status", `status-${status}`)}>{status}</span>} <span className="mono">{fmtValue(value)}</span></>;
}

/** Fields against ground truth; a row opens the field on the page. */
function FieldTable({ rows, silent, flagged, focus, onPage, onSelect, grouped, previous, bTitle }: {
  rows: FieldResult[]; silent: Set<string>; flagged: Set<string>; focus: string | null; onPage: (path: string) => void;
  onSelect: (path: string) => void; grouped?: boolean; previous?: EvalCase; bTitle?: string;
}) {
  const inB = new Map((previous?.fields ?? []).map((f) => [f.path, f]));
  const review = (f: FieldResult) =>
    silent.has(f.path) ? <span className="status status-silent" title="A mistake no check flagged: nobody would be asked to look at it">silent error</span>
      : flagged.has(f.path) ? <span className="status status-flagged">flagged</span>
      : f.status === "correct" ? "" : <span className="status status-flagged">flagged</span>;
  const anyReview = rows.some((f) => f.status !== "correct" || flagged.has(f.path));
  return (
    <div className="table-scroll"><table className="table field-table">
      <thead>
        <tr>
          <Th tip="The form field, as section and field name.">Field</Th><Th tip="The value in the ground truth, the hand-labelled golden file for this case.">Expected</Th><Th tip="What this run read from the page.">Extracted</Th>
          <Th tip="Correct: matches the ground truth. Wrong: a different value. Missing: nothing read where a value is expected. Unexpected: a value read where the ground truth is empty.">Result</Th>
          {anyReview && <Th tip="Whether any check asked a person to look at this field. A silent error is a mistake no check caught.">Review</Th>}
          {previous && <Th className="b-col" tip={`The value ${bTitle ?? "the compared run (B)"} read for this field.`}>{bTitle ?? "B"}</Th>}
          <th><span className="sr-only">Show on the page</span></th>
        </tr>
      </thead>
      <tbody>
        {rows.map((f, i) => (
          <Fragment key={f.path}>
          {grouped && (i === 0 || groupOf(rows[i - 1].path) !== groupOf(f.path)) && (
            <tr className="group-row"><th colSpan={6} scope="colgroup" data-section={groupOf(f.path)}>{groupOf(f.path)}</th></tr>
          )}
          <tr data-path={f.path} onClick={(e) => { if (!(e.target as HTMLElement).closest("button")) onSelect(f.path); }}
            className={cx("selectable", focus === f.path && "is-selected", f.status === "correct" && "is-correct", silent.has(f.path) && "is-silent")}>
            <td>{grouped ? <span title={f.path}>{labelOf(f.path)}{f.critical && <span className="crit">critical</span>}</span> : <FieldName path={f.path} critical={f.critical} short />}</td>
            <td className="mono value">{fmtValue(f.expected)}</td>
            <td className="mono value">
              {f.status === "wrong" ? <DiffValue value={fmtValue(f.predicted)} expected={fmtValue(f.expected)} />
                : f.status === "correct" ? <span className="muted small">same</span> : fmtValue(f.predicted)}
            </td>
            <td>{f.status === "correct" ? <span className="muted small">correct</span> : <span className={cx("status", `status-${f.status}`)}>{f.status}</span>}</td>
            {anyReview && <td className="small nowrap">{review(f)}</td>}
            {previous && <td className="small nowrap">{inB.get(f.path) ? (inB.get(f.path)!.status === f.status && inB.get(f.path)!.predicted === f.predicted
              ? <span className="muted">same</span>
              : <StatusValue status={inB.get(f.path)!.status} value={inB.get(f.path)!.predicted} />) : "—"}</td>}
            <td className="row-action"><button type="button" className="row-locate small" onClick={() => onPage(f.path)} aria-label={`Locate ${labelOf(f.path)} on the page`}>⌖ Locate</button></td>
          </tr>
          </Fragment>
        ))}
      </tbody>
    </table></div>
  );
}

/** One case of a run drawn on its pages: the boxes the run read, coloured against ground truth,
 *  beside the results for the page being looked at. */
function CaseOnPage({ run, c, silent, focus, onFocus, order, previous }: {
  run: string; c: EvalCase; silent: Set<string>; focus: string | null; onFocus: (path: string | null) => void;
  order: string[]; previous?: EvalCase;
}) {
  const inB = useMemo(() => new Map((previous?.fields ?? []).map((f) => [f.path, f])), [previous]);
  const [data, setData] = useState<RunCase | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pageState, setPage] = useState<number | null>(null);
  const [scope, setScope] = useState<"issues" | "all">("issues");
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setData(null);
    setError(null);
    api.runCase(run, c.id).then(setData).catch((e: Error) => setError(e.message));
  }, [run, c.id]);

  const truth = useMemo(() => new Map(c.fields.map((f) => [f.path, f])), [c.fields]);
  const fields = useMemo(() => (data ? withGaps(data.report, c.fields) : []), [data, c.fields]);
  const quarantined = useMemo(
    () => new Set((data?.report.issues ?? []).filter((i) => i.code === "QUARANTINED" && i.path).map((i) => i.path!)),
    [data],
  );
  const flagged = useMemo(() => new Set(data?.report.metrics.review.flagged_paths ?? []), [data]);
  const where = useMemo(() => new Map(fields.filter((f) => f.page).map((f) => [f.path, f.page!])), [fields]);

  // Mistakes that sit on a page, in the Mistakes tab's order: what previous / next step through.
  const located = useMemo(
    () => order.map((p) => fields.find((f) => f.path === p)).filter((f): f is Field => Boolean(f?.page)),
    [fields, order],
  );
  // The page shown: the one chosen, else the picked field's, else the first with a mistake.
  const page = pageState ?? (focus ? where.get(focus) : undefined) ?? located[0]?.page ?? 1;
  const at = located.findIndex((f) => f.path === focus);
  // J and K step through mistakes from anywhere on the page while this view is open.
  const stepRef = useRef<(d: number) => void>(() => {});
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if ((e.target as HTMLElement | null)?.closest?.("input, select, textarea, [contenteditable]")) return;
      if (e.key === "j" || e.key === "k") { e.preventDefault(); stepRef.current(e.key === "j" ? 1 : -1); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const step = (d: number) => {
    if (!located.length) return;
    const next = located[at < 0 ? (d > 0 ? 0 : located.length - 1) : (at + d + located.length) % located.length];
    onFocus(next.path);
  };
  stepRef.current = step;
  // A field picked in the grid or on the page: open its page and list it.
  useEffect(() => {
    if (!focus) return;
    const p = where.get(focus);
    if (p) setPage(p);
    if (truth.get(focus)?.status === "correct" || !truth.has(focus)) setScope("all");
  }, [focus, where, truth]);
  // ...then flash its row in the list beside the page. Only the side panel scrolls, never the
  // window: when the list is stacked under the scan, moving the window would hide the box.
  useEffect(() => {
    const panel = list.current;
    if (!focus || !panel) return;
    const row = [...panel.querySelectorAll<HTMLElement>("[data-path]")].find((el) => el.dataset.path === focus);
    if (!row) return;
    if (getComputedStyle(panel).position === "sticky" && panel.scrollHeight > panel.clientHeight) {
      panel.scrollTo({ top: row.offsetTop - panel.clientHeight / 2, behavior: motion() });
    }
    row.classList.remove("flash");
    void row.offsetWidth;
    row.classList.add("flash");
  }, [focus, page, scope, data]);

  if (error)
    return (
      <div className="muted small case-page-note">
        {error.includes("did not keep")
          ? "This run was made before runs kept field positions, so it cannot be drawn on the page. Runs started now keep them."
          : error}
      </div>
    );
  if (!data) return <div className="skeleton" aria-busy="true" />;
  const current = focus ? fields.find((f) => f.path === focus) : undefined;
  const currentTruth = focus ? truth.get(focus) : undefined;

  // Rows for this page in reading order. Unread areas only when ground truth expected a value there.
  const rows = fields
    .filter((f) => f.page === page)
    .map((f) => ({ f, t: truth.get(f.path) }))
    .filter(({ f, t }) => !(f.missing && !t))
    .filter(({ t }) => scope === "all" || !t || t.status !== "correct");
  const elsewhere = c.fields.filter((t) => t.status !== "correct" && !where.has(t.path)).length;

  return (
    <div className="case-page">
      <div className="case-page-steps">
        <button type="button" onClick={() => step(-1)} disabled={!located.length}>← Previous mistake</button>
        <span className="small muted step-status" aria-live="polite">
          {located.length ? (at >= 0 ? `Mistake ${at + 1} of ${located.length}` : plural(located.length, "mistake")) : "No mistakes on the pages"}
        </span>
        <button type="button" onClick={() => step(1)} disabled={!located.length}>Next mistake →</button>
        <span className="small faint">J and K step too</span>
        {current && (
          <span className="case-page-current small">
            <b>{groupOf(current.path)}: {labelOf(current.path)}</b>{" "}
            {current.missing ? <span className="muted">nothing read</span>
              : currentTruth?.status === "wrong" ? <span className="mono"><DiffValue value={fmtValue(current.value)} expected={fmtValue(currentTruth.expected)} /></span> : <span className="mono">{fmtValue(current.value)}</span>}
            {currentTruth && currentTruth.status !== "correct" && <span className="muted">, expected <span className="mono">{fmtValue(currentTruth.expected)}</span></span>}
          </span>
        )}
      </div>
      <PageViewer pages={data.pages} page={page} onPage={setPage} src={(n) => api.documentPage(data.input, n)}
        fields={fields} selected={focus} onSelect={onFocus} quarantined={quarantined} truth={truth} />
      <div className="case-page-side" ref={list}>
        <div className="case-page-head">
          <h3>Page {page}</h3>
          <span className="segmented" role="radiogroup" aria-label="Fields to list">
            <button role="radio" aria-checked={scope === "issues"} className={cx("segment", scope === "issues" && "is-active")} onClick={() => setScope("issues")}>Not correct</button>
            <button role="radio" aria-checked={scope === "all"} className={cx("segment", scope === "all" && "is-active")} onClick={() => setScope("all")}>All</button>
          </span>
        </div>
        {rows.length ? (
          <ul className="case-page-list">
            {rows.map(({ f, t }) => (
              <li key={f.path} data-path={f.path} tabIndex={0} role="button" aria-pressed={focus === f.path}
                className={cx("case-page-row", focus === f.path && "is-selected")}
                onClick={() => onFocus(f.path)} onKeyDown={activate(() => onFocus(f.path))}>
                <div className="case-page-row-head">
                  <FieldName path={f.path} critical={t?.critical} short />
                  {!t ? <span className="muted small">no label</span> : t.status === "correct" ? <span className="muted small">correct</span> : <span className={cx("status", `status-${t.status}`)}>{t.status}</span>}
                </div>
                <div className="mono small">
                  {f.missing ? <span className="muted">missing: nothing read</span>
                    : t?.status === "missing" ? <span className="muted">read <span className="mono">{fmtValue(f.value)}</span> but not in output</span>
                    : t?.status === "wrong" ? <DiffValue value={fmtValue(f.value)} expected={fmtValue(t.expected)} /> : fmtValue(f.value)}
                </div>
                {t && t.status !== "correct" && (
                  <div className="small muted">
                    Expected <span className="mono">{fmtValue(t.expected)}</span>
                    {silent.has(f.path) ? <span className="tone-bad">. Not flagged for review</span> : flagged.has(f.path) ? ". Flagged for review" : ""}
                  </div>
                )}
                {!f.missing && (
                  <div className="small muted">Confidence {f.confidence.toFixed(2)}{quarantined.has(f.path) ? ", not in output" : ""}</div>
                )}
                {inB.get(f.path) && (
                  <div className="small muted">
                    B: <span className="mono">{fmtValue(inB.get(f.path)!.predicted)}</span> ({inB.get(f.path)!.status})
                  </div>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <div className="muted small case-page-note">{scope === "issues" ? "Every field on this page is correct." : "No fields on this page."}</div>
        )}
        {elsewhere > 0 && (
          <div className="muted small case-page-note">
            {plural(elsewhere, "mistake")} with no place on the page: nothing was located for {elsewhere === 1 ? "it" : "them"}. See the field table.
          </div>
        )}
      </div>
    </div>
  );
}

function ReadoutLine({ f, silent, previous }: { f: FieldResult; silent: Set<string>; previous?: EvalCase }) {
  const b = previous?.fields.find((x) => x.path === f.path);
  return (
    <>
      <span className={cx("status", `status-${f.status}`)}>{f.status}</span>{" "}
      {groupOf(f.path)}: {labelOf(f.path)}. Expected <b className="mono">{fmtValue(f.expected)}</b>, got{" "}
      <b className="mono">{fmtValue(f.predicted)}</b>
      {silent.has(f.path) && <span className="tone-bad">, not flagged for review</span>}
      {b && <span className="muted">. B got <span className="mono">{fmtValue(b.predicted)}</span> ({b.status})</span>}
    </>
  );
}
