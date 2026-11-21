import type { JobStatus } from "../api/types";

/** A whole number of seconds as a run counts them: "40s", "2m 05s", "1h 02m". */
export function duration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const pad = (n: number) => String(n).padStart(2, "0");
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${pad(s % 60)}s`;
  return `${Math.floor(s / 3600)}h ${pad(Math.floor(s / 60) % 60)}m`;
}

/** A run button's words while its job runs: its place in the queue while it waits ("Queued, 2
 *  ahead, 5s"), else `doing` ("Extracting, 2m 05s"), timed from the start. */
export function queueLabel(job: JobStatus | null, elapsed: number, doing: string): string {
  if (job?.status === "queued") return `Queued${job.position ? `, ${job.position} ahead` : ""}, ${duration(elapsed)}`;
  return `${doing}, ${duration(elapsed)}`;
}
