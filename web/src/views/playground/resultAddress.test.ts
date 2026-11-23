// @vitest-environment node
import { describe, expect, it } from "vitest";

import type { AddressState } from "./resultAddress";
import { planAddress } from "./resultAddress";

const at = (s: Partial<AddressState>): AddressState => ({
  urlJob: null,
  following: null,
  resultId: null,
  resultFrom: null,
  seen: null,
  ...s,
});

describe("planAddress", () => {
  it("shows the task's result with no job in the URL, or its own job there", () => {
    expect(planAddress(at({}))).toEqual({ write: null, seen: null, show: null });
    expect(planAddress(at({ urlJob: "a", resultId: "a", seen: "a" }))).toEqual({ write: null, seen: null, show: null });
  });

  it("shows another job the URL names from the server, unless the task is following it", () => {
    expect(planAddress(at({ urlJob: "x", resultId: "a", seen: "a" })).show).toBe("x");
    expect(planAddress(at({ urlJob: "x", following: "x", resultId: "a", seen: "a" })).show).toBeNull();
  });

  it("writes a new result's job in place of no job, or of the job its run started from", () => {
    expect(planAddress(at({ resultId: "b" }))).toEqual({ write: "b", seen: "b", show: null });
    expect(planAddress(at({ urlJob: "a", resultId: "b", resultFrom: "a", seen: "a" }))).toEqual({
      write: "b",
      seen: "b",
      show: null,
    });
  });

  it("leaves a link opened mid-run in the URL, and counts the new result as dealt with", () => {
    expect(planAddress(at({ urlJob: "x", resultId: "b", resultFrom: "a", seen: "a" }))).toEqual({
      write: null,
      seen: "b",
      show: "x",
    });
  });

  it("writes a result once: Back to the job its run started from then shows that job", () => {
    expect(planAddress(at({ urlJob: "a", resultId: "b", resultFrom: "a", seen: "b" }))).toEqual({
      write: null,
      seen: null,
      show: "a",
    });
  });

  it("writes a result whose run's start is not known, as a run kept by an older version", () => {
    expect(planAddress(at({ urlJob: "x", resultId: "b", resultFrom: undefined })).write).toBe("b");
  });

  it("puts the task's result back in a URL with no job, new or not", () => {
    expect(planAddress(at({ resultId: "b", resultFrom: "a", seen: "b" })).write).toBe("b");
  });

  it("writes nothing for a result whose job the URL already names", () => {
    expect(planAddress(at({ urlJob: "b", resultId: "b", resultFrom: "b" }))).toEqual({
      write: null,
      seen: "b",
      show: null,
    });
  });
});
