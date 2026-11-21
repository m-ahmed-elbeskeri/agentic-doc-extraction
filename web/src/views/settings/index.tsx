/** The Settings page: API keys and environment, folders, pipeline profiles and tracing. */
import { invalidateAll, writeQuery } from "../../api/cache";
import { api } from "../../api/client";
import { queries } from "../../api/queries";
import type { Meta } from "../../api/types";
import { useApi } from "../../api/useApi";
import { Alert } from "../../components/Alert";
import { Skeleton } from "../../components/feedback";
import { PageHead } from "../../components/PageHead";
import { Tag } from "../../components/Tag";
import { cx } from "../../lib/format";
import { strategyRank } from "../../lib/labels";
import { EnvRow } from "./EnvRow";
import { DestinationsTable, ProfilesTable } from "./ProfileTables";
import styles from "./settings.module.css";

export function Settings({ meta }: { meta: Meta }) {
  const loaded = useApi(queries.env());
  const env = loaded.data;
  const error = loaded.error;

  // A refusal throws: the row shows the server's objection beside the field.
  const save = async (name: string, value: string | null, persist: boolean): Promise<void> => {
    // The answer is the new environment: shown at once, until the reload below replaces it.
    writeQuery(queries.env(), await api.setEnv(name, value, persist));
    // A variable can change anything the server answers: the API key in meta, the folders that
    // hold runs and datasets. Every answer held loads again (those on screen at once).
    invalidateAll();
  };

  const groups = env ? [...new Set(env.vars.filter((v) => !v.kind).map((v) => v.group))] : [];
  const paths = env ? env.vars.filter((v) => v.kind) : [];
  // What the tracing destinations read, as the server lists and explains them (server/env.py).
  const tracingKeys = env ? env.vars.filter((v) => v.group === "Tracing") : [];
  // Same order as the pipeline picker: offline, hybrid, vision model, automatic. Profiles that
  // switch tracing on are destinations, listed under Tracing.
  const profiles = meta.profiles
    .filter((p) => !p.tracing)
    .sort((a, b) => strategyRank(a.strategy) - strategyRank(b.strategy) || a.name.localeCompare(b.name));
  const destinations = meta.profiles.filter((p) => p.tracing);

  return (
    <div className="view">
      <PageHead title="Settings" intro="API keys, folders, pipeline profiles and tracing for this server." />
      {error && <Alert onRetry={loaded.reload}>{error}</Alert>}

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
        {!env && !error && <Skeleton />}
        {env &&
          groups.map((g) => (
            <div key={g} className={styles["env-group"]}>
              <h3>{g}</h3>
              {env.vars
                .filter((v) => v.group === g)
                .map((v) => (
                  <EnvRow
                    key={v.name}
                    v={v}
                    editable={env.editable}
                    dotenv={env.dotenv}
                    onSave={save}
                    profiles={profiles.map((p) => p.file)}
                  />
                ))}
            </div>
          ))}
      </section>

      {env && (
        <section className="card">
          <div className="card-head">
            <h2>Folders</h2>
            <span className="muted small">
              Relative paths are relative to <span className="mono">{env.root}</span>. A change applies to the next
              request.
            </span>
          </div>
          {paths.map((v) => (
            <EnvRow key={v.name} v={v} editable={env.editable} dotenv={env.dotenv} onSave={save} profiles={[]} />
          ))}
        </section>
      )}

      <section className="card">
        <div className="card-head">
          <h2>Pipeline profiles</h2>
          <span className="muted small">
            YAML files in the configs folder. Add one to make it appear here. Tracing destinations (the tracing-*.yaml
            files) are listed under Tracing.
          </span>
        </div>
        <ProfilesTable profiles={profiles} />
      </section>

      <section className="card">
        <div className="card-head">
          <h2>Tracing</h2>
          <Tag tone={meta.tracing.enabled ? "good" : "neutral"}>
            {meta.tracing.enabled ? "on by default" : "off by default"}
          </Tag>
        </div>
        <div className={cx(styles["prose"], "small")}>
          <p>
            Every run can be exported as an OpenTelemetry trace: one span per agent, one per model call, with timings
            and token counts. Field values stay out of spans unless <code>tracing.capture_content</code> is set, because
            they are personal data.
          </p>
          <p>
            Choose a destination under a pipeline's <b>Settings</b>, in <b>Send traces to</b>, on the Playground or the
            Evaluate page. Runs then show a View trace link.
          </p>
          <p>
            Each destination below is a profile in the configs folder, whose file says at its head how to set up what it
            sends to (a local collector, or a service's keys).
            {tracingKeys.length > 0 && " The keys they read are set above:"}
          </p>
          {tracingKeys.length > 0 && (
            <ul>
              {tracingKeys.map((v) => (
                <li key={v.name}>
                  <code>{v.name}</code>: {v.help}
                </li>
              ))}
            </ul>
          )}
          <p className="muted">
            Default endpoint: <code>{meta.tracing.endpoint}</code>
          </p>
        </div>
        {destinations.length > 0 && <DestinationsTable destinations={destinations} />}
      </section>
    </div>
  );
}
