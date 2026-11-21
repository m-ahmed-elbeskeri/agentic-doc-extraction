/** Which job the Playground's URL (`#/playground?job=<id>`) means, as a pure state machine. The
 *  hook (views/playground/useResultAddress) feeds it what it sees and carries out what it says.
 *  The state is kept in the PlaygroundStore for the tab, so a remount or a reload knows whether
 *  the job in the URL was written by the app or came from a link. */
import { isRecord } from "../lib/storage";

export type ResultUrl =
  /** Nothing to do. `seen` is a job in the URL that was asked for and could not be fetched: it is
   *  not asked for again until the URL changes (or the page mounts again). */
  | { kind: "idle"; seen: string | null }
  /** The URL names the result shown. */
  | { kind: "showing"; job: string }
  /** A run is going on. `prev` is the job the URL named when it started: the previous result,
   *  still shown, or a job asked for before. The URL keeps it until the run ends. */
  | { kind: "running"; prev: string | null }
  /** A link (or Back) named this job. It is asked for once nothing runs (`asked` once it is). */
  | { kind: "following"; job: string; asked: boolean };

export interface Seen {
  named: string | null; // the job in the URL now
  running: boolean;
  resultId: string | null; // the job of the result held
  endedGone: boolean; // the last run ended because its job is no longer on the server
  gone: (job: string) => boolean; // jobs known to be no longer on the server
}

export interface Step {
  state: ResultUrl;
  write?: string; // put this job in the URL
  follow?: string; // fetch this job's result
  gone?: string; // remember that this job is no longer on the server
}

export const IDLE: ResultUrl = { kind: "idle", seen: null };

/** The state to start from when the page mounts. With nothing kept, a run already going on
 *  (a reload resumed it) is not the URL's job: the URL names the result before it. A job that
 *  could not be fetched is tried once more, unless it is known to be gone. */
export function mountState(kept: ResultUrl | null, now: Seen): ResultUrl {
  if (!kept) return now.running ? { kind: "running", prev: now.named } : IDLE;
  if (kept.kind === "idle" && kept.seen && !now.gone(kept.seen)) return IDLE;
  return kept;
}

/** A link to `job`: asked for now, or once the run ends; a job known to be gone is not asked for. */
function link(job: string, now: Seen): Step {
  if (job === now.resultId && !now.running)
    return { state: { kind: "showing", job }, write: now.named === job ? undefined : job };
  if (now.gone(job)) return { state: { kind: "idle", seen: job } };
  if (now.running) return { state: { kind: "following", job, asked: false } };
  return { state: { kind: "following", job, asked: true }, follow: job };
}

/** The result held, put in the URL (or nothing, with no result). */
function show(now: Seen): Step {
  if (!now.resultId) return { state: IDLE };
  return {
    state: { kind: "showing", job: now.resultId },
    write: now.resultId === now.named ? undefined : now.resultId,
  };
}

export function step(s: ResultUrl, now: Seen): Step {
  const { named, running, resultId } = now;
  switch (s.kind) {
    case "idle":
      if (running) return { state: { kind: "running", prev: named } };
      if (named && named !== s.seen) return link(named, now);
      if (!named && resultId) return show(now);
      return { state: s };

    case "showing":
      if (named && named !== s.job) return link(named, now);
      if (running) return { state: { kind: "running", prev: s.job } };
      // A new result (made while the page was away), or none held (a reload): fetch it again.
      if (resultId !== s.job) return resultId ? show(now) : named ? link(s.job, now) : { state: IDLE };
      if (!named) return { state: s, write: s.job };
      return { state: s };

    case "running":
      // A link opened mid-run (not the URL being cleared) is followed once the run ends.
      if (named && named !== s.prev) return link(named, now);
      if (running) return { state: s };
      // The run ended: with a new result, or without one (failed, cancelled). Then the URL keeps
      // the job it named, fetched again if its result is not the one held (after a reload).
      if (!named || (resultId && resultId !== s.prev)) return show(now);
      return link(named, now);

    case "following":
      if (named !== s.job) {
        if (named) return link(named, now);
        return running ? { state: { kind: "running", prev: null } } : show(now);
      }
      if (running) return { state: s };
      if (resultId === s.job) return { state: { kind: "showing", job: s.job } };
      if (!s.asked) return link(s.job, now);
      // Asked, and it ended without its result: not asked again.
      return { state: { kind: "idle", seen: s.job }, gone: now.endedGone ? s.job : undefined };
  }
}

/** A kept state as read back from storage. */
export function isResultUrl(v: unknown): v is ResultUrl {
  if (!isRecord(v)) return false;
  const job = (k: string) => typeof v[k] === "string";
  const jobOrNull = (k: string) => v[k] === null || job(k);
  switch (v.kind) {
    case "idle":
      return jobOrNull("seen");
    case "showing":
      return job("job");
    case "running":
      return jobOrNull("prev");
    case "following":
      return job("job") && typeof v.asked === "boolean";
    default:
      return false;
  }
}
