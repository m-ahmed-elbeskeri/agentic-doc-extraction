/** The Configuration tab: how a run was set up, and where its results are kept. */
import { useState } from "react";

import type { EvalResult } from "@/api/types";
import { LiveNote } from "@/components/ui/LiveNote";
import { runStrategyLabel } from "@/domain/labels";
import { inFolder } from "@/domain/metaLookups";
import { provenanceLine, shortHash } from "@/domain/provenance";
import { useFolders } from "@/hooks/useFolders";

import styles from "./ConfigPanel.module.css";

export function ConfigPanel({ run, name, created }: { run: EvalResult; name: string; created?: string }) {
  const folders = useFolders(); // where they are now: a folder moved since the run is shown moved
  const cfg = run.config ?? {};
  const method = runStrategyLabel(run);
  const overrides = Object.entries(cfg.overrides ?? {});
  const provenance = provenanceLine(run);
  return (
    <div className="card">
      {/* Where the run came from, when the server recorded it: nothing for an older run. */}
      {provenance && <p className="small muted">{provenance}</p>}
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
        {run.settings_sha && (
          <>
            <dt>Settings hash</dt>
            <dd>
              <Hash value={run.settings_sha} what="settings hash" />
            </dd>
          </>
        )}
        {run.suite_sha && (
          <>
            <dt>Dataset hash</dt>
            <dd>
              <Hash value={run.suite_sha} what="dataset hash" />
            </dd>
          </>
        )}
      </dl>
    </div>
  );
}

/** A hash cut to 12 characters to read; the whole of it is its title and what Copy puts on the clipboard. */
function Hash({ value, what }: { value: string; what: string }) {
  const [copied, setCopied] = useState<boolean | null>(null);
  const clipboard = typeof navigator === "undefined" ? undefined : (navigator.clipboard as Clipboard | undefined);
  const copy = () =>
    clipboard?.writeText(value).then(
      () => setCopied(true),
      () => setCopied(false),
    );
  return (
    <>
      <span className="mono" title={value}>
        {shortHash(value)}
      </span>
      {clipboard && (
        <>
          {" "}
          <button type="button" className="link small" onClick={() => void copy()} aria-label={`Copy the ${what}`}>
            Copy
          </button>
        </>
      )}
      <LiveNote show={copied !== null} as="span">
        {copied ? " Copied" : " Could not copy"}
      </LiveNote>
    </>
  );
}
