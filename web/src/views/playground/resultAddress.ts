/**
 * Which result the Playground shows, and when it writes the URL. `?job=<id>` is the one record of the
 * result shown, so a link, Back and a reload all work through it.
 *
 *   the URL names                                  the page shows
 *   no job, the task's result's job, or the job    the task's result (a run started or resumed in
 *   the task is following                          this tab), or its progress while it runs
 *   any other job                                  that job as the server has it (a cached query);
 *                                                  a job still running is handed to the task
 *
 * The one write puts the task's result's job in the URL (replacing the entry), so a reload or a copied
 * link keeps it. It happens when the URL names no job (the page opened from the sidebar), and when the
 * result is new to the page and the URL is the one its run started from. A link opened mid-run is the
 * user's choice, so it stays; a run that ends while the page is away still replaces the URL it started
 * from when the page comes back by Back.
 */

export interface AddressState {
  /** The job the URL names, if any. */
  urlJob: string | null;
  /** The job the extraction task is following, while it runs. */
  following: string | null;
  /** The job that made the task's last result, and the job the URL named when that run started
   *  (undefined when not known: a run kept for a reload by an older version of the app). */
  resultId: string | null;
  resultFrom: string | null | undefined;
  /** The last result the page has dealt with (the playground store's seenResult). */
  seen: string | null;
}

export interface AddressPlan {
  /** Put this job in the URL. */
  write: string | null;
  /** Record this result as dealt with. */
  seen: string | null;
  /** The job to read from the server and show; null to show the task's result. */
  show: string | null;
}

export function planAddress(s: AddressState): AddressPlan {
  const fresh = s.resultId !== null && s.resultId !== s.seen;
  const unchanged = s.urlJob === null || s.resultFrom === undefined || s.urlJob === s.resultFrom;
  const write =
    s.resultId !== null && (s.urlJob === null || (fresh && unchanged && s.urlJob !== s.resultId)) ? s.resultId : null;
  const url = write ?? s.urlJob;
  const own = url === null || url === s.resultId || url === s.following;
  return { write, seen: fresh ? s.resultId : null, show: own ? null : url };
}
