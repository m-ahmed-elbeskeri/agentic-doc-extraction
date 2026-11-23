// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import {
  forget,
  IDLE,
  invalidate,
  invalidateAll,
  MAX_UNWATCHED,
  readQuery,
  refreshKey,
  subscribeQuery,
  writeQuery,
} from "./cache";
import { keyOf, queries } from "./queries";

/** A query for `key`, loaded by `load`; read back by key alone. */
const q = <T>(key: string, load: () => Promise<T>) => ({ key, load });
const subscribeKey = <T>(key: string, listener: () => void, load: () => Promise<T>, refetch = false) =>
  subscribeQuery(q(key, load), listener, refetch);
const readKey = (key: string) => readQuery(q(key, () => Promise.resolve(null)));

/** A load whose answer the test releases by hand. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("apiCache", () => {
  it("loads a key forgotten mid-request again when it is next shown", async () => {
    const first = deferred<string>();
    const load = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue("again");
    const stop = subscribeKey("dataset:a.yaml", () => {}, load); // on screen, its request on its way
    forget("dataset:a.yaml");
    stop();
    first.resolve("late"); // the dropped request's answer: ignored
    await settle();
    subscribeKey("dataset:a.yaml", () => {}, load);
    expect(load).toHaveBeenCalledTimes(2);
    await settle();
    expect(readKey("dataset:a.yaml")).toMatchObject({ data: "again", fetching: false });
  });

  it("forgets what was deleted: no request for it while still on screen, and its data goes with the page", async () => {
    const load = vi.fn(() => Promise.resolve("old"));
    const leave = subscribeKey("dataset:gone.yaml", () => {}, load); // still shown
    const stop = subscribeKey("dataset:gone.yaml:case:a", () => {}, load);
    await settle();
    stop(); // no longer shown
    forget("dataset:gone.yaml");
    invalidateAll(); // nor does a later invalidation reload it under the leaving page
    await settle();
    expect(load).toHaveBeenCalledTimes(2); // the first loads only
    expect(readKey("dataset:gone.yaml")).toMatchObject({ data: "old" }); // the leaving page still shows it
    subscribeKey("dataset:gone.yaml:case:a", () => {}, load); // shown again: it loads afresh
    expect(load).toHaveBeenCalledTimes(3);
    leave(); // the page goes: so does the deleted dataset's data
    expect(readKey("dataset:gone.yaml")).toBe(IDLE);
    load.mockImplementationOnce(() => Promise.reject(new Error("not found")));
    subscribeKey("dataset:gone.yaml", () => {}, load); // Back to it: only the server's answer is shown
    expect(load).toHaveBeenCalledTimes(4);
    await settle();
    expect(readKey("dataset:gone.yaml")).toMatchObject({ data: null, error: "not found" });
  });

  it("starts a deleted key afresh for a new view even while the leaving page still shows it", async () => {
    const load = vi.fn(() => Promise.resolve("old"));
    subscribeKey("dataset:twice.yaml", () => {}, load);
    await settle();
    forget("dataset:twice.yaml");
    subscribeKey("dataset:twice.yaml", () => {}, load);
    expect(readKey("dataset:twice.yaml")).toMatchObject({ data: null, fetching: true });
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("sends one request for a key however many views show it, and keeps the answer", async () => {
    const load = vi.fn(() => Promise.resolve("answer"));
    const stop = [subscribeKey("runs", () => {}, load), subscribeKey("runs", () => {}, load)];
    await settle();
    expect(load).toHaveBeenCalledTimes(1);
    expect(readKey("runs")).toMatchObject({ data: "answer", settled: true, fetching: false });
    for (const s of stop) s();
    subscribeKey("runs", () => {}, load); // shown again later: the answer held, no new request
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("loads again on invalidate, showing the old answer until the new one arrives", async () => {
    let answer = deferred<string>();
    const load = vi.fn(() => answer.promise);
    const heard = vi.fn();
    subscribeKey("dataset:a.yaml", heard, load);
    answer.resolve("old");
    await settle();
    answer = deferred<string>();
    invalidate("dataset");
    expect(load).toHaveBeenCalledTimes(2);
    expect(readKey("dataset:a.yaml")).toMatchObject({ data: "old", fetching: true });
    answer.resolve("new");
    await settle();
    expect(readKey("dataset:a.yaml")).toMatchObject({ data: "new", fetching: false });
    expect(heard).toHaveBeenCalled();
  });

  it("invalidates only the keys under a prefix, and loads a hidden one when next shown", async () => {
    const load = vi.fn(() => Promise.resolve("x"));
    for (const key of ["dataset:a.yaml", "datasets", "run:r"]) subscribeKey(key, () => {}, load)();
    await settle();
    invalidate("dataset");
    expect(load).toHaveBeenCalledTimes(3); // nothing shows them: nothing loads yet
    subscribeKey("datasets", () => {}, load);
    subscribeKey("run:r", () => {}, load);
    expect(load).toHaveBeenCalledTimes(3); // "datasets" is not under "dataset", nor is the run
    subscribeKey("dataset:a.yaml", () => {}, load);
    expect(load).toHaveBeenCalledTimes(4);
    invalidateAll();
    expect(load).toHaveBeenCalledTimes(7);
  });

  it("keeps the data when a refresh fails, and tries again when next shown", async () => {
    const load = vi.fn().mockResolvedValueOnce("first").mockRejectedValueOnce(new Error("server down"));
    const stop = subscribeKey("meta", () => {}, load);
    await settle();
    refreshKey("meta");
    await settle();
    expect(readKey("meta")).toMatchObject({ data: "first", error: "server down", settled: true });
    stop();
    load.mockResolvedValueOnce("second");
    subscribeKey("meta", () => {}, load);
    await settle();
    expect(readKey("meta")).toMatchObject({ data: "second", error: null, failure: null });
  });

  it("drops an older request's answer once a newer one is on its way", async () => {
    const first = deferred<string>();
    const second = deferred<string>();
    const load = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    subscribeKey("runs", () => {}, load);
    refreshKey("runs");
    second.resolve("newer");
    await settle();
    first.resolve("older");
    await settle();
    expect(readKey("runs").data).toBe("newer");
  });

  it("drops the least recently shown keys that nothing shows, past MAX_UNWATCHED", async () => {
    const load = vi.fn(() => Promise.resolve("x"));
    const shown = subscribeKey("kept", () => {}, load); // still shown: never dropped
    for (let i = 0; i <= MAX_UNWATCHED; i++) subscribeKey(`k${i}`, () => {}, load)();
    await settle();
    expect(readKey("k0").settled).toBe(false); // the oldest unwatched went
    expect(readKey("k1").data).toBe("x");
    expect(readKey("kept").data).toBe("x");
    // Shown again, a key counts as recent: k1 outlives k2 when the next one goes.
    subscribeKey("k1", () => {}, load)();
    subscribeKey("extra", () => {}, load)();
    await settle();
    expect(readKey("k2").settled).toBe(false);
    expect(readKey("k1").data).toBe("x");
    shown();
  });

  it("holds a written answer, dropping a request on its way", async () => {
    const pending = deferred<string>();
    subscribeKey(
      "env",
      () => {},
      () => pending.promise,
    );
    writeQuery(
      q("env", () => pending.promise),
      "saved",
    );
    pending.resolve("older");
    await settle();
    expect(readKey("env")).toMatchObject({ data: "saved", settled: true, fetching: false });
  });
});

describe("apiCache aborting", () => {
  /** A load that records the signal it was given and never answers on its own. */
  const watchedLoad = () => {
    const signals: AbortSignal[] = [];
    const load = (signal: AbortSignal) => {
      signals.push(signal);
      return new Promise<string>(() => {});
    };
    return { signals, load };
  };

  it("aborts a request on its way once the last view leaves the key, and loads it again when shown", async () => {
    const { signals, load } = watchedLoad();
    const stop = subscribeQuery({ key: "slow", load }, () => {});
    stop();
    await settle();
    expect(signals[0]?.aborted).toBe(true);
    expect(readKey("slow").fetching).toBe(false);
    subscribeQuery({ key: "slow", load }, () => {});
    expect(signals).toHaveLength(2);
    expect(signals[1]?.aborted).toBe(false);
  });

  it("keeps the request when another view takes the key in the same turn", async () => {
    const { signals, load } = watchedLoad();
    const stop = subscribeQuery({ key: "handed", load }, () => {});
    stop();
    subscribeQuery({ key: "handed", load }, () => {}); // the next page, in the same render
    await settle();
    expect(signals).toHaveLength(1);
    expect(signals[0]?.aborted).toBe(false);
  });

  it("aborts an older request that a reload replaces", () => {
    const { signals, load } = watchedLoad();
    subscribeQuery({ key: "reloaded", load }, () => {});
    refreshKey("reloaded");
    expect(signals.map((s) => s.aborted)).toEqual([true, false]);
  });
});

describe("queries", () => {
  it("encodes each segment, so no name can pose as another key", () => {
    expect(queries.run("x:case:y").key).not.toBe(queries.caseReport({ run: "x", caseId: "y" }).key);
    expect(queries.caseReport({ run: "x", caseId: "y" }).key).toBe("run:x:case:y");
    // Each run of a case evaluated several times is its own entry, still under the run's key.
    expect(queries.caseReport({ run: "x", caseId: "y", repeat: 2 }).key).toBe("run:x:case:y:repeat:2");
    expect(keyOf("dataset", "a/b.yaml")).toBe("dataset:a%2Fb.yaml");
  });

  it("keeps invalidating by prefix: a run's key covers its cases, not another run's", async () => {
    const load = vi.fn(() => Promise.resolve("x"));
    for (const key of [queries.caseReport({ run: "r", caseId: "a" }).key, queries.run("r:2").key])
      subscribeKey(key, () => {}, load);
    await settle();
    invalidate(queries.run("r").key);
    expect(load).toHaveBeenCalledTimes(3); // the case report of r, not the run named "r:2"
  });
});

describe("apiCache, a dropped request", () => {
  it("tells the views it is no longer fetching", () => {
    const pending = deferred<string>();
    const listener = vi.fn();
    subscribeKey("dataset:x.yaml", listener, () => pending.promise); // on screen, loading
    expect(readKey("dataset:x.yaml").fetching).toBe(true);
    listener.mockClear();
    forget("dataset:x.yaml"); // deleted on the server while it loaded
    expect(readKey("dataset:x.yaml").fetching).toBe(false);
    expect(listener).toHaveBeenCalled(); // not left showing a spinner until something else changes
  });
});

describe("apiCache, invalidateAll", () => {
  it("reloads every key shown but the ones excepted", async () => {
    const env = vi.fn(() => Promise.resolve("env"));
    const runs = vi.fn(() => Promise.resolve("runs"));
    subscribeKey("env", () => {}, env);
    subscribeKey("runs", () => {}, runs);
    await settle();
    invalidateAll({ except: ["env"] });
    await settle();
    expect(env).toHaveBeenCalledTimes(1);
    expect(runs).toHaveBeenCalledTimes(2);
  });
});
