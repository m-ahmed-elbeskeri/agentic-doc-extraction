/** Which nodes and edges of the pipeline graph a run (or the plan for one) lights up. Pure, so
 *  the rules are tested without rendering. */
import type { Strategy, TraceMessage } from "../../../api/types";
import type { AgentId, AgentPlan, EdgeDef } from "./pipelineGraph";
import { isDrawn } from "./pipelineGraph";

export type NodeState = "running" | "done" | "skipped" | "conditional" | "planned";

/** What the diagram shows: the strategy chosen (which lanes are drawn), the profile's plan,
 *  whether it is running, and the agents a finished run visited, in order (empty before one). */
export interface DiagramState {
  strategy: Strategy;
  plan: AgentPlan;
  running: boolean;
  order: AgentId[];
}

/** The agents a run's trace visited, in the order they first spoke, between the document in
 *  and out; empty without a trace. */
export function visitOrder(trace: TraceMessage[] | undefined): AgentId[] {
  const seen: AgentId[] = [];
  if (!trace?.length) return seen;
  seen.push("input");
  for (const m of trace) {
    // Own keys only: `in` would also take a sender named like an Object method ("toString").
    const id = m.sender;
    if (isDrawn(id) && !seen.includes(id)) seen.push(id);
  }
  seen.push("output");
  return seen;
}

/** A node while running (on the path or not), after a run (visited or not), or as planned:
 *  the review only runs when a field needs it. */
export function nodeState(id: AgentId, { plan, running, order }: DiagramState): NodeState {
  const planned = plan.path.includes(id);
  if (running) return planned ? "running" : "skipped";
  if (order.length) return order.includes(id) ? "done" : "skipped";
  if (plan.conditional.has(id)) return "conditional";
  return planned ? "planned" : "skipped";
}

/** Whether an edge is drawn as taken (after a run) or on the path (before one). */
export function edgeActive(e: EdgeDef, { plan, order }: DiagramState): boolean {
  const hasRun = order.length > 0;
  const visited = (id: AgentId) => order.includes(id);
  const planned = (id: AgentId) => plan.path.includes(id);
  const ok = (id: AgentId) => (hasRun ? visited(id) : planned(id));
  if (e.kind === "bypass") return !(hasRun ? visited("reconciler") : planned("reconciler")) && ok(e.from) && ok(e.to);
  if (e.from === "ocr_cross_check" || e.to === "ocr_cross_check")
    return hasRun ? visited("ocr_cross_check") : planned("ocr_cross_check");
  if (e.kind === "loop" && (e.from === "vlm_escalation" || e.to === "vlm_escalation"))
    return hasRun ? visited("vlm_escalation") : planned("vlm_escalation");
  if (e.kind === "loop") return hasRun ? visited("vlm_reviewer") : planned("vlm_reviewer");
  return ok(e.from) && ok(e.to);
}
