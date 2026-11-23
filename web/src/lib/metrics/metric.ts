/** The column shape both run tables share: per run (runColumns) or per case (caseColumns). */

export const orNull = <T>(x: number | null, f: (x: number) => T): T | null => (x === null ? null : f(x));

/** `value` is for sorting and the change against B; `format` is the cell text. */
export interface Metric<R> {
  key: string;
  label: string;
  tip: string;
  better: "up" | "down";
  value: (r: R) => number | null; // null when not recorded: sorted last, no change shown
  format: (r: R) => string | null; // null when not recorded: the cell says so
  sub?: (r: R) => string | null; // a smaller line under the figure, when there is more to say
  tone?: (r: R) => string | undefined; // a class for the cell
}
