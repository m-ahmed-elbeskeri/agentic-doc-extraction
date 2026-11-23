// @vitest-environment node
/** Every agent a profile's plan names, as the server was recorded sending it (contract/meta.json), has a
 *  place in the pipeline diagram. One it lacks would be drawn as a plain node below the graph. */
import { describe, expect, it } from "vitest";

import type { Meta } from "@/api/types";
import meta from "@/contract/meta.json" with { type: "json" };

import { isDrawn } from "./pipelineGraph";

const planned = [
  ...new Set(
    (meta as unknown as Meta).profiles.flatMap((p) =>
      p.plan ? [...p.plan.steps, ...p.plan.review, ...p.plan.recheck, ...p.plan.final].map((s) => s.name) : [],
    ),
  ),
];

describe("the pipeline diagram and the server's plans", () => {
  it("has a node for each agent a recorded plan names", () => {
    // The OCR re-read is drawn as part of OCR, so it has a title but no node of its own.
    const unplaced = planned.filter((a) => !isDrawn(a) && a !== "ocr_refiner");
    expect(unplaced, "add these to AGENTS (and EDGES) in pipelineGraph.ts").toEqual([]);
    expect(planned.length).toBeGreaterThan(3); // read from the recording, not an empty list
  });
});
