// @vitest-environment node
/** The app knows the pipeline's agents by name: their titles (domain/labels AGENT_NAMES) here, and their
 *  places in the Playground's diagram in views/playground/pipeline/pipelineGraph.contract.test.ts. An
 *  agent the server adds would still show, under its raw name, so nothing breaks; these tests make the
 *  gap visible instead, from what the server was recorded sending. */
import { describe, expect, it } from "vitest";

import type { ExtractResponse, Meta } from "@/api/types";
import { AGENT_NAMES } from "@/domain/labels";

import extract from "./extract.json" with { type: "json" };
import meta from "./meta.json" with { type: "json" };

/** What runs the agents but is not one: it starts each of them in turn. */
const NOT_AGENTS = new Set(["orchestrator"]);

const planned = (meta as unknown as Meta).profiles.flatMap((p) =>
  p.plan ? [...p.plan.steps, ...p.plan.review, ...p.plan.recheck, ...p.plan.final].map((s) => s.name) : [],
);
const report = (extract as unknown as ExtractResponse).report;
const traced = report.agent_trace.flatMap((m) => [m.sender, m.recipient]);
const timed = Object.keys(report.timings_s);
const named = (all: string[]) => [...new Set(all.map((a) => a.split(":")[0]!))].filter((a) => !NOT_AGENTS.has(a));

describe("the agents the server names", () => {
  it("each has a title in AGENT_NAMES", () => {
    const unknown = named([...planned, ...traced, ...timed]).filter((a) => !Object.hasOwn(AGENT_NAMES, a));
    expect(unknown, "add these to AGENT_NAMES in domain/labels.ts").toEqual([]);
  });

  it("reads some agents from every recording, so an empty one cannot pass for no gap", () => {
    expect(named(planned).length).toBeGreaterThan(3);
    expect(named(traced).length).toBeGreaterThan(3);
  });
});
