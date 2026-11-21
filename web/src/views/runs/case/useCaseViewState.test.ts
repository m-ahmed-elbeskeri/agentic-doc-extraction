import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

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

  it("writes the URL once for two actions in one event, with both in it", () => {
    const { result } = renderHook(() => useCaseViewState(evalCase, ["all", "page"], "all"));
    const write = vi.spyOn(history, "replaceState");
    act(() => {
      result.current.dispatch({ type: "view", view: "page" });
      result.current.dispatch({ type: "focus", path: "donor_details.surname" });
    });
    expect(write).toHaveBeenCalledTimes(1);
    expect(hashParams().get("view")).toBe("page");
    expect(hashParams().get("field")).toBe("donor_details.surname");
    expect(result.current).toMatchObject({ view: "page", focus: "donor_details.surname" });
  });

  it("follows the URL when it changes (a link, Back), keeping the local part, and writes nothing back", () => {
    const { result } = renderHook(() => useCaseViewState(evalCase, ["all", "page"], "all"));
    act(() => result.current.dispatch({ type: "status", status: "correct" }));
    const write = vi.spyOn(history, "replaceState");
    act(() => {
      history.pushState(null, "", "/#/runs/r?case=c1&view=page&field=donor_details.surname");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(result.current).toMatchObject({ view: "page", focus: "donor_details.surname" });
    expect(result.current.filter).not.toContain("correct");
    act(() => {
      history.pushState(null, "", "/#/runs/r?case=other");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(write).not.toHaveBeenCalled(); // a link to another case stays as it is
    expect(hashParams().get("case")).toBe("other");
  });
});
