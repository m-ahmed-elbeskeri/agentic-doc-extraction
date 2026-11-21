/** The Configuration tab: how a run was set up, and where its results are kept. */
import type { EvalResult } from "../../../api/types";
import { useFolders } from "../../../hooks/useFolders";
import { inFolder } from "../../../lib/folders";
import { strategyLabel } from "../../../lib/labels";
import styles from "./ConfigPanel.module.css";

export function ConfigPanel({ run, name, created }: { run: EvalResult; name: string; created?: string }) {
  const folders = useFolders(); // where they are now: a folder moved since the run is shown moved
  const cfg = run.config ?? {};
  const method = strategyLabel(cfg.strategy ?? run.strategy);
  const overrides = Object.entries(cfg.overrides ?? {});
  return (
    <div className="card">
      <dl className={styles["config-list"]}>
        <dt>Pipeline</dt>
        <dd>
          {cfg.name ?? method} <span className="muted">({method})</span>
          {cfg.description ? <div className="muted small">{cfg.description}</div> : null}
        </dd>
        {cfg.file && (
          <>
            <dt>Profile</dt>
            <dd className="mono">{inFolder(folders.configs_dir, cfg.file)}</dd>
          </>
        )}
        {cfg.dataset_file && (
          <>
            <dt>Dataset</dt>
            <dd>
              {run.dataset_name} <span className="mono muted">{inFolder(folders.suite_dir, cfg.dataset_file)}</span>
            </dd>
          </>
        )}
        {(cfg.provider || cfg.model) && (
          <>
            <dt>Model</dt>
            <dd>
              <span className="mono">{cfg.model ?? "none"}</span>
              {cfg.provider ? <span className="muted"> via {cfg.provider}</span> : null}
              {cfg.effort ? <span className="muted">, effort {cfg.effort}</span> : null}
            </dd>
          </>
        )}
        <dt>Settings changed</dt>
        <dd>
          {overrides.length ? (
            overrides.map(([k, v]) => (
              <div key={k} className="mono">
                {k} = {String(v)}
              </div>
            ))
          ) : (
            <span className="muted">none; the profile as it is</span>
          )}
        </dd>
        {cfg.tracing !== undefined && (
          <>
            <dt>Tracing</dt>
            <dd>{cfg.tracing ? "on" : "off"}</dd>
          </>
        )}
        {created && (
          <>
            <dt>Ran</dt>
            <dd>{created}</dd>
          </>
        )}
        <dt>Results</dt>
        <dd className="mono">{inFolder(folders.reports_dir, name)}/</dd>
      </dl>
    </div>
  );
}
