/** The names shown for the form's sections and fields, the pipeline's agents and its strategies.
 *  The form's names come from /api/meta (its `template`), so they reach components through
 *  `makeLabels` and `useLabels()` (hooks/useLabels.tsx). Generic formatting is in lib/format.ts. */
import type { Issue, Strategy } from "../api/types";
import { humanize } from "./format";

/** What /api/meta says about the form's names: each output section's or record's name
 *  (`groups`), the path parts it names otherwise than their key (`labels`; "" leaves a part out),
 *  and the words it writes in capitals (`acronyms`). Without them, keys are put into words. */
export interface Vocabulary {
  groups?: Record<string, string>;
  labels?: Record<string, string>;
  acronyms?: string[];
}

/** "trustee_details[0].date_of_birth" -> the template's name for that record ("Trustee 1"); without
 *  one, the section's name and the record's number ("Trustee details 1"). */
const groupName = ({ groups = {}, acronyms }: Vocabulary, path: string): string => {
  const [whole, key, index] = path.match(/^(\w+)(?:\[(\d+)\])?/) ?? [];
  if (!whole || !key) return path;
  const record = index === undefined ? undefined : groups[whole];
  if (record) return record;
  const label = groups[key] ?? humanize(key, acronyms);
  return index === undefined ? label : `${label} ${Number(index) + 1}`;
};

/** One part of a field's path: the form's name for it, else its key in words. A record's number
 *  counts from 1: "trustee_signatures[0]" -> "Signature 1", given the label "Signature". */
const partName = ({ labels = {}, acronyms }: Vocabulary, part: string): string => {
  const [, key = part, index] = part.match(/^(\w+)\[(\d+)\]$/) ?? [];
  const name = labels[key] ?? humanize(key, acronyms);
  return name && index !== undefined ? `${name} ${Number(index) + 1}` : name;
};

/** "trustee_details[0].not_born_in_uk.nationality" -> "Not born in uk / Nationality", or the
 *  form's names for those parts ("Non-UK / Nationality"). */
const fieldName = (vocabulary: Vocabulary, path: string): string =>
  path
    .replace(/^\w+(\[\d+\])?\.?/, "")
    .split(".")
    .filter(Boolean)
    .map((p) => partName(vocabulary, p))
    .filter(Boolean)
    .join(" / ");

/** What a check is called next to a field: its severity, or "low confidence" for that check. */
export const severityLabel = (issue: Pick<Issue, "code" | "severity">): string =>
  issue.code === "LOW_CONFIDENCE" ? "low confidence" : issue.severity;

/** The names a page gives fields: the section or record a field is in (`groupOf`), the field
 *  within it (`labelOf`), and both as one title, "Donor: Surname" (`fieldTitle`). From
 *  `useLabels()` in components; pure code takes one as a parameter. */
export interface Labels {
  groupOf: (path: string) => string;
  labelOf: (path: string) => string;
  fieldTitle: (path: string) => string;
}

/** Labels in a form's vocabulary (/api/meta's `template`); none: the generic fallbacks. */
export const makeLabels = (vocabulary: Vocabulary = {}): Labels => ({
  groupOf: (path) => groupName(vocabulary, path),
  labelOf: (path) => fieldName(vocabulary, path),
  // A path that is a section alone names no field in it: its path stands in for the label.
  fieldTitle: (path) => `${groupName(vocabulary, path)}: ${fieldName(vocabulary, path) || path}`,
});

/** "full-scanned-form" -> "Full scanned form" */
export const caseName = (id: string) => humanize(id.replace(/-/g, " "));

/** Every agent's name in the app, by its id in the pipeline (PipelineDiagram draws all but the
 *  experimental OCR re-reader). */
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

/** Each strategy's short name, and the heading its profiles go under in the pipeline picker.
 *  The order of the keys is the order the app lists strategies in. */
const STRATEGY: Record<Strategy, { name: string; group: string }> = {
  rules: { name: "Offline", group: "Offline" },
  hybrid: { name: "Hybrid", group: "Hybrid: offline, then a model rechecks" },
  vlm: { name: "Vision model", group: "Vision model reads everything" },
  auto: { name: "Auto (hybrid if a key is set)", group: "Automatic" },
};

/** Offline, hybrid, vision model, automatic. A Record over `Strategy`, so a new strategy in
 *  types.ts fails to compile until it is named and placed here. */
export const STRATEGY_ORDER = Object.keys(STRATEGY) as Strategy[];

const isStrategy = (s: string): s is Strategy => (STRATEGY_ORDER as string[]).includes(s);

/** "Hybrid" for "hybrid": the name a pipeline strategy goes by in the app. */
export const strategyLabel = (s?: string | null): string => (s ? (isStrategy(s) ? STRATEGY[s].name : s) : "—");

/** The pipeline picker's heading for a strategy's profiles. */
export const strategyGroup = (s: Strategy): string => STRATEGY[s].group;

/** Where a strategy sits in STRATEGY_ORDER (unknown ones last). */
export const strategyRank = (s?: string | null): number => {
  const i = (STRATEGY_ORDER as string[]).indexOf(s ?? "auto");
  return i < 0 ? STRATEGY_ORDER.length : i;
};
