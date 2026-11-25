/** Generic formatting; domain names (sections, agents, strategies) are in domain/labels.ts. */

export const pct = (x: number, digits = 1) => `${(x * 100).toFixed(digits)}%`;

export const fmtValue = (v: unknown): string => {
  if (v === null || v === undefined) return "—";
  if (typeof v === "string") return v;
  return JSON.stringify(v);
};

/** "date_of_birth" -> "Date of birth"; `acronyms` are capitalized: with ["uk"], "born_in_uk" -> "Born in UK". */
export const humanize = (key: string, acronyms: readonly string[] = []) => {
  const caps = new Set(acronyms.map((a) => a.toLowerCase()));
  return key
    .replace(/_/g, " ")
    .replace(/\b\w+\b/g, (w) => (caps.has(w.toLowerCase()) ? w.toUpperCase() : w))
    .replace(/^\w/, (c) => c.toUpperCase());
};

/** A whole number of seconds as a run counts them: "40s", "2m 05s", "1h 02m". */
export function duration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const pad = (n: number) => String(n).padStart(2, "0");
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${pad(s % 60)}s`;
  return `${Math.floor(s / 3600)}h ${pad(Math.floor(s / 60) % 60)}m`;
}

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

/** Cost per document; null while unpriced. */
export const perDoc = (total: number | null, docs: number): number | null =>
  total === null ? null : total / Math.max(1, docs);

export const secs = (x: number | null | undefined): string =>
  x === null || x === undefined ? "—" : x >= 100 ? `${Math.round(x)}s` : `${x.toFixed(1)}s`;

export const tokens = (n: number): string => (n >= 10000 ? `${(n / 1000).toFixed(0)}k` : n.toLocaleString());

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** "2026-03-01T14:05:09" -> "2026-03-01 14:05:09"; `minutes` drops seconds, `short` also the year ("03-01 14:05"). */
/** A UTC time from the server ("2026-11-25T09:30:00", with or without its zone) in the reader's own
 *  time zone and words: "25 Nov 2026, 10:30". */
export const fmtLocalTime = (utcIso: string): string => {
  const at = new Date(/(Z|[+-]\d\d:?\d\d)$/.test(utcIso) ? utcIso : `${utcIso}Z`);
  return Number.isNaN(at.getTime())
    ? utcIso
    : at.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
};

export const fmtDate = (iso: string, form: "full" | "minutes" | "short" = "full"): string => {
  const s = iso.replace("T", " ");
  return form === "full" ? s : form === "minutes" ? s.slice(0, 16) : s.slice(5, 16);
};
