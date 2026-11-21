/** Generic formatting: numbers, money, time, values and class names. The app's domain names
 *  (sections, agents, strategies) are in lib/labels.ts. */

/** Confidence bands for read values: at or above `high` is trusted, below `mid` is weak.
 *  Matches the pipeline's default review threshold scale. */
export const CONFIDENCE = { high: 0.9, mid: 0.75 } as const;

export const pct = (x: number, digits = 1) => `${(x * 100).toFixed(digits)}%`;

export const fmtValue = (v: unknown): string => {
  if (v === null || v === undefined) return "—";
  if (typeof v === "string") return v;
  return JSON.stringify(v);
};

/** "date_of_birth" -> "Date of birth". Words in `acronyms` (a form's, from /api/meta) are written
 *  in capitals: with ["uk"], "born_in_uk" -> "Born in UK". */
export const humanize = (key: string, acronyms: readonly string[] = []) => {
  const caps = new Set(acronyms.map((a) => a.toLowerCase()));
  return key
    .replace(/_/g, " ")
    .replace(/\b\w+\b/g, (w) => (caps.has(w.toLowerCase()) ? w.toUpperCase() : w))
    .replace(/^\w/, (c) => c.toUpperCase());
};

export const confidenceBand = (c: number): "high" | "mid" | "low" =>
  c >= CONFIDENCE.high ? "high" : c >= CONFIDENCE.mid ? "mid" : "low";

export const ms = (seconds: number) =>
  seconds >= 1 ? `${seconds.toFixed(1)}s` : `${Math.max(1, Math.round(seconds * 1000))}ms`;

export const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(" ");

export const usd = (x: number | null | undefined): string => {
  if (x === null || x === undefined) return "unpriced";
  if (x === 0) return "$0";
  if (x < 0.0001) return "<$0.0001";
  return x < 1 ? `$${x.toFixed(4)}` : `$${x.toFixed(2)}`;
};

/** Cost of 1,000 documents at a per-document cost: "$12.30", "$0.55", "≈$218". */
export const per1000 = (perDoc: number | null | undefined, estimated = false): string => {
  if (perDoc === null || perDoc === undefined) return "unpriced";
  if (perDoc === 0) return "$0";
  const x = perDoc * 1000;
  // One rule: whole dollars from $100, cents below, "<$0.01" for less than a cent.
  const text = x >= 100 ? `$${Math.round(x).toLocaleString()}` : x >= 0.01 ? `$${x.toFixed(2)}` : "<$0.01";
  return `${estimated ? "≈" : ""}${text}`;
};

/** A run's cost spread over its documents (null while unpriced). */
export const perDoc = (total: number | null, docs: number): number | null =>
  total === null ? null : total / Math.max(1, docs);

export const secs = (x: number | null | undefined): string =>
  x === null || x === undefined ? "—" : x >= 100 ? `${Math.round(x)}s` : `${x.toFixed(1)}s`;

export const tokens = (n: number): string => (n >= 10000 ? `${(n / 1000).toFixed(0)}k` : n.toLocaleString());

export const runTitle = (r: { name: string; config?: { label?: string | null } }) => r.config?.label || r.name;

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** A server timestamp for display: "2026-03-01T14:05:09" -> "2026-03-01 14:05:09". `minutes`
 *  drops the seconds; `short` drops the year too ("03-01 14:05"), for a crowded option list. */
export const fmtDate = (iso: string, form: "full" | "minutes" | "short" = "full"): string => {
  const s = iso.replace("T", " ");
  return form === "full" ? s : form === "minutes" ? s.slice(0, 16) : s.slice(5, 16);
};

/** Leaf paths of a JSON document, in the same format as the eval ("a.b[0].c"). */
export const flatten = (value: unknown, prefix = ""): [string, unknown][] => {
  if (Array.isArray(value)) return value.flatMap((v, i) => flatten(v, `${prefix}[${i}]`));
  if (value && typeof value === "object")
    return Object.entries(value).flatMap(([k, v]) => flatten(v, prefix ? `${prefix}.${k}` : k));
  return [[prefix, value]];
};

/** What went wrong, for an alert: an Error's message, else the thrown value as text (an object
 *  as its JSON, which says more than "[object Object]"). */
export const messageOf = (e: unknown): string => {
  if (e instanceof Error) return e.message || "request failed";
  if (typeof e === "string") return e || "request failed";
  if (typeof e === "number" || typeof e === "boolean" || typeof e === "bigint") return String(e);
  return (e === null || e === undefined ? undefined : JSON.stringify(e)) ?? "request failed";
};
