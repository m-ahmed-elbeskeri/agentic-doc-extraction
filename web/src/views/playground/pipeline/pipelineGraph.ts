/** The agent pipeline as a graph: where each agent is drawn, the edges between them and the
 *  path each strategy takes. PipelineDiagram draws it; pipelineState.ts says what is lit. */
import type { ProfilePlan, Strategy } from "../../../api/types";
import type { AgentKey } from "../../../lib/labels";
import { AGENT_NAMES } from "../../../lib/labels";

/** Every agent drawn, by its pipeline id (named in AGENT_NAMES), plus the document in and out.
 *  The OCR re-reader is experimental and not part of any pipeline drawn here. */
export type AgentId = "input" | "output" | Exclude<AgentKey, "ocr_refiner">;

export interface NodeDef {
  x: number;
  y: number;
  title?: string; // the document nodes only; agents go by their AGENT_NAMES
  sub: string;
  kind: "io" | "agent" | "vlm";
  about?: string; // the document nodes only; an agent's role comes from the profile's plan
}

export const W = 132;
export const H = 58;
const ROW = 171;

export const AGENTS: Record<AgentId, NodeDef> = {
  input: {
    x: 16,
    y: ROW,
    title: "PDF",
    sub: "scan or digital",
    kind: "io",
    about: "The application form: scanned pages or a digital PDF.",
  },
  ocr: {
    x: 166,
    y: ROW,
    sub: "text layer or OCR",
    kind: "agent",
  },
  layout: {
    x: 316,
    y: ROW,
    sub: "section routing",
    kind: "agent",
  },
  rules_extractor: {
    x: 466,
    y: 62,
    sub: "labels, ticks, ink",
    kind: "agent",
  },
  vlm_extractor: {
    x: 466,
    y: 280,
    sub: "per section, parallel",
    kind: "vlm",
  },
  normalizer: {
    x: 616,
    y: ROW,
    sub: "formats, OCR repair",
    kind: "agent",
  },
  reconciler: {
    x: 766,
    y: ROW,
    sub: "cross-field names",
    kind: "agent",
  },
  ocr_cross_check: {
    x: 841,
    y: 62,
    sub: "second OCR read",
    kind: "agent",
  },
  validation: {
    x: 916,
    y: ROW,
    sub: "schema and rules",
    kind: "agent",
  },
  vlm_reviewer: {
    x: 916,
    y: 300,
    sub: "flagged crops only",
    kind: "vlm",
  },
  vlm_escalation: {
    x: 1066,
    y: 300,
    sub: "stronger model, unsure only",
    kind: "vlm",
  },
  synthesizer: {
    x: 1066,
    y: ROW,
    sub: "schema-ordered",
    kind: "agent",
  },
  output: {
    x: 1216,
    y: ROW,
    title: "JSON",
    sub: "+ run report",
    kind: "io",
    about: "Schema-valid output plus a report with provenance, issues and the full agent trace.",
  },
};

export const titleOf = (id: AgentId): string =>
  id === "input" || id === "output" ? (AGENTS[id].title ?? id) : AGENT_NAMES[id];

export interface EdgeDef {
  from: AgentId;
  to: AgentId;
  kind: "main" | "vlm" | "loop" | "bypass";
}

export const EDGES: EdgeDef[] = [
  { from: "input", to: "ocr", kind: "main" },
  { from: "ocr", to: "layout", kind: "main" },
  { from: "layout", to: "rules_extractor", kind: "main" },
  { from: "layout", to: "vlm_extractor", kind: "vlm" },
  { from: "rules_extractor", to: "normalizer", kind: "main" },
  { from: "vlm_extractor", to: "normalizer", kind: "vlm" },
  { from: "normalizer", to: "reconciler", kind: "main" },
  { from: "reconciler", to: "validation", kind: "main" },
  { from: "normalizer", to: "validation", kind: "bypass" },
  { from: "validation", to: "synthesizer", kind: "main" },
  { from: "synthesizer", to: "output", kind: "main" },
  { from: "validation", to: "vlm_reviewer", kind: "loop" },
  { from: "vlm_reviewer", to: "normalizer", kind: "loop" },
  { from: "vlm_reviewer", to: "vlm_escalation", kind: "loop" },
  { from: "reconciler", to: "ocr_cross_check", kind: "loop" },
  { from: "ocr_cross_check", to: "validation", kind: "loop" },
  { from: "vlm_escalation", to: "normalizer", kind: "loop" },
];

/** A profile's plan as the diagram draws it: the agents in the order the server runs them
 *  (between the document in and out), the review that runs only when a field needs it, and each
 *  agent's role. A step the graph has no node for is not drawn (the plan test catches that). */
export interface AgentPlan {
  path: AgentId[];
  conditional: ReadonlySet<AgentId>;
  roles: ReadonlyMap<AgentId, string>;
  /** Agents the plan names that the graph has no place for (a server newer than this app): drawn
   *  as plain nodes in a row of their own, named and with their role, rather than left out. */
  others: { name: string; role: string }[];
}

/** Whether the graph has a node for an agent named in a plan or a run's messages. */
export const isDrawn = (name: string): name is AgentId =>
  Object.hasOwn(AGENTS, name) && name !== "input" && name !== "output";

export const NO_PLAN: AgentPlan = { path: [], conditional: new Set(), roles: new Map(), others: [] };

export function agentPlan(plan: ProfilePlan | undefined): AgentPlan {
  if (!plan) return NO_PLAN;
  const path: AgentId[] = ["input"];
  const conditional = new Set<AgentId>();
  const roles = new Map<AgentId, string>();
  const others: AgentPlan["others"] = [];
  for (const part of ["steps", "review", "recheck", "final"] as const)
    for (const step of plan[part]) {
      if (!isDrawn(step.name)) {
        if (!others.some((o) => o.name === step.name)) others.push({ name: step.name, role: step.role });
        continue;
      }
      if (!path.includes(step.name)) path.push(step.name);
      if (part === "review") conditional.add(step.name);
      if (!roles.has(step.name)) roles.set(step.name, step.role);
    }
  path.push("output");
  return { path, conditional, roles, others };
}

/** The view box with room below for `extra` rows of plain nodes. */
export function viewBoxWith(box: string, extra: number): string {
  if (!extra) return box;
  const [x, y, w, h] = box.split(" ").map(Number) as [number, number, number, number];
  return `${x} ${y} ${w} ${h + extra * (H + 24)}`;
}

/** Where the plan's `n`th agent the graph has no place for is drawn, below the graph. */
export function otherAt(box: string, n: number): { x: number; y: number } {
  const [, y, , h] = box.split(" ").map(Number) as [number, number, number, number];
  const perRow = 8;
  return { x: 16 + (n % perRow) * (W + 18), y: y + h + 12 + Math.floor(n / perRow) * (H + 24) };
}

/** The lanes' names, drawn only where there is more than one lane (hybrid and automatic): above
 *  the offline extractor, below the vision-model one, and below the review loop. */
export const LANE_LABELS: { x: number; y: number; text: string }[] = [
  { x: AGENTS.rules_extractor.x, y: 44, text: "Offline path" },
  { x: AGENTS.vlm_extractor.x, y: 372, text: "Vision-model path" },
  { x: AGENTS.validation.x, y: 390, text: "Review loop" },
];

// Crop to the lanes a strategy uses, so an offline run is not mostly empty lanes.
export const VIEWBOX: Record<Strategy, string> = {
  rules: "0 28 1364 242", // the main row plus the cross-check lane above it
  vlm: "0 150 1364 120",
  hybrid: "0 28 1364 404",
  auto: "0 28 1364 404",
};

/** Single-path strategies draw their extractor on the main row: a straight line of agents. */
export function place(id: AgentId, strategy: Strategy): NodeDef {
  const n = AGENTS[id];
  const single = (strategy === "rules" && id === "rules_extractor") || (strategy === "vlm" && id === "vlm_extractor");
  return single ? { ...n, y: ROW } : n;
}

export function edgePath(e: EdgeDef, strategy: Strategy): string {
  const a = place(e.from, strategy);
  const b = place(e.to, strategy);
  if (e.kind === "bypass" && strategy !== "vlm") {
    const x1 = a.x + W / 2;
    const x2 = b.x + W / 2;
    return `M ${x1} ${a.y} C ${x1} ${a.y - 70}, ${x2} ${b.y - 70}, ${x2} ${b.y}`;
  }
  if (e.from === "validation" && e.to === "vlm_reviewer") {
    return `M ${a.x + W / 2} ${a.y + H} L ${b.x + W / 2} ${b.y}`;
  }
  if (e.to === "ocr_cross_check") {
    const sx = a.x + W / 2;
    const tx = b.x + W / 2;
    return `M ${sx} ${a.y} C ${sx} ${a.y - 28}, ${tx - 40} ${b.y + H + 24}, ${tx - 40} ${b.y + H}`;
  }
  if (e.from === "ocr_cross_check") {
    const sx = a.x + W / 2 + 40;
    const tx = b.x + W / 2;
    return `M ${sx} ${a.y + H} C ${sx} ${a.y + H + 24}, ${tx} ${b.y - 28}, ${tx} ${b.y}`;
  }
  if (e.from === "vlm_reviewer" && e.to === "vlm_escalation") {
    return `M ${a.x + W} ${a.y + H / 2} L ${b.x} ${b.y + H / 2}`;
  }
  if (e.from === "vlm_escalation") {
    const sx = a.x + W / 2;
    const sy = a.y + H;
    const tx = b.x + W / 2;
    const ty = b.y + H;
    return `M ${sx} ${sy} C ${sx} ${sy + 34}, ${tx} ${ty + 150}, ${tx} ${ty}`;
  }
  if (e.from === "vlm_reviewer") {
    const sx = a.x;
    const sy = a.y + H / 2;
    const tx = b.x + W / 2;
    const ty = b.y + H;
    return `M ${sx} ${sy} C ${sx - 140} ${sy}, ${tx} ${ty + 90}, ${tx} ${ty}`;
  }
  const sx = a.x + W;
  const sy = a.y + H / 2;
  const tx = b.x;
  const ty = b.y + H / 2;
  const mid = (sx + tx) / 2;
  return `M ${sx} ${sy} C ${mid} ${sy}, ${mid} ${ty}, ${tx} ${ty}`;
}
