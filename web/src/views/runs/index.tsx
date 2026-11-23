/** The Runs pages: the list of evaluation runs (filtered by dataset), or one run in detail. */
import { queries } from "@/api/queries";
import type { RunSummary } from "@/api/types";
import { useApi } from "@/api/useApi";
import { RunsTable } from "@/components/domain/RunsTable";
import { Alert } from "@/components/ui/Alert";
import { Empty } from "@/components/ui/Feedback";
import { PageHead } from "@/components/ui/PageHead";
import { useHashParams } from "@/hooks/useAddress";
import { writeParams } from "@/lib/address";
import { cx } from "@/lib/format";
import { DATASET_NAME } from "@/lib/routes";

import { RunDetail } from "./run/RunDetail";
import { runDatasets, runsOn } from "./runFilter";
import styles from "./runs.module.css";

/** One empty list for every render while the runs load, so the run page sees no change in it. */
const NO_RUNS: RunSummary[] = [];

export function RunsPage({ name }: { name: string | null }) {
  // Refetched per visit (to list CLI runs) while the held list shows, so switching runs stays steady.
  const loaded = useApi(queries.runs(), { refetchOnMount: true });
  // Null while loading, and also when the list failed: the alert says why, and no "No runs" claims the list is empty.
  const runs = loaded.data;
  const error = loaded.error;
  const params = useHashParams();
  const dataset = params.get(DATASET_NAME);
  const vs = params.get("vs");

  // Keyed by run: every view, filter and open disclosure starts fresh on another run.
  if (name) return <RunDetail key={name} name={name} vs={vs} runs={runs ?? NO_RUNS} runsError={error} />;
  const shown = runs && runsOn(runs, dataset);
  const choose = (next: string) => writeParams({ [DATASET_NAME]: next || null }, true);
  return (
    <div className="view">
      <PageHead
        title="Runs"
        intro="Every evaluation, newest first. Open one to see its mistakes, or tick two to compare."
      />
      {error && <Alert onRetry={loaded.reload}>Could not load the runs: {error}</Alert>}
      {!(error && !runs) && (
        <section className="card">
          {runs && runs.length > 0 && (
            <div className={cx(styles["runs-filter"], "table-tools")}>
              <label className="inline-field">
                <span className="label">Dataset</span>
                <select value={dataset ?? ""} onChange={(e) => choose(e.target.value)}>
                  <option value="">All datasets</option>
                  {runDatasets(runs, dataset).map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
          {shown && shown.length === 0 && runs && runs.length > 0 ? (
            <Empty title="No runs on this dataset">
              No evaluation has been run on {dataset} yet.{" "}
              <button type="button" className="link" onClick={() => choose("")}>
                Show all datasets
              </button>
            </Empty>
          ) : (
            <RunsTable runs={shown} empty="No runs yet. Start one on the Evaluate page." />
          )}
        </section>
      )}
    </div>
  );
}
