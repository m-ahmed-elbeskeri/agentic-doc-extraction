import { useEffect, useState } from "react";
import { api } from "../api";
import { strategyLabel } from "../components/PipelinePicker";
import { Tag } from "../components/ui";
import type { EnvState, EnvVar, Meta } from "../types";

export function Settings({ meta, onChanged }: { meta: Meta; onChanged: () => void }) {
  const [env, setEnv] = useState<EnvState | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.env().then(setEnv).catch((e: Error) => setError(e.message));
  }, []);

  // Returns the server's objection, if any, so the row can show it beside the field.
  const save = async (name: string, value: string | null, persist: boolean): Promise<string | null> => {
    setError(null);
    try {
      setEnv(await api.setEnv(name, value, persist));
      onChanged();
      return null;
    } catch (e) {
      return (e as Error).message;
    }
  };

  const groups = env ? [...new Set(env.vars.filter((v) => !v.kind).map((v) => v.group))] : [];
  const paths = env ? env.vars.filter((v) => v.kind) : [];
  // Same order as the pipeline picker: offline, hybrid, vision model, automatic.
  const rank = { rules: 0, hybrid: 1, vlm: 2, auto: 3 } as Record<string, number>;
  const profiles = meta.profiles
    .filter((p) => !p.tracing)
    .sort((a, b) => (rank[a.strategy ?? "auto"] ?? 9) - (rank[b.strategy ?? "auto"] ?? 9) || a.name.localeCompare(b.name));

  return (
    <div className="view">
      <header className="page-head">
        <h1 className="page-title">Settings</h1>
        <p className="page-intro">API keys, folders, pipeline profiles and tracing for this server.</p>
      </header>
      {error && <div className="alert">{error}</div>}

      <section className="card">
        <div className="card-head">
          <h2>API keys and environment</h2>
          {env && (
            <span className="muted small">
              {env.editable
                ? `Paste a value into a row to save it, for this server session or also to ${env.dotenv} (git-ignored). Values are never shown in full.`
                : "Read only: the environment can be changed from the machine running the server, or with docker run -e."}
            </span>
          )}
        </div>
        {!env && !error && <div aria-busy="true"><div className="skeleton" /><div className="skeleton" /><div className="skeleton short" /></div>}
        {env &&
          groups.map((g) => (
            <div key={g} className="env-group">
              <h3>{g}</h3>
              {env.vars.filter((v) => v.group === g).map((v) => (
                <EnvRow key={v.name} v={v} editable={env.editable} onSave={save} profiles={profiles.map((p) => p.file)} />
              ))}
            </div>
          ))}
      </section>

      {env && (
        <section className="card">
          <div className="card-head">
            <h2>Folders</h2>
            <span className="muted small">
              Relative paths are relative to <span className="mono">{env.root}</span>. A change applies to the next request.
            </span>
          </div>
          {paths.map((v) => (
            <EnvRow key={v.name} v={v} editable={env.editable} onSave={save} profiles={[]} />
          ))}
        </section>
      )}

      <section className="card">
        <div className="card-head">
          <h2>Pipeline profiles</h2>
          <span className="muted small">YAML files in the configs folder. Add one to make it appear here. Tracing destinations are the tracing-*.yaml files.</span>
        </div>
        <table className="table profiles-table">
          <thead>
            <tr><th>Name</th><th>Description</th><th>Method</th><th>Model</th><th>Tracing</th><th>File</th></tr>
          </thead>
          <tbody>
            {profiles.map((p) => (
              <tr key={p.file}>
                <td>{p.name}</td>
                <td className="small muted">{p.description}</td>
                <td className="small">{strategyLabel(p.strategy)}</td>
                <td className="mono small">{p.strategy === "rules" ? "none" : p.model}</td>
                <td className="small">{p.tracing ? "on" : "off"}</td>
                <td className="mono small">{p.file}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="card">
        <div className="card-head">
          <h2>Tracing</h2>
          <Tag tone={meta.tracing.enabled ? "good" : "neutral"}>{meta.tracing.enabled ? "on by default" : "off by default"}</Tag>
        </div>
        <div className="prose small">
          <p>
            Every run can be exported as an OpenTelemetry trace: one span per agent, one per model call, with timings and
            token counts. Field values stay out of spans unless <code>tracing.capture_content</code> is set, because they
            are personal data.
          </p>
          <p>
            Choose a destination under a pipeline's <b>Settings</b>, in <b>Send traces to</b>, on the Playground or the
            Evaluate page. Runs then show a View trace link.
          </p>
          <ul>
            <li><b>Phoenix</b> (open source, local): <code>docker compose --profile tracing up -d phoenix</code>, UI at localhost:6006.</li>
            <li><b>Langfuse</b> (open source): set <code>LANGFUSE_AUTH</code> above and use the Langfuse profile.</li>
            <li><b>LangSmith</b>: set <code>LANGSMITH_API_KEY</code> above and use the LangSmith profile.</li>
          </ul>
          <p className="muted">Default endpoint: <code>{meta.tracing.endpoint}</code></p>
        </div>
      </section>
    </div>
  );
}

function EnvRow({ v, editable, onSave, profiles }: {
  v: EnvVar;
  editable: boolean;
  onSave: (name: string, value: string | null, persist: boolean) => Promise<string | null>;
  profiles: string[];
}) {
  const [value, setValue] = useState("");
  const [persist, setPersist] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const submit = async (next: string | null) => {
    if (next === "") return setStatus("Enter a value first.");
    const problem = await onSave(v.name, next, next === null ? v.source === ".env" : persist);
    if (problem) return setStatus(problem);
    setValue("");
    setStatus(next === null ? (v.kind ? "Back to the default." : "Cleared.") : persist ? "Saved to .env." : "Set for this server session.");
  };
  return (
    <div className="env-row">
      <div className="env-name">
        <div className="env-title">
          <span className="mono">{v.name}</span>
          {v.kind ? (v.set ? <Tag tone="good">changed</Tag> : <Tag>default</Tag>)
            : v.set ? <Tag tone="good">set</Tag> : <Tag>not set</Tag>}
          {v.set && !v.kind && <span className="mono small muted">{v.preview}, from {v.source === ".env" ? ".env" : "the environment"}</span>}
        </div>
        <div className="small muted">{v.help}</div>
        {/* The default needs no repeating (it is the placeholder); a changed or missing path does. */}
        {v.kind && (v.set || !v.exists) && (
          <div className="env-path small">
            {v.set && <><span className="mono">{v.effective}</span><span className="muted">, from {v.source === ".env" ? ".env" : "the environment"}</span></>}
            {!v.exists && (v.must_exist
              ? <span className="tone-bad">{v.set ? ". " : ""}Missing: <span className="mono">{v.effective}</span></span>
              : <span className="muted">{v.set ? ". " : ""}Not created yet; it will be when first used.</span>)}
          </div>
        )}
      </div>
      {editable && (
        <form className="env-edit" onSubmit={(e) => { e.preventDefault(); void submit(value); }}>
          {v.name === "AGX_CONFIG" ? (
            <select value={value} onChange={(e) => setValue(e.target.value)} aria-label={`${v.name} value`}>
              <option value="">Choose a profile</option>
              {profiles.map((f) => <option key={f} value={`configs/${f}`}>configs/{f}</option>)}
            </select>
          ) : (
            <input type={v.secret ? "password" : "text"} placeholder={v.kind ? `Default: ${v.default}` : v.set ? "Paste a new value to replace it" : v.secret ? "Paste key" : "Value"} value={value}
              onChange={(e) => { setValue(e.target.value); setStatus(null); }} autoComplete="off" aria-label={`${v.name} value`} />
          )}
          {value && (
            <label className="check small">
              <input type="checkbox" aria-label={`Also write ${v.name} to .env`} checked={persist} onChange={(e) => setPersist(e.target.checked)} /> also write to .env
            </label>
          )}
          {value && <button type="submit">Save for this session</button>}
          {v.set && <button type="button" className="link" onClick={() => void submit(null)}>{v.kind ? "Use default" : "Clear"}</button>}
          {status && <span className="small muted" role="status">{status}</span>}
        </form>
      )}
    </div>
  );
}
