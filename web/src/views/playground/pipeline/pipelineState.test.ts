// @vitest-environment node
import { describe, expect, it } from "vitest";

import type { TraceMessage } from "../../../api/types";
import { makeMeta } from "../../../test/fixtures";
import type { AgentId, EdgeDef } from "./pipelineGraph";
import { agentPlan, EDGES, isDrawn } from "./pipelineGraph";
import type { DiagramState } from "./pipelineState";
import { edgeActive, nodeState, visitOrder } from "./pipelineState";

/** The server's own plans (the recorded meta), one profile per strategy, and one with the
 *  cross-check on. */
const meta = makeMeta();
const PROFILE: Record<DiagramState["strategy"] | "crosscheck", string> = {
  rules: "offline.yaml",
  hybrid: "hybrid-cascade.yaml",
  auto: "hybrid-claude.yaml",
  vlm: "vlm-claude.yaml",
  crosscheck: "offline-crosscheck.yaml",
};
const planOf = (which: keyof typeof PROFILE) => agentPlan(meta.profiles.find((p) => p.file === PROFILE[which])?.plan);
const strategyOf = (which: keyof typeof PROFILE): DiagramState["strategy"] =>
  which === "crosscheck" ? "rules" : which;
const plan = (which: keyof typeof PROFILE, running = false): DiagramState => ({
  strategy: strategyOf(which),
  plan: planOf(which),
  running,
  order: [],
});
const ran = (which: keyof typeof PROFILE, order: AgentId[]): DiagramState => ({ ...plan(which), order });

describe("the server's plans", () => {
  it("name only agents the graph can draw", () => {
    const named = meta.profiles.flatMap(({ plan: p }) =>
      p ? [...p.steps, ...p.review, ...p.recheck, ...p.final].map((step) => step.name) : [],
    );
    expect(named.length).toBeGreaterThan(0);
    expect(named.filter((name) => !isDrawn(name))).toEqual([]);
  });

  it("give every agent drawn on a plan its role, in the order the server runs them", () => {
    const p = planOf("hybrid");
    expect(p.path).toEqual([
      "input",
      "ocr",
      "layout",
      "rules_extractor",
      "normalizer",
      "reconciler",
      "ocr_cross_check",
      "validation",
      "vlm_reviewer",
      "vlm_escalation",
      "synthesizer",
      "output",
    ]);
    expect(p.path.filter((id) => id !== "input" && id !== "output" && !p.roles.get(id))).toEqual([]);
  });
});
const edge = (from: AgentId, to: AgentId): EdgeDef => EDGES.find((e) => e.from === from && e.to === to)!;
const said = (...senders: string[]) => senders.map((sender) => ({ sender }) as TraceMessage);

describe("visitOrder", () => {
  it("lists each agent once, in the order it first spoke, between the document in and out", () => {
    expect(visitOrder(said("ocr", "layout", "ocr", "not_an_agent"))).toEqual(["input", "ocr", "layout", "output"]);
    expect(visitOrder([])).toEqual([]);
  });
});

describe("nodeState", () => {
  it("marks the planned path while running, the rest skipped", () => {
    expect(nodeState("rules_extractor", plan("rules", true))).toBe("running");
    expect(nodeState("vlm_extractor", plan("rules", true))).toBe("skipped");
  });

  it("after a run, marks what it visited", () => {
    const s = ran("hybrid", ["input", "ocr", "vlm_reviewer"]);
    expect(nodeState("vlm_reviewer", s)).toBe("done");
    expect(nodeState("vlm_escalation", s)).toBe("skipped");
  });

  it("before a run, marks the review as conditional, and the cross-check where the plan has it", () => {
    expect(nodeState("vlm_reviewer", plan("hybrid"))).toBe("conditional");
    expect(nodeState("ocr_cross_check", plan("crosscheck"))).toBe("planned");
    expect(nodeState("ocr_cross_check", plan("rules"))).toBe("skipped");
    expect(nodeState("ocr_cross_check", plan("vlm"))).toBe("skipped");
    expect(nodeState("normalizer", plan("vlm"))).toBe("planned");
    expect(nodeState("reconciler", plan("vlm"))).toBe("skipped");
  });
});

describe("edgeActive", () => {
  it("draws the path a profile plans", () => {
    expect(edgeActive(edge("layout", "rules_extractor"), plan("rules"))).toBe(true);
    expect(edgeActive(edge("layout", "vlm_extractor"), plan("rules"))).toBe(false);
    expect(edgeActive(edge("normalizer", "validation"), plan("vlm"))).toBe(true); // the bypass
    expect(edgeActive(edge("normalizer", "validation"), plan("rules"))).toBe(false);
  });

  it("after a run, draws only what it took", () => {
    const noReview = ran("hybrid", [
      "input",
      "ocr",
      "layout",
      "rules_extractor",
      "normalizer",
      "reconciler",
      "validation",
    ]);
    expect(edgeActive(edge("validation", "vlm_reviewer"), noReview)).toBe(false);
    expect(edgeActive(edge("reconciler", "validation"), noReview)).toBe(true);
    const reviewed = ran("hybrid", [...noReview.order, "vlm_reviewer"]);
    expect(edgeActive(edge("validation", "vlm_reviewer"), reviewed)).toBe(true);
    expect(edgeActive(edge("vlm_reviewer", "vlm_escalation"), reviewed)).toBe(false);
  });
});
