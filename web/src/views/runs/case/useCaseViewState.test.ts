import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { hashParams } from "../../../lib/address";
import { makeEvalCase, makeFieldResult } from "../../../test/fixtures";
import { useCaseViewState } from "./useCaseViewState";

beforeEach(() => history.replaceState(null, "", "/#/runs/r?case=c1"));

const evalCase = makeEvalCase({
  id: "c1",
  fields: [makeFieldResult({ path: "donor_details.surname", status: "wrong" })],
});

describe("useCaseViewState", () => {
  it("builds each action on the one before when two come in one event", () => {
    const { result } = renderHook(() => useCaseViewState(evalCase, ["all", "page"], "all"));
    const before = result.current.filter.length;
    act(() => {
      result.current.dispatch({ type: "status", status: "correct" }); // local: the result filter
      result.current.dispatch({ type: "focus", path: "donor_details.surname" }); // the URL
    });
    // Both kept: the second action did not undo the first from the render they started on.
    expect(result.current.filter).toHaveLength(before - 1);
    expect(result.current.filter).not.toContain("correct");
    expect(result.current.focus).toBe("donor_details.surname");
    expect(hashParams().get("field")).toBe("donor_details.surname");
  });
});
