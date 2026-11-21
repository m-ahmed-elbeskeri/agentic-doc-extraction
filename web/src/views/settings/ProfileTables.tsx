/** The Settings page's lists of profiles: the pipelines, and the tracing destinations. */
import type { ProfileInfo } from "../../api/types";
import { cx } from "../../lib/format";
import { strategyLabel } from "../../lib/labels";
import styles from "./ProfileTables.module.css";

/** The pipeline profiles, in picker order: name, what it does, how, with which model, its file. */
export function ProfilesTable({ profiles }: { profiles: ProfileInfo[] }) {
  return (
    <table className={cx(styles["profiles-table"], "table")}>
      <thead>
        <tr>
          <th>Name</th>
          <th>Description</th>
          <th>Method</th>
          <th>Model</th>
          <th>File</th>
        </tr>
      </thead>
      <tbody>
        {profiles.map((p) => (
          <tr key={p.file}>
            <td>{p.name}</td>
            <td className="small muted">{p.description}</td>
            <td className="small">{strategyLabel(p.strategy)}</td>
            <td className="mono small">{p.strategy === "rules" ? "none" : p.model}</td>
            <td className="mono small">{p.file}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The tracing destinations: the profiles that switch tracing on, named by where they send. */
export function DestinationsTable({ destinations }: { destinations: ProfileInfo[] }) {
  return (
    <table className={cx(styles["profiles-table"], "table")}>
      <thead>
        <tr>
          <th>Destination</th>
          <th>Description</th>
          <th>File</th>
        </tr>
      </thead>
      <tbody>
        {destinations.map((p) => (
          <tr key={p.file}>
            <td>{p.name.replace(/^Tracing to /, "")}</td>
            <td className="small muted">{p.description}</td>
            <td className="mono small">{p.file}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
