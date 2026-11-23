/**
 * What the Playground does about the result's job in the URL (`#/playground?job=<id>`): a pure decision,
 * applied by useResultAddress, whose header table lists the rules.
 *
 * What the decision remembers beyond the URL, and the tests that fail without it
 * (views/playground/PlaygroundState.test.tsx unless named otherwise):
 *
 *   kept                       where                        needed by
 *   writtenJob: the job this   memory, for the page load    "follows the address: a link or Back to another
 *   page last put in the URL   (it starts from the URL's    job's result fetches that one"; "follows a link back
 *   or adopted from it         own job)                     to a job it fetched before, once another result was
 *                                                           shown"; "opens another result with no field or agent
 *                                                           left selected, by a link and by Back"; "says which
 *                                                           job is gone, …"
 *   the jobs known gone        sessionStorage agx.goneJobs  "says which job is gone, keeps the link's URL, and
 *   (isGone)                   (for the tab)                never asks for it again in this tab" (it reloads)
 *   asked: this mount's last   a ref in useResultAddress    resultAddress.test.ts "keys a fetch by the URL's job
 *   fetch                                                   and the result held" (one fetch per job and result)
 *
 * writtenJob was once kept in sessionStorage too (agx.resultJob), for a link pasted mid-run followed
 * by a reload. No test showed a need a user would meet, so a reload now starts from the URL's job.
 */

export interface AddressState {
  /** The extraction task runs: a run never touches the URL. */
  running: boolean;
  /** The job the live URL names, if any. */
  urlJob: string | null;
  /** The job that made the result held (the task's resultId), if any. */
  heldId: string | null;
  /** The job this tab last put in the URL or adopted from a link (the store's writtenJob). */
  written: string | null;
  /** The URL's job is known gone from the server (the store's isGone). */
  gone: boolean;
  /** The last fetch this mount asked for, as askKey(job, held) made it; null before any. */
  asked: string | null;
  /** The last run's failure code ("job_gone", ...), if it failed. */
  errorCode: string | null;
}

/** Each field, when set, names the job to act on. */
export interface AddressAction {
  /** Remember this job gone, for the tab. */
  markGone?: string;
  /** Record this job as the one the URL names (store.markWritten). */
  markWritten?: string;
  /** Put this job in the URL (replacing the entry, not pushing one). */
  write?: string;
  /** Fetch this job's result (extraction.resume); record askKey(fetch, heldId) as asked. */
  fetch?: string;
}

/** One fetch per (URL job, result held) pair per mount: a key for that pair. */
export const askKey = (job: string | null, held: string | null): string => `${job}|${held}`;

export function decide(s: AddressState): AddressAction {
  const { urlJob: job, heldId: id } = s;
  if (s.running) return {};
  const action: AddressAction = {};
  const ask = askKey(job, id);
  // The fetch asked for this (job, held) failed with job_gone: the job is gone.
  const failed = job !== null && job !== id && s.asked === ask && s.errorCode === "job_gone";
  if (failed) action.markGone = job;
  const gone = s.gone || failed;
  let written = s.written;
  if (id && id === job && written !== id) {
    action.markWritten = written = id; // a link's result, adopted
  }
  // "Linked": the URL names a job other than the one this tab last wrote, and not one known gone.
  const linked = job !== null && job !== written && !gone;
  // A new result, or a held one the URL has lost (the page reopened at a plain #/playground):
  // the URL names it, so a reload or a copied link keeps it.
  if (id && (job === null || (id !== written && !linked))) return { ...action, markWritten: id, write: id };
  if (job && job !== id && !gone && s.asked !== ask) action.fetch = job;
  return action;
}
