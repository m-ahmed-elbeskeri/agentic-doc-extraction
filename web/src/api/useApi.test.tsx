import { act, render, renderHook, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { invalidate } from "./cache";
import { useApi } from "./useApi";

/** A load whose answer the test releases by hand, to control the order responses arrive in. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function Show({ id, loads }: { id: string | null; loads: Record<string, Promise<string>> }) {
  const { data, error, loading } = useApi(
    id === null ? null : { key: id, load: () => loads[id] ?? Promise.reject(new Error(`nothing to load for ${id}`)) },
  );
  return <p>{loading ? "loading" : (error ?? data ?? "idle")}</p>;
}

describe("useApi", () => {
  it("ignores a slow answer for a key it has moved on from", async () => {
    const a = deferred<string>();
    const b = deferred<string>();
    const loads = { a: a.promise, b: b.promise };
    const { rerender } = render(<Show id="a" loads={loads} />);
    rerender(<Show id="b" loads={loads} />);
    await act(async () => b.resolve("answer for b"));
    expect(screen.getByText("answer for b")).toBeTruthy();
    await act(async () => a.resolve("stale answer for a"));
    expect(screen.queryByText("stale answer for a")).toBeNull();
    expect(screen.getByText("answer for b")).toBeTruthy();
  });

  it("reports loading, then the error", async () => {
    const a = deferred<string>();
    render(<Show id="a" loads={{ a: a.promise }} />);
    expect(screen.getByText("loading")).toBeTruthy();
    await act(async () => a.reject(new Error("server down")));
    expect(screen.getByText("server down")).toBeTruthy();
  });

  it("keeps the data while reloading, and says it is refreshing", async () => {
    let answer = deferred<string>();
    const load = () => answer.promise;
    const { result } = renderHook(() => useApi({ key: "a", load }));
    await act(async () => answer.resolve("first"));
    expect(result.current).toMatchObject({ data: "first", loading: false, refreshing: false });
    const reload = result.current.reload;
    answer = deferred<string>();
    act(() => result.current.reload());
    expect(result.current).toMatchObject({ data: "first", loading: false, refreshing: true });
    await act(async () => answer.resolve("second"));
    expect(result.current).toMatchObject({ data: "second", refreshing: false });
    expect(result.current.reload).toBe(reload); // safe in an effect's dependencies
  });

  it("keeps the data shown when a reload fails, and says why", async () => {
    let answer = deferred<string>();
    const { result } = renderHook(() => useApi({ key: "meta", load: () => answer.promise }));
    await act(async () => answer.resolve("first"));
    answer = deferred<string>();
    act(() => result.current.reload());
    await act(async () => answer.reject(new Error("server down")));
    expect(result.current).toMatchObject({ data: "first", error: "server down", loading: false, refreshing: false });
  });

  it("shares one request between the views showing a key", async () => {
    const answer = deferred<string>();
    let calls = 0;
    const load = () => {
      calls += 1;
      return answer.promise;
    };
    const { result } = renderHook(() => [useApi({ key: "runs", load }), useApi({ key: "runs", load })] as const);
    await act(async () => answer.resolve("shared"));
    expect(calls).toBe(1);
    expect(result.current.map((s) => s.data)).toEqual(["shared", "shared"]);
  });

  it("loads again when its key is invalidated, still showing the stale data meanwhile", async () => {
    let answer = deferred<string>();
    const { result } = renderHook(() => useApi({ key: "dataset:a.yaml", load: () => answer.promise }));
    await act(async () => answer.resolve("before the edit"));
    answer = deferred<string>();
    act(() => invalidate("dataset"));
    expect(result.current).toMatchObject({ data: "before the edit", refreshing: true });
    await act(async () => answer.resolve("after the edit"));
    expect(result.current).toMatchObject({ data: "after the edit", refreshing: false });
  });

  it("loads nothing for a null key", () => {
    render(<Show id={null} loads={{}} />);
    expect(screen.getByText("idle")).toBeTruthy();
  });
});
