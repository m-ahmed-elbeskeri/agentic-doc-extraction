// @vitest-environment node
import { describe, expect, it } from "vitest";

import { duration } from "@/lib/format";
import { makeJob } from "@/test/fixtures";

import { queueLabel } from "./queueLabel";

describe("queueLabel", () => {
  it("says the place in the queue while the job waits, else what it is doing", () => {
    expect(queueLabel(makeJob({ status: "queued", position: 2 }), "Extracting")).toBe("Queued, 2 ahead");
    expect(queueLabel(makeJob({ status: "queued", position: 0 }), "Extracting")).toBe("Queued");
    expect(queueLabel(makeJob({ status: "running" }), "Running")).toBe("Running");
    expect(queueLabel(null, "Extracting")).toBe("Extracting");
  });

  it("counts minutes past a minute, and hours past an hour", () => {
    expect([duration(59), duration(60), duration(3599), duration(3720)]).toEqual([
      "59s",
      "1m 00s",
      "59m 59s",
      "1h 02m",
    ]);
  });
});
