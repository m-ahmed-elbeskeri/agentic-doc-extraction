export const pct = (x: number, digits = 1) => `${(x * 100).toFixed(digits)}%`;

export const fmtValue = (v: unknown): string => {
  if (v === null || v === undefined) return "—";
  if (typeof v === "string") return v;
  return JSON.stringify(v);
};

export const section = (path: string) => path.split(/[.[]/)[0];

export const leaf = (path: string) => path.slice(section(path).length).replace(/^\./, "") || path;

export const humanize = (key: string) =>
  key
    .replace(/_/g, " ")
    .replace(/\b(hmrc|uk|ni|aj)\b/gi, (m) => m.toUpperCase())
    .replace(/^\w/, (c) => c.toUpperCase());

export const confidenceBand = (c: number): "high" | "mid" | "low" =>
  c >= 0.9 ? "high" : c >= 0.75 ? "mid" : "low";

export const ms = (seconds: number) =>
  seconds >= 1 ? `${seconds.toFixed(1)}s` : `${Math.max(1, Math.round(seconds * 1000))}ms`;

export const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(" ");

const SECTION_LABELS: Record<string, string> = {
  trust_registration_details: "Trust registration",
  donor_details: "Donor",
  trustee_details: "Trustee",
  beneficiary_details: "Beneficiary",
  nominated_bank_account: "Bank account",
  security_information: "Security",
  data_privacy_statement: "Consent and signatures",
};

/** "trustee_details[0].date_of_birth" -> "Trustee 1" */
export const groupOf = (path: string) => {
  const m = path.match(/^(\w+)(?:\[(\d+)\])?/);
  if (!m) return path;
  const label = SECTION_LABELS[m[1]] ?? humanize(m[1]);
  return m[2] !== undefined ? `${label} ${Number(m[2]) + 1}` : label;
};

/** "trustee_details[0].not_born_in_uk.nationality" -> "Non-UK / Nationality" */
export const labelOf = (path: string) =>
  path
    .replace(/^\w+(\[\d+\])?\.?/, "")
    .split(".")
    .filter((p) => p && p !== "security_questions")
    .map((p) =>
      p
        .replace(/^trustee_signatures\[(\d+)\]$/, (_, i) => `Signature ${Number(i) + 1}`)
        .replace(/^not_born_in_uk$/, "Non-UK")
        .replace(/^HMRC_unique_reference_number$/, "HMRC reference (URN)"),
    )
    .map((p) => (/[A-Z]/.test(p[0]) ? p : humanize(p)))
    .join(" / ");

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

export const secs = (x: number | null | undefined): string =>
  x === null || x === undefined ? "—" : x >= 100 ? `${Math.round(x)}s` : `${x.toFixed(1)}s`;

export const tokens = (n: number): string => (n >= 10000 ? `${(n / 1000).toFixed(0)}k` : n.toLocaleString());

/** Signed difference in percentage points, or null when there is nothing to compare. */
export const deltaPts = (now: number | null | undefined, before: number | null | undefined): number | null =>
  now === null || now === undefined || before === null || before === undefined || Math.abs(now - before) < 1e-9
    ? null
    : (now - before) * 100;

export const runTitle = (r: { name: string; config?: { label?: string | null } }) => r.config?.label || r.name;

const AGENT_NAMES: Record<string, string> = {
  ocr: "OCR",
  layout: "Layout",
  rules_extractor: "Rules extractor",
  ocr_refiner: "OCR re-read",
  vlm_extractor: "Vision model",
  vlm_reviewer: "Vision-model review",
  normalizer: "Normalizer",
  reconciler: "Reconciler",
  validation: "Validator",
  synthesizer: "Synthesizer",
};

/** "vlm_extractor:claude-opus-5-5" -> "Vision model (claude-opus-5-5)" */
export const agentName = (source: string) => {
  const [id, model] = source.split(":");
  const name = AGENT_NAMES[id] ?? humanize(id);
  return model ? `${name} (${model})` : name;
};

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Leaf paths of a JSON document, in the same format as the eval ("a.b[0].c"). */
export const flatten = (value: unknown, prefix = ""): [string, unknown][] => {
  if (Array.isArray(value)) return value.flatMap((v, i) => flatten(v, `${prefix}[${i}]`));
  if (value && typeof value === "object")
    return Object.entries(value).flatMap(([k, v]) => flatten(v, prefix ? `${prefix}.${k}` : k));
  return [[prefix, value]];
};

/** "full-scanned-form" -> "Full scanned form" */
export const caseName = (id: string) => humanize(id.replace(/-/g, " "));
