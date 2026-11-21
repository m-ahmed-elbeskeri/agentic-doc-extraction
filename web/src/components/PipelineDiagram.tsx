import { useMemo, useState } from "react";
import { cx, ms } from "../format";
import type { Strategy, TraceMessage } from "../types";

export type AgentId =
  | "input"
  | "ocr"
  | "layout"
  | "rules_extractor"
  | "vlm_extractor"
  | "normalizer"
  | "reconciler"
  | "ocr_cross_check"
  | "validation"
  | "vlm_reviewer"
  | "vlm_escalation"
  | "synthesizer"
  | "output";

interface NodeDef {
  x: number;
  y: number;
  title: string;
  sub: string;
  kind: "io" | "agent" | "vlm";
  about: string;
}

const W = 132;
const H = 58;
const ROW = 171;

export const AGENTS: Record<AgentId, NodeDef> = {
  input: { x: 16, y: ROW, title: "PDF", sub: "scan or digital", kind: "io", about: "The application form: scanned pages or a digital PDF." },
  ocr: { x: 166, y: ROW, title: "OCR", sub: "text layer or OCR", kind: "agent", about: "Renders every page. Digital pages use the PDF text layer; scanned pages go through RapidOCR in parallel, cached on disk." },
  layout: { x: 316, y: ROW, title: "Layout", sub: "section routing", kind: "agent", about: "Finds the printed section anchors and routes each region of each page to a form section, carrying sections across page breaks." },
  rules_extractor: { x: 466, y: 62, title: "Rules extractor", sub: "labels, ticks, ink", kind: "agent", about: "Template-driven. Locates each printed label, reads the answer zone relative to it, measures tick-box and signature ink, and finds the un-struck title option with a pen-ink mask." },
  vlm_extractor: { x: 466, y: 280, title: "VLM extractor", sub: "per section, parallel", kind: "vlm", about: "One structured-output request per form section, fanned out in parallel: page images, OCR hints and the section schema." },
  normalizer: { x: 616, y: ROW, title: "Normalizer", sub: "formats, OCR repair", kind: "agent", about: "Canonical formats plus positional OCR repair (NINO, dates, postcodes, sort codes). Every repair is logged and lowers confidence." },
  reconciler: { x: 766, y: ROW, title: "Reconciler", sub: "cross-field names", kind: "agent", about: "People appear several times on a form. A name token that is unique and one edit away from a token other fields agree on is repaired, with evidence." },
  ocr_cross_check: { x: 841, y: 62, title: "Cross-check", sub: "second OCR read", kind: "agent", about: "Optional (ocr.cross_check): re-reads each handwritten answer from its own crop and flags the field for review where the two reads disagree. It never changes a value, only doubts it, so confident misreads still reach a reviewer." },
  validation: { x: 916, y: ROW, title: "Validator", sub: "schema and rules", kind: "agent", about: "JSON-Schema contract, Pydantic domain model and business rules. Doubtful fields are queued for the reviewer." },
  vlm_reviewer: { x: 916, y: 300, title: "VLM reviewer", sub: "flagged crops only", kind: "vlm", about: "Hybrid mode only: looks at tight crops of just the flagged fields and returns corrections, then validation runs again." },
  vlm_escalation: { x: 1066, y: 300, title: "Escalation", sub: "stronger model, unsure only", kind: "vlm", about: "Review cascade only (vlm.escalate_model): re-reads the answers the reviewer gave with low confidence, using a stronger model that sees what the reviewer saw. Its answers stand." },
  synthesizer: { x: 1066, y: ROW, title: "Synthesizer", sub: "schema-ordered", kind: "agent", about: "Assembles the final document in schema order, prunes blank records and keeps meaningful nulls." },
  output: { x: 1216, y: ROW, title: "JSON", sub: "+ run report", kind: "io", about: "Schema-valid output plus a report with provenance, issues and the full agent trace." },
};

interface EdgeDef {
  from: AgentId;
  to: AgentId;
  kind: "main" | "vlm" | "loop" | "bypass";
}

const EDGES: EdgeDef[] = [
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

const PATHS: Record<Strategy, AgentId[]> = {
  rules: ["input", "ocr", "layout", "rules_extractor", "normalizer", "reconciler", "validation", "synthesizer", "output"],
  hybrid: ["input", "ocr", "layout", "rules_extractor", "normalizer", "reconciler", "validation", "vlm_reviewer", "vlm_escalation", "synthesizer", "output"],
  auto: ["input", "ocr", "layout", "rules_extractor", "normalizer", "reconciler", "validation", "vlm_reviewer", "vlm_escalation", "synthesizer", "output"],
  vlm: ["input", "ocr", "layout", "vlm_extractor", "normalizer", "validation", "synthesizer", "output"],
};

// Crop to the lanes a strategy uses, so an offline run is not mostly empty lanes.
const VIEWBOX: Record<Strategy, string> = {
  rules: "0 150 1364 120",
  vlm: "0 150 1364 120",
  hybrid: "0 28 1364 404",
  auto: "0 28 1364 404",
};

/** Single-path strategies draw their extractor on the main row: a straight line of agents. */
function place(id: AgentId, strategy: Strategy): NodeDef {
  const n = AGENTS[id];
  const single = (strategy === "rules" && id === "rules_extractor") || (strategy === "vlm" && id === "vlm_extractor");
  return single ? { ...n, y: ROW } : n;
}

function edgePath(e: EdgeDef, strategy: Strategy): string {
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

interface Props {
  strategy: Strategy;
  trace?: TraceMessage[];
  timings?: Record<string, number>;
  running?: boolean;
  runKey?: string;
  onSelect?: (agent: AgentId | null) => void;
  selected?: AgentId | null;
}

export function PipelineDiagram({ strategy, trace, timings, running, runKey, onSelect, selected }: Props) {
  const [hover, setHover] = useState<AgentId | null>(null);

  const order = useMemo(() => {
    const seen: AgentId[] = [];
    if (!trace?.length) return seen;
    seen.push("input");
    for (const m of trace) {
      const id = m.sender as AgentId;
      if (id in AGENTS && !seen.includes(id)) seen.push(id);
    }
    seen.push("output");
    return seen;
  }, [trace]);

  const visited = new Set(order);
  const planned = new Set(PATHS[strategy]);
  const hasRun = order.length > 0;
  const reviewerUsed = visited.has("vlm_reviewer");

  const nodeState = (id: AgentId) => {
    if (running) return planned.has(id) ? "running" : "skipped";
    if (hasRun) return visited.has(id) ? "done" : "skipped";
    if ((id === "vlm_reviewer" || id === "vlm_escalation") && strategy !== "vlm" && planned.has(id)) return "conditional";
    if (id === "ocr_cross_check" && strategy !== "vlm") return "conditional";
    return planned.has(id) ? "planned" : "skipped";
  };

  const edgeActive = (e: EdgeDef) => {
    const ok = (id: AgentId) => (hasRun ? visited.has(id) : planned.has(id));
    if (e.kind === "bypass") return (hasRun ? !visited.has("reconciler") : strategy === "vlm") && ok(e.from) && ok(e.to);
    if (e.from === "ocr_cross_check" || e.to === "ocr_cross_check")
      return hasRun ? visited.has("ocr_cross_check") : strategy !== "vlm";
    if (e.kind === "loop" && (e.from === "vlm_escalation" || e.to === "vlm_escalation"))
      return hasRun ? visited.has("vlm_escalation") : planned.has("vlm_escalation");
    if (e.kind === "loop") return hasRun ? reviewerUsed : planned.has("vlm_reviewer");
    return ok(e.from) && ok(e.to);
  };

  const info = hover ?? selected ?? null;
  const maxTime = Math.max(0.001, ...Object.values(timings ?? {}));
  const messages = info ? (trace ?? []).filter((m) => m.sender === info) : [];

  return (
    <div className={cx("pipeline", running && "is-running", hasRun && "has-run")}>
      <svg key={runKey ?? "idle"} viewBox={strategy === "rules" ? "0 28 1364 242" : VIEWBOX[strategy]} role="img" aria-label="Agent pipeline">
        <defs>
          <marker id="arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0,0 L8,4 L0,8 z" className="arrowhead" />
          </marker>
        </defs>

        {(strategy === "hybrid" || strategy === "auto") && <text x="466" y="44" className="lane-label">Offline path</text>}
        {(strategy === "hybrid" || strategy === "auto") && <text x="466" y="372" className="lane-label">Vision-model path</text>}
        {(strategy === "hybrid" || strategy === "auto") && (
          <text x="916" y="390" className="lane-label">Review loop</text>
        )}

        {EDGES.map((e) => {
          const d = edgePath(e, strategy);
          const active = edgeActive(e);
          // Cropped single-path views draw only their own edges.
          if (!active && (strategy === "rules" || strategy === "vlm")) return null;
          return (
            <g key={`${e.from}-${e.to}`} className={cx("edge", `edge-${e.kind}`, active && "active")}>
              <path d={d} className="edge-base" markerEnd={active ? "url(#arrow)" : undefined} />
              {active && running && <path d={d} className="edge-flow" />}
            </g>
          );
        })}

        {(Object.keys(AGENTS) as AgentId[]).map((id) => {
          const n = place(id, strategy);
          const state = nodeState(id);
          if (state === "skipped" && (strategy === "rules" || strategy === "vlm")) return null;
          const i = order.indexOf(id);
          const t = timings?.[id];
          return (
            <g
              key={id}
              className={cx("node", `node-${n.kind}`, `state-${state}`, t !== undefined && t >= 0.1 && "is-slow", (selected === id || hover === id) && "is-focus")}
              transform={`translate(${n.x} ${n.y})`}
              style={{ ["--i" as string]: i < 0 ? 0 : i }}
              onMouseEnter={() => setHover(id)}
              onMouseLeave={() => setHover(null)}
              onFocus={() => setHover(id)}
              onBlur={() => setHover(null)}
              onClick={() => onSelect?.(selected === id ? null : id)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelect?.(selected === id ? null : id);
                }
              }}
              role="button"
              tabIndex={0}
              aria-label={`${n.title}: ${n.about}`}
            >
              <rect className="node-box" width={W} height={H} rx={n.kind === "io" ? 12 : 4} />
              <text x={12} y={23} className="node-title">{n.title}</text>
              <text x={12} y={42} className="node-sub">{n.sub}</text>
              {t !== undefined && state === "done" && (
                <>
                  {/* Share of the slowest agent's time: the expensive stage stands out at a glance. */}
                  <rect className="node-timebar" x={1} y={H - 4} height={3} width={Math.max(2, (W - 2) * (t / maxTime))} />
                  <text x={W - 10} y={23} textAnchor="end" className="node-time">{ms(t)}</text>
                </>
              )}
            </g>
          );
        })}
      </svg>

      <ol className="pipeline-steps">
        {(hasRun ? order : PATHS[strategy]).map((id) => (
          <li key={id}>
            {AGENTS[id].title}
            {timings?.[id] !== undefined && <span className="step-time">{ms(timings[id])}</span>}
          </li>
        ))}
      </ol>

      <div className="pipeline-info">
        {info ? (
          <>
            <div className="pipeline-info-title">
              {AGENTS[info].title}
              {AGENTS[info].kind === "vlm" && <span className="muted"> (vision model)</span>}
              {timings?.[info] !== undefined && <span className="muted mono"> {ms(timings[info])}</span>}
            </div>
            <p>{AGENTS[info].about}</p>
            {messages.map((m, k) => (
              <div key={k} className="pipeline-msg mono">
                <span className="muted">to {m.recipient}</span> {m.summary}
              </div>
            ))}
          </>
        ) : (
          <p className="muted">
            {hasRun
              ? "Select an agent to see what it did in this run."
              : "Select an agent to see its role. Outlined boxes are on the path for the chosen pipeline; dashed boxes call a vision model."}
          </p>
        )}
      </div>
    </div>
  );
}
