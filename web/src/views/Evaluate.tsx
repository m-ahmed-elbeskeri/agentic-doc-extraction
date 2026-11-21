import { useEffect, useState } from "react";
import { api } from "../api";
import { DatasetPicker, useDataset } from "../components/DatasetPicker";
import { PipelinePicker } from "../components/PipelinePicker";
import { Spinner } from "../components/ui";
import { plural, secs, usd } from "../format";
import type { Dataset, Meta, RunSummary, TunableValues } from "../types";
import { RunsTable } from "./Runs";

export function Evaluate({ meta, onOpenRun }: { meta: Meta; onOpenRun: (name: string) => void }) {
  const ds = useDataset();
  const [dataset, setDataset] = useState<Dataset | null>(null);
  const [runs, setRuns] = useState<RunSummary[] | null>(null);
  const [cases, setCases] = useState<string[]>([]);
  const [profile, setProfile] = useState("offline.yaml");
  const [overrides, setOverrides] = useState<TunableValues>({});
  const [label, setLabel] = useState("");
  const [running, setRunning] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const blocked = meta.profiles.find((p) => p.file === profile)?.ready === false;
  // An estimate before launching: the most recent run of the same profile with no setting changes.
  // Same pipeline, same dataset, no setting changes.
  const estimate = (runs ?? []).find((r) => r.config?.file === profile && (!dataset || (r.suite ?? dataset.name) === dataset.name) && !Object.keys(r.config?.overrides ?? {}).length && r.elapsed_s);

  useEffect(() => {
    api.runs().then(setRuns).catch(() => setRuns([]));
  }, []);
  // A different dataset has different cases: load it and tick all of them.
  useEffect(() => {
    if (!ds.file) return;
    setDataset(null);
    api.dataset(ds.file).then((d) => {
      setDataset(d);
      setCases(d.cases.map((c) => c.id));
    }).catch((e: Error) => setError(e.message));
  }, [ds.file]);

  useEffect(() => {
    if (!running) return;
    const start = Date.now();
    const t = setInterval(() => setElapsed(Math.round((Date.now() - start) / 1000)), 500);
    return () => clearInterval(t);
  }, [running]);

  const run = async () => {
    setRunning(true);
    setElapsed(0);
    setError(null);
    try {
      const res = await api.evaluate({ suite: ds.file, cases, profile, overrides, label: label.trim() || undefined });
      onOpenRun(res.name);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRunning(false);
    }
  };

  const toggle = (id: string) => setCases((cs) => (cs.includes(id) ? cs.filter((x) => x !== id) : [...cs, id]));

  return (
    <div className="view">
      <header className="page-head">
        <h1 className="page-title">Evaluate</h1>
        <p className="page-intro">Score a pipeline against a dataset's hand-labelled cases.</p>
      </header>

      <section className="card setup setup-2">
        <div className="setup-col">
          <DatasetPicker list={ds.list} file={ds.file} onChoose={ds.choose} />
          <div className="label">Cases</div>
          <div className="checks">
            {!dataset && <><div className="skeleton" /><div className="skeleton" /></>}
            {dataset?.cases.map((c) => (
              <label key={c.id} className="check">
                <input type="checkbox" aria-label={`Include ${c.id}`} checked={cases.includes(c.id)} onChange={() => toggle(c.id)} />
                <span className="mono">{c.id}</span>
                <span className="muted small">{plural(c.pages, "page")}, {plural(c.fields, "field")}</span>
              </label>
            ))}
          </div>
          <a className="small" href={ds.file ? `#/dataset/${encodeURIComponent(ds.file)}` : "#/dataset"}>View this dataset</a>
          <label className="stack-field">
            <span className="label">Run label</span>
            <input type="text" placeholder="optional, e.g. lower threshold" value={label}
              onChange={(e) => setLabel(e.target.value)} />
          </label>
        </div>
        <div className="setup-col">
          <div className="label">Pipeline</div>
          <PipelinePicker meta={meta} profile={profile} onProfile={setProfile} overrides={overrides} onOverrides={setOverrides} />
        </div>
        <div className="setup-foot">
          <span className="muted small">
            {dataset ? `${dataset.name}: ` : ""}{plural(cases.length, "case")} · {meta.profiles.find((p) => p.file === profile)?.name ?? profile}
            {estimate ? <> · last run of this pipeline took {secs(estimate.elapsed_s)} and cost {usd(estimate.usd)}</> : <> · no earlier run of this pipeline to estimate time and cost from</>}
          </span>
          {blocked && (
            <span className="small hint-text">This pipeline calls a model and no API key is set for it. <a href="#/settings">Add one in Settings</a>.</span>
          )}
          <button className="primary" onClick={run} disabled={running || !cases.length || blocked} aria-busy={running}>
            {running ? <><Spinner /> Running, {elapsed}s</> : "Run evaluation"}
          </button>
        </div>
      </section>
      {error && <div className="alert">{error}</div>}

      <section className="card">
        <div className="card-head">
          <h2>Recent runs</h2>
          <a className="small" href="#/runs">All runs</a>
        </div>
        <RunsTable runs={runs && runs.slice(0, 3)} empty="Run an evaluation above to see it here." compact />
      </section>
    </div>
  );
}
