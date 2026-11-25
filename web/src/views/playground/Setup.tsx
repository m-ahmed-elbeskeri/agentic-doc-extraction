import type { Meta } from "@/api/types";
import { PipelinePicker } from "@/components/domain/PipelinePicker";
import { NoKeyHint, SetupFoot } from "@/components/domain/SetupFoot";
import { queueLabel } from "@/domain/queueLabel";

import { Dropzone } from "./Dropzone";
import type { Extraction } from "./useExtraction";

export function Setup({ meta, extraction, onRun }: { meta: Meta; extraction: Extraction; onRun: () => void }) {
  const { setup } = extraction;
  const job = extraction.task.progress;
  const { pipeline } = setup;
  // A server with no samples has nothing to extract until a PDF is dropped.
  const noDocument = !setup.file && !setup.sample;
  const hasSamples = meta.samples.length > 0;
  return (
    <section className="card setup setup-2">
      <div className="setup-col">
        <div className="label">Document</div>
        <Dropzone file={setup.file} onFile={setup.setFile} />
        {setup.file && (
          // The sample list may already show the sample wanted, so choosing it would change nothing.
          <button type="button" className="link small" onClick={() => setup.setFile(null)}>
            Remove {setup.file.name}
            {hasSamples && " and use the sample"}
          </button>
        )}
        {setup.lostFile && (
          <span className="small hint-text" role="status">
            {setup.lostFile} was chosen before the page reloaded, and the browser does not keep it: drop it again
            {hasSamples ? ", or use a sample." : "."}
          </span>
        )}
        {/* No samples on the server: an empty list to pick from would only look broken. */}
        {hasSamples && (
          <label className="inline-field">
            <span className="muted small">or use a sample</span>
            <select
              value={setup.sample}
              onChange={(e) => {
                setup.setSample(e.target.value);
                setup.setFile(null);
              }}
            >
              {meta.samples.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
        )}
      </div>

      <div className="setup-col">
        <div className="label">Pipeline</div>
        <PipelinePicker
          meta={meta}
          profile={pipeline.profile}
          onProfile={pipeline.setProfile}
          overrides={pipeline.overrides}
          onOverrides={pipeline.setOverrides}
        />
      </div>

      <SetupFoot
        label="Extract"
        running={extraction.task.running}
        progress={queueLabel(job, "Extracting")}
        elapsed={extraction.elapsed}
        disabled={pipeline.blocked || noDocument}
        onRun={onRun}
        onCancel={extraction.cancel}
        stopping={extraction.task.stopping}
      >
        <div className="small">
          {extraction.task.running ? (
            <span className="muted">A scanned PDF takes a minute or two the first time. Reruns are cached.</span>
          ) : pipeline.blocked ? (
            <NoKeyHint className="hint-text" />
          ) : noDocument ? (
            <span className="hint-text">Drop a PDF to extract: this server has no samples.</span>
          ) : (
            <span className="muted">
              {setup.file?.name ?? setup.sample} · {pipeline.name}
            </span>
          )}
        </div>
      </SetupFoot>
    </section>
  );
}
