import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { ActionOutcome } from "./useAction";
import { useAction } from "./useAction";

/** A piece of work the test ends: `finish` resolves it, `fail` rejects it. */
function held() {
  let finish!: () => void;
  let fail!: (e: unknown) => void;
  const fn = vi.fn(
    () =>
      new Promise<void>((resolve, reject) => {
        finish = resolve;
        fail = reject;
      }),
  );
  return { fn, finish: () => finish(), fail: (e: unknown) => fail(e) };
}

describe("useAction", () => {
  it("is pending while it runs, and says it finished", async () => {
    const work = held();
    const { result } = renderHook(() => useAction(work.fn));
    let done!: Promise<ActionOutcome>;
    act(() => {
      done = result.current.run();
    });
    expect(result.current.pending).toBe(true);
    await act(async () => work.finish());
    await expect(done).resolves.toBe("done");
    expect(result.current).toMatchObject({ pending: false, failure: null });
  });

  it("runs once however often it is asked while under way", async () => {
    const work = held();
    const { result } = renderHook(() => useAction(work.fn));
    let second!: Promise<ActionOutcome>;
    act(() => {
      void result.current.run();
      second = result.current.run(); // the same event: state has not caught up yet
    });
    await expect(second).resolves.toBe("busy"); // not started, which is not a failure
    expect(work.fn).toHaveBeenCalledTimes(1);
    await act(async () => work.finish());
  });

  it("keeps what it failed with until the next run, or a reset", async () => {
    const work = held();
    const { result } = renderHook(() => useAction(work.fn));
    let done!: Promise<ActionOutcome>;
    act(() => {
      done = result.current.run();
    });
    const problem = new Error("in use");
    await act(async () => work.fail(problem));
    await expect(done).resolves.toBe("failed");
    expect(result.current).toMatchObject({ pending: false, failure: problem });
    act(() => void result.current.run());
    expect(result.current.failure).toBeNull(); // a new try clears it
    await act(async () => work.fail(problem));
    act(() => result.current.reset());
    expect(result.current.failure).toBeNull();
  });

  it("runs the function as last rendered, with the arguments given", async () => {
    const first = vi.fn<(n: number) => Promise<void>>(async () => {});
    const second = vi.fn<(n: number) => Promise<void>>(async () => {});
    const { result, rerender } = renderHook(({ fn }) => useAction(fn), { initialProps: { fn: first } });
    rerender({ fn: second });
    await act(() => result.current.run(7));
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledWith(7);
  });
});
