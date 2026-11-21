import { useId, useMemo, useState } from "react";

import type { ProfilePlan, Strategy, TraceMessage } from "../../../api/types";
import { activate, rovingKeys } from "../../../lib/a11y";
import { cx, ms } from "../../../lib/format";
import { agentName } from "../../../lib/labels";
import styles from "./PipelineDiagram.module.css";
import type { AgentId } from "./pipelineGraph";
import {
  agentPlan,
  AGENTS,
  edgePath,
  EDGES,
  H,
  LANE_LABELS,
  otherAt,
  place,
  titleOf,
  VIEWBOX,
  viewBoxWith,
  W,
} from "./pipelineGraph";
import { edgeActive, nodeState, visitOrder } from "./pipelineState";

interface Props {
  strategy: Strategy;
  plan?: ProfilePlan; // the profile's plan, from meta: what runs, in what order, and why
  trace?: TraceMessage[];
  timings?: Record<string, number>;
  running?: boolean;
  runKey?: string;
  onSelect?: (agent: AgentId | null) => void;
  selected?: AgentId | null;
}

/** The agent pipeline drawn for a strategy: its plan, a run in progress, or what a run did (the
 *  agents it visited and their timings). Selecting an agent shows its role and messages. */
export function PipelineDiagram({ strategy, plan, trace, timings, running, runKey, onSelect, selected }: Props) {
  const [hover, setHover] = useState<AgentId | null>(null);
  // The arrowhead's id, unique to this diagram: a fixed one would clash with another SVG's.
  const arrow = useId();

  const order = useMemo(() => visitOrder(trace), [trace]);
  const drawnPlan = useMemo(() => agentPlan(plan), [plan]);
  const shape = { strategy, plan: drawnPlan, running: Boolean(running), order };
  const hasRun = order.length > 0;

  const info = hover ?? selected ?? null;
  const maxTime = Math.max(0.001, ...Object.values(timings ?? {}));
  const messages = info ? (trace ?? []).filter((m) => m.sender === info) : [];
  // Cropped single-path views leave out what they skip.
  const single = strategy === "rules" || strategy === "vlm";
  const drawn = (Object.keys(AGENTS) as AgentId[]).filter((id) => !(single && nodeState(id, shape) === "skipped"));
  // The agents are one Tab stop, on the one last focused, else the selected one, else the first:
  // the arrow keys move along, left to right as AGENTS lists them.
  const [cursor, setCursor] = useState<AgentId | null>(null);
  const tabStop = [cursor, selected].find((id) => id && drawn.includes(id)) ?? drawn[0];
  const nodeKeys = rovingKeys("[data-agent]", { group: "svg", onMove: (node) => node.focus() });

  return (
    <div className={cx(styles["pipeline"], running && "is-running", hasRun && "has-run")}>
      <svg
        key={runKey ?? "idle"}
        viewBox={viewBoxWith(VIEWBOX[strategy], Math.ceil(drawnPlan.others.length / 8))}
        role="group"
        aria-label="Agent pipeline. Arrow keys move between agents."
      >
        <defs>
          <marker
            id={arrow}
            viewBox="0 0 8 8"
            refX="7"
            refY="4"
            markerWidth="7"
            markerHeight="7"
            orient="auto-start-reverse"
          >
            <path d="M0,0 L8,4 L0,8 z" className={styles["arrowhead"]} />
          </marker>
        </defs>

        {!single &&
          LANE_LABELS.map((l) => (
            <text key={l.text} x={l.x} y={l.y} className={styles["lane-label"]}>
              {l.text}
            </text>
          ))}

        {EDGES.map((e) => {
          const d = edgePath(e, strategy);
          const active = edgeActive(e, shape);
          if (!active && single) return null;
          return (
            <g key={`${e.from}-${e.to}`} className={cx(styles["edge"], `edge-${e.kind}`, active && styles["active"])}>
              <path d={d} className={styles["edge-base"]} markerEnd={active ? `url(#${arrow})` : undefined} />
              {active && running && <path d={d} className={styles["edge-flow"]} />}
            </g>
          );
        })}

        {drawn.map((id) => {
          const n = place(id, strategy);
          const state = nodeState(id, shape);
          const i = order.indexOf(id);
          const t = timings?.[id];
          return (
            <g
              key={id}
              className={cx(
                styles["node"],
                `node-${n.kind}`,
                `state-${state}`,
                t !== undefined && t >= 0.1 && styles["is-slow"],
                (selected === id || hover === id) && "is-focus",
              )}
              transform={`translate(${n.x} ${n.y})`}
              style={{ ["--i" as string]: i < 0 ? 0 : i }}
              onMouseEnter={() => setHover(id)}
              onMouseLeave={() => setHover(null)}
              onFocus={() => {
                setHover(id);
                setCursor(id);
              }}
              onBlur={() => setHover(null)}
              onClick={() => onSelect?.(selected === id ? null : id)}
              onKeyDown={(e) => {
                nodeKeys(e);
                activate(() => onSelect?.(selected === id ? null : id))(e);
              }}
              data-agent={id}
              role="button"
              tabIndex={id === tabStop ? 0 : -1}
              aria-pressed={selected === id}
              // Its name is the text it shows (title, what it does in short, its time); what it
              // does in full is its description, so the two never disagree (WCAG 2.5.3).
              aria-describedby={`${arrow}-about-${id}`}
            >
              <desc id={`${arrow}-about-${id}`}>{n.about ?? drawnPlan.roles.get(id) ?? n.sub}</desc>
              <rect className={styles["node-box"]} width={W} height={H} rx={n.kind === "io" ? 12 : 4} />
              <text x={12} y={23} className={styles["node-title"]}>
                {titleOf(id)}
              </text>
              <text x={12} y={42} className={styles["node-sub"]}>
                {n.sub}
              </text>
              {t !== undefined && state === "done" && (
                <>
                  {/* Share of the slowest agent's time: the expensive stage stands out at a glance. */}
                  <rect
                    className={styles["node-timebar"]}
                    x={1}
                    y={H - 4}
                    height={3}
                    width={Math.max(2, (W - 2) * (t / maxTime))}
                  />
                  <text x={W - 10} y={23} textAnchor="end" className={styles["node-time"]}>
                    {ms(t)}
                  </text>
                </>
              )}
            </g>
          );
        })}
        {drawnPlan.others.map((o, n) => {
          const at = otherAt(VIEWBOX[strategy], n);
          return (
            <g
              key={o.name}
              className={cx(styles["node"], "node-agent node-other state-planned")}
              transform={`translate(${at.x} ${at.y})`}
              role="img"
              aria-label={`${agentName(o.name)}: ${o.role}`}
            >
              <title>{o.role}</title>
              <rect className={styles["node-box"]} width={W} height={H} rx={4} />
              <text x={12} y={23} className={styles["node-title"]}>
                {agentName(o.name)}
              </text>
              <text x={12} y={42} className={styles["node-sub"]}>
                not in this diagram yet
              </text>
            </g>
          );
        })}
      </svg>

      <ol className={styles["pipeline-steps"]}>
        {(hasRun ? order : drawnPlan.path).map((id) => (
          <li key={id}>
            {titleOf(id)}
            {timings?.[id] !== undefined && <span className={styles["step-time"]}>{ms(timings[id])}</span>}
          </li>
        ))}
      </ol>

      <div className={styles["pipeline-info"]}>
        {info ? (
          <>
            <div className={styles["pipeline-info-title"]}>
              {titleOf(info)}
              {AGENTS[info].kind === "vlm" && <span className="muted"> (vision model)</span>}
              {timings?.[info] !== undefined && <span className="muted mono"> {ms(timings[info])}</span>}
            </div>
            <p>{AGENTS[info].about ?? drawnPlan.roles.get(info) ?? AGENTS[info].sub}</p>
            {messages.map((m, k) => (
              <div key={k} className={cx(styles["pipeline-msg"], "mono")}>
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
