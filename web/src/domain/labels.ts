/** Display names for form sections and fields (/api/meta `template`, via useLabels), agents, strategies, runs. */
import type { Issue, Strategy } from "@/api/types";
import { humanize } from "@/lib/format";

/** The app's name: the sidebar's brand and the browser tab title's suffix ("Runs · Agentic Extractor"). */
export const APP_NAME = "Agentic Extractor";

/** The form's naming from /api/meta; a "" label hides that path part. Without it, keys are humanized. */
export interface Vocabulary {
  groups?: Record<string, string>;
  labels?: Record<string, string>;
  acronyms?: string[];
}

/** "trustee_details[0].date_of_birth" -> the record's template name ("Trustee 1"), else "Trustee details 1". */
const groupName = ({ groups = {}, acronyms }: Vocabulary, path: string): string => {
  const [whole, key, index] = path.match(/^(\w+)(?:\[(\d+)\])?/) ?? [];
  if (!whole || !key) return path;
  const record = index === undefined ? undefined : groups[whole];
  if (record) return record;
  const label = groups[key] ?? humanize(key, acronyms);
  return index === undefined ? label : `${label} ${Number(index) + 1}`;
};

/** A path part's label, else its key humanized, counting from 1: "trustee_signatures[0]" -> "Signature 1". */
const partName = ({ labels = {}, acronyms }: Vocabulary, part: string): string => {
  const [, key = part, index] = part.match(/^(\w+)\[(\d+)\]$/) ?? [];
  const name = labels[key] ?? humanize(key, acronyms);
  return name && index !== undefined ? `${name} ${Number(index) + 1}` : name;
};

/** "trustee_details[0].not_born_in_uk.nationality" -> "Not born in uk / Nationality", or the form's labels. */
const fieldName = (vocabulary: Vocabulary, path: string): string =>
  path
    .replace(/^\w+(\[\d+\])?\.?/, "")
    .split(".")
    .filter(Boolean)
    .map((p) => partName(vocabulary, p))
    .filter(Boolean)
    .join(" / ");

/** What a check is called beside a field: its severity, or for a few codes what it is about. */
const CHECK_NAMES: Record<string, string> = {
  LOW_CONFIDENCE: "low confidence",
  // A critical value mixing look-alike letters and digits (O and 0, l and 1): a person must read it.
  GLYPH_AMBIGUOUS: "look-alike characters",
  // A model reading that came back without its confidence for the section: it cannot be trusted as sure.
  CONFIDENCE_MISSING: "no confidence given",
};
export const severityLabel = (issue: Pick<Issue, "code" | "severity">): string =>
  CHECK_NAMES[issue.code] ?? issue.severity;

/** Field naming: `groupOf` (section or record), `labelOf` (within it), `fieldTitle` ("Donor: Surname"). */
export interface Labels {
  groupOf: (path: string) => string;
  labelOf: (path: string) => string;
  fieldTitle: (path: string) => string;
}

export const makeLabels = (vocabulary: Vocabulary = {}): Labels => ({
  groupOf: (path) => groupName(vocabulary, path),
  labelOf: (path) => fieldName(vocabulary, path),
  // A bare section path names no field, so the path stands in for the label.
  fieldTitle: (path) => `${groupName(vocabulary, path)}: ${fieldName(vocabulary, path) || path}`,
});

/** "full-scanned-form" -> "Full scanned form" */
export const caseName = (id: string) => humanize(id.replace(/-/g, " "));

export const AGENT_NAMES = {
  ocr: "OCR",
  layout: "Layout",
  rules_extractor: "Rules extractor",
  ocr_refiner: "OCR re-read",
  ocr_cross_check: "Cross-check",
  vlm_extractor: "VLM extractor",
  vlm_reviewer: "VLM reviewer",
  vlm_escalation: "Escalation",
  normalizer: "Normalizer",
  reconciler: "Reconciler",
  validation: "Validator",
  synthesizer: "Synthesizer",
} as const;

export type AgentKey = keyof typeof AGENT_NAMES;

/** "vlm_extractor:claude-opus-5-5" -> "VLM extractor (claude-opus-5-5)" */
export const agentName = (source: string) => {
  const [id = source, model] = source.split(":");
  const name = Object.hasOwn(AGENT_NAMES, id) ? AGENT_NAMES[id as AgentKey] : humanize(id);
  return model ? `${name} (${model})` : name;
};

/** Strategy names and picker headings; key order is display order. */
const STRATEGY: Record<Strategy, { name: string; group: string }> = {
  rules: { name: "Offline", group: "Offline" },
  hybrid: { name: "Hybrid", group: "Hybrid: offline, then a model rechecks" },
  vlm: { name: "Vision model", group: "Vision model reads everything" },
  auto: { name: "Auto (hybrid if a key is set)", group: "Automatic" },
};

/** A Record over Strategy: a new strategy fails to compile until named here. */
export const STRATEGY_ORDER = Object.keys(STRATEGY) as Strategy[];

const isStrategy = (s: string): s is Strategy => (STRATEGY_ORDER as string[]).includes(s);

export const strategyLabel = (s?: string | null): string => (s ? (isStrategy(s) ? STRATEGY[s].name : s) : "—");

export const strategyGroup = (s: Strategy): string => STRATEGY[s].group;

/** A run's strategy name: the one its config records, else the run's own. */
export const runStrategyLabel = (run: { strategy?: string | null; config?: { strategy?: string | null } | null }) =>
  strategyLabel(run.config?.strategy ?? run.strategy);

/** Unknown strategies sort last. */
export const strategyRank = (s?: string | null): number => {
  const i = (STRATEGY_ORDER as string[]).indexOf(s ?? "auto");
  return i < 0 ? STRATEGY_ORDER.length : i;
};

export const runTitle = (r: { name: string; config?: { label?: string | null } }) => r.config?.label || r.name;
