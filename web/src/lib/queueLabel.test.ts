// @vitest-environment node
import { describe, expect, it } from "vitest";

import { makeJob } from "../test/fixtures";
import { duration, queueLabel } from "./queueLabel";

describe("queueLabel", () => {
  it("says the place in the queue while the job waits, else what it is doing", () => {
    expect(queueLabel(makeJob({ status: "queued", position: 2 }), 5, "Extracting")).toBe("Queued, 2 ahead, 5s");
    expect(queueLabel(makeJob({ status: "queued", position: 0 }), 1, "Extracting")).toBe("Queued, 1s");
    expect(queueLabel(makeJob({ status: "running" }), 40, "Running")).toBe("Running, 40s");
    expect(queueLabel(null, 0, "Extracting")).toBe("Extracting, 0s");
    expect(queueLabel(null, 125, "Extracting")).toBe("Extracting, 2m 05s");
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
