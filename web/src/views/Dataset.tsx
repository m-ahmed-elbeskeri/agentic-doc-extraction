import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { JsonView } from "../components/JsonView";
import { Empty, Tag } from "../components/ui";
import { caseName, cx, flatten, fmtValue, groupOf, labelOf, pct, plural } from "../format";
import type { Dataset as DatasetT, DatasetDetail, DatasetInfo, PoolCase } from "../types";

const href = (file?: string) => (file ? `#/dataset/${encodeURIComponent(file)}` : "#/dataset");
const go = (to: string) => { window.location.hash = to; };

/** #/dataset: every dataset; #/dataset/<file>: one of them; #/dataset/new: make one. */
export function Dataset({ name }: { name: string | null }) {
  if (name === "new") return <DatasetForm key="new" />;
  if (name) return <DatasetView key={name} file={name} />;
  return <DatasetList />;
}

function DatasetList() {
  const [list, setList] = useState<DatasetInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api.datasets().then(setList).catch((e: Error) => setError(e.message)); }, []);

  return (
    <div className="view">
      <header className="page-head row-head">
        <div>
          <h1 className="page-title">Datasets</h1>
          <p className="page-intro">Hand-labelled cases that evaluations are scored against. Each dataset is a suite file in evals/.</p>
        </div>
        <a className="button primary-link" href="#/dataset/new">New dataset</a>
      </header>
      {error && <div className="alert">{error}</div>}
      <section className="card">
        {list === null ? (
          <div aria-busy="true"><div className="skeleton" /><div className="skeleton" /></div>
        ) : list.length === 0 ? (
          <Empty title="No datasets">Create one from the cases already labelled.</Empty>
        ) : (
          <div className="table-scroll">
            <table className="table datasets-table">
              <thead>
                <tr>
                  <th>Dataset</th><th>Description</th><th className="num">Cases</th><th className="num">Pages</th>
                  <th className="num">Labelled fields</th><th>Updated</th>
                </tr>
              </thead>
              <tbody>
                {list.map((d) => (
                  <tr key={d.file} className="clickable" onClick={() => go(href(d.file))}>
                    <td>
                      <a href={href(d.file)} onClick={(e) => e.stopPropagation()}>{d.name}</a>
                      {d.default && <> <Tag>default</Tag></>}
                      <div className="mono small muted">evals/{d.file}</div>
                    </td>
                    <td className="small">{d.description || <span className="muted">No description</span>}</td>
                    <td className="num">{d.cases}</td>
                    <td className="num">{d.pages}</td>
                    <td className="num">{d.fields}</td>
                    <td className="small muted nowrap">{d.modified.replace("T", " ").slice(0, 16)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function DatasetView({ file }: { file: string }) {
  const [info, setInfo] = useState<DatasetInfo | null>(null);
  const [dataset, setDataset] = useState<DatasetT | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [detail, setDetail] = useState<DatasetDetail | null>(null);
  const [page, setPage] = useState(1);
  const [allNotes, setAllNotes] = useState(false);
  const [loadedImg, setLoadedImg] = useState<string | null>(null);

  const load = () => {
    api.datasets().then((ds) => setInfo(ds.find((d) => d.file === file) ?? null)).catch(() => undefined);
    api.dataset(file).then((d) => {
      setDataset(d);
      setOpen((o) => (o && d.cases.some((c) => c.id === o) ? o : d.cases[0]?.id ?? null));
    }).catch((e: Error) => setError(e.message));
  };
  useEffect(load, [file]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (open) api.datasetCase(open, file).then((d) => { setDetail(d); setPage(1); });
    else setDetail(null);
  }, [open, file]);

  const remove = async () => {
    try {
      await api.deleteDataset(file);
      go(href());
    } catch (e) {
      setError((e as Error).message);
      setConfirmDelete(false);
    }
  };

  const back = <a href={href()} className="crumb">← All datasets</a>;
  if (error && !dataset) return <div className="view">{back}<div className="alert">{error}</div></div>;
  if (!dataset)
    return (
      <div className="view" aria-busy="true">
        {back}
        <h1 className="page-title">Dataset</h1>
        <section className="card"><div className="skeleton" /><div className="skeleton" /><div className="skeleton short" /></section>
      </div>
    );
  if (editing)
    return (
      <DatasetForm initial={dataset} onDone={(saved) => { setEditing(false); if (saved) load(); }} />
    );

  const current = dataset.cases.find((c) => c.id === open);
  const choose = (id: string) => { setPage(1); setOpen(id); };
  const notes = Object.entries(detail?.annotations ?? {});
  const shownNotes = allNotes ? notes : notes.filter(([, a]) => a.page === page);
  const totalFields = dataset.cases.reduce((n, c) => n + c.fields, 0);

  return (
    <div className="view">
      {back}
      <header className="page-head row-head">
        <div>
          <div className="run-head">
            <h1 className="page-title">{dataset.name}</h1>
            {info?.default && <Tag>default</Tag>}
          </div>
          {dataset.description && <p className="page-intro">{dataset.description}</p>}
          <div className="run-facts">
            <span className="mono">evals/{file}</span>
            <span>{plural(dataset.cases.length, "case")}</span>
            {info && <span>{plural(info.pages, "page")}</span>}
            <span>{plural(totalFields, "labelled field")}</span>
            <span>{plural(dataset.critical_fields.length, "critical-field pattern")}</span>
          </div>
        </div>
        <div className="row gap">
          <a className="button" href={`#/evaluate?ds=${encodeURIComponent(file)}`}>Evaluate on it</a>
          <button onClick={() => setEditing(true)}>Edit</button>
          {!info?.default && <button className="danger-outline" onClick={() => setConfirmDelete(true)}>Delete</button>}
        </div>
      </header>
      {confirmDelete && (
        <div className="alert confirm" role="alertdialog" aria-label="Delete this dataset?">
          <span>
            Delete <b>{dataset.name}</b>? This removes <span className="mono">evals/{file}</span>. The cases&apos; PDFs and
            golden labels stay, since other datasets may use them. This can&apos;t be undone from the app.
          </span>
          <span className="row gap">
            <button className="danger" onClick={remove}>Delete dataset</button>
            <button onClick={() => setConfirmDelete(false)}>Cancel</button>
          </span>
        </div>
      )}
      {error && <div className="alert">{error}</div>}

      <section className="card">
        <div className="card-head">
          <h2>Cases</h2>
          <span className="muted small">Pick one to see its pages and labels</span>
        </div>
        {dataset.cases.length === 0 ? (
          <Empty title="No cases yet">Edit the dataset to add cases.</Empty>
        ) : (
          <div className="table-scroll"><table className="table">
            <thead>
              <tr>
                <th>Case</th><th>Description</th><th className="num">Pages</th><th className="num">Fields</th>
                <th>Offline gate</th><th>Tags</th>
              </tr>
            </thead>
            <tbody>
              {dataset.cases.map((c) => {
                const gate = c.thresholds.rules;
                return (
                  <tr key={c.id} className={cx("clickable", open === c.id && "is-selected")} tabIndex={0}
                    aria-selected={open === c.id} onClick={() => choose(c.id)}
                    onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); choose(c.id); } }}>
                    <td className="mono small">{c.id}</td>
                    <td className="small">{c.description}</td>
                    <td className="num">{c.pages}</td>
                    <td className="num">{c.fields}</td>
                    <td className="small">{gate ? `F1 at least ${pct(gate.min_f1, 0)}` : "—"}</td>
                    <td className="small muted">{c.tags.join(", ")}</td>
                  </tr>
                );
              })}
            </tbody>
          </table></div>
        )}
        {dataset.critical_fields.length > 0 && (
          <details className="critical-patterns">
            <summary className="small">Critical fields ({dataset.critical_fields.length} patterns)</summary>
            <div className="mono small muted">{dataset.critical_fields.join("  ")}</div>
          </details>
        )}
      </section>

      {detail && current && (
        <section className="card">
          <div className="card-head">
            <h2>{caseName(current.id)}</h2>
            <span className="muted small"><span className="mono">{current.id}</span>, {current.input}</span>
          </div>
          <div className="dataset-detail">
            <div>
              <div className="pager">
                <span className="label">Page</span>
                {Array.from({ length: current.pages }, (_, i) => i + 1).map((n) => (
                  <button key={n} className={cx("page-btn", page === n && "is-active")} aria-label={`Page ${n}`}
                    aria-current={page === n ? "page" : undefined} onClick={() => setPage(n)}>{n}</button>
                ))}
              </div>
              <img key={`${current.input}-${page}`} className={cx("dataset-page", loadedImg !== `${current.input}-${page}` && "is-loading")}
                src={api.documentPage(current.input, page)} alt={`${current.input}, page ${page}`}
                onLoad={() => setLoadedImg(`${current.input}-${page}`)} />
            </div>
            <div>
              {notes.length > 0 && (
                <>
                  <div className="row between">
                    <h3>Labelling notes</h3>
                    <label className="check small">
                      <input type="checkbox" aria-label="Show labelling notes for all pages" checked={allNotes} onChange={(e) => setAllNotes(e.target.checked)} /> all pages
                    </label>
                  </div>
                  <div className="annotations">
                    {shownNotes.length === 0 && <div className="annotation muted small">No notes for page {page}.</div>}
                    {shownNotes.map(([path, a]) => (
                      <button key={path} className="annotation" onClick={() => typeof a.page === "number" && setPage(a.page)}>
                        <span className="annotation-head">
                          <span>{groupOf(path)}: {labelOf(path)}</span>
                          <span className="muted small">page {String(a.page ?? "?")}</span>
                        </span>
                        <span className="small">{a.evidence}</span>
                      </button>
                    ))}
                  </div>
                </>
              )}
              <h3>Golden values</h3>
              <div className="table-scroll"><table className="table">
                <thead><tr><th>Field</th><th>Value</th></tr></thead>
                <tbody>
                  {flatten(detail.document).filter(([, v]) => v !== null).map(([path, v]) => (
                    <tr key={path}>
                      <td><div>{groupOf(path)}: {labelOf(path)}</div><div className="mono small muted" title={path}>{path}</div></td>
                      <td className="mono small">{fmtValue(v)}</td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
              <details className="raw-json">
                <summary className="small">Raw JSON</summary>
                <JsonView value={detail.document} />
              </details>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);

/** Create a dataset (no `initial`) or edit one: name, description, critical fields, which cases. */
function DatasetForm({ initial, onDone }: { initial?: DatasetT; onDone?: (saved: boolean) => void }) {
  const editing = Boolean(initial);
  const [pool, setPool] = useState<PoolCase[] | null>(null);
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [critical, setCritical] = useState<string | null>(initial ? initial.critical_fields.join("\n") : null);
  const [cases, setCases] = useState<string[]>(initial?.cases.map((c) => c.id) ?? []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.datasetCases().then(setPool).catch((e: Error) => setError(e.message));
    // A new dataset starts from the default dataset's critical-field patterns.
    if (!initial)
      api.dataset().then((d) => setCritical((c) => c ?? d.critical_fields.join("\n"))).catch(() => setCritical((c) => c ?? ""));
  }, [initial]);

  const chosen = useMemo(() => (pool ?? []).filter((c) => cases.includes(c.id)), [pool, cases]);
  const toggle = (id: string) => setCases((cs) => (cs.includes(id) ? cs.filter((x) => x !== id) : [...cs, id]));
  const file = editing ? initial!.file : `${slug(name) || "new-dataset"}.yaml`;
  const cancel = () => (onDone ? onDone(false) : go(href()));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setError("Give the dataset a name.");
    setSaving(true);
    setError(null);
    const body = {
      name: name.trim(),
      description: description.trim(),
      critical_fields: (critical ?? "").split("\n").map((s) => s.trim()).filter(Boolean),
      cases,
    };
    try {
      const saved = editing ? await api.editDataset(initial!.file, body) : await api.createDataset(body);
      if (onDone) onDone(true);
      else go(href(saved.file));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="view">
      <a href={editing ? href(initial!.file) : href()} className="crumb" onClick={(e) => { e.preventDefault(); cancel(); }}>
        ← {editing ? initial!.name : "All datasets"}
      </a>
      <header className="page-head">
        <h1 className="page-title">{editing ? `Edit ${initial!.name}` : "New dataset"}</h1>
        <p className="page-intro">
          {editing ? "Changes are written to the suite file; its comments are kept." : "A dataset is a list of labelled cases plus the fields that count as critical."}
        </p>
      </header>
      <form className="card dataset-form" onSubmit={save}>
        <div className="form-grid">
          <label className="stack-field">
            <span className="label">Name</span>
            <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Scanned forms only" required />
            <span className="muted small">Saved as <span className="mono">evals/{file}</span></span>
          </label>
          <label className="stack-field">
            <span className="label">Description</span>
            <input type="text" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What it's for" />
          </label>
        </div>

        <fieldset className="stack-field">
          <legend className="label">Cases <span className="muted">{chosen.length} chosen, {plural(chosen.reduce((n, c) => n + c.pages, 0), "page")}</span></legend>
          {pool === null ? <div className="skeleton" /> : pool.length === 0 ? (
            <span className="muted small">No labelled cases yet. Add one from the Playground.</span>
          ) : (
            <div className="case-picks">
              {pool.map((c) => (
                <label key={c.id} className={cx("case-pick", cases.includes(c.id) && "is-on")}>
                  <input type="checkbox" aria-label={`Include ${c.id}`} checked={cases.includes(c.id)} onChange={() => toggle(c.id)} />
                  <span className="case-pick-body">
                    <span className="mono">{c.id}</span>
                    <span className="muted small">{c.description || c.input}</span>
                    <span className="faint small">{plural(c.pages, "page")}, {plural(c.fields, "field")} · in {c.datasets.join(", ")}</span>
                  </span>
                </label>
              ))}
            </div>
          )}
        </fieldset>

        <label className="stack-field">
          <span className="label">Critical fields</span>
          <textarea rows={6} className="mono" value={critical ?? ""} onChange={(e) => setCritical(e.target.value)}
            placeholder={"*.surname\nnominated_bank_account.*"} />
          <span className="muted small">One pattern per line over field paths; <span className="mono">*</span> matches within one part of a path. Critical-field accuracy is scored over these.</span>
        </label>

        {error && <div className="alert">{error}</div>}
        <div className="setup-foot form-foot">
          <button type="button" onClick={cancel}>Cancel</button>
          <button type="submit" className="primary" disabled={saving}>{saving ? "Saving" : editing ? "Save changes" : "Create dataset"}</button>
        </div>
      </form>
    </div>
  );
}
