/** One column of a run table, the shape both tables share: the run list's (runColumns) is per
 *  run, the case-by-case table's (caseColumns) per case. */

/** `f(x)`, or null for a figure not recorded. */
export const orNull = <T>(x: number | null, f: (x: number) => T): T | null => (x === null ? null : f(x));

/** A column: heading, tooltip, the value (for sorting and for the change against B), the cell
 *  text, and which way is better. */
export interface Metric<R> {
  key: string;
  label: string;
  tip: string;
  better: "up" | "down";
  value: (r: R) => number | null; // null when not recorded: sorted last, no change shown
  format: (r: R) => string | null; // null when not recorded: the cell says so
  tone?: (r: R) => string | undefined; // a class for the cell
}
