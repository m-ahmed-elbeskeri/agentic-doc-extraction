// @vitest-environment node
import { describe, expect, it } from "vitest";

import type { ResultUrl, Seen } from "./resultUrl";
import { IDLE, isResultUrl, mountState, step } from "./resultUrl";

const seen = (patch: Partial<Seen> = {}): Seen => ({
  named: null,
  running: false,
  resultId: null,
  endedGone: false,
  gone: () => false,
  ...patch,
});
const showing = (job: string): ResultUrl => ({ kind: "showing", job });
const running = (prev: string | null): ResultUrl => ({ kind: "running", prev });

describe("which job the Playground's URL means", () => {
  it("writes a new result's job, and keeps the previous one there while a run goes on", () => {
    expect(step(IDLE, seen({ running: true }))).toEqual({ state: running(null) });
    expect(step(running(null), seen({ resultId: "a" }))).toEqual({ state: showing("a"), write: "a" });
    expect(step(showing("a"), seen({ named: "a", running: true, resultId: "a" }))).toEqual({ state: running("a") });
    expect(step(running("a"), seen({ named: "a", running: true, resultId: "a" }))).toEqual({ state: running("a") });
    expect(step(running("a"), seen({ named: "a", resultId: "b" }))).toEqual({ state: showing("b"), write: "b" });
  });

  it("keeps the previous result's job when a run ends without a result", () => {
    expect(step(running("a"), seen({ named: "a", resultId: "a" }))).toEqual({ state: showing("a") });
  });

  it("follows a link at once, or once the run going on ends", () => {
    expect(step(showing("a"), seen({ named: "b", resultId: "a" }))).toEqual({
      state: { kind: "following", job: "b", asked: true },
      follow: "b",
    });
    const waiting: ResultUrl = { kind: "following", job: "b", asked: false };
    expect(step(running("a"), seen({ named: "b", running: true, resultId: "a" }))).toEqual({ state: waiting });
    expect(step(waiting, seen({ named: "b", running: true }))).toEqual({ state: waiting });
    // The run ends with its own result: the link still wins.
    expect(step(waiting, seen({ named: "b", resultId: "c" }))).toEqual({
      state: { kind: "following", job: "b", asked: true },
      follow: "b",
    });
    expect(step({ kind: "following", job: "b", asked: true }, seen({ named: "b", resultId: "b" }))).toEqual({
      state: showing("b"),
    });
  });

  it("asks for a link's job once, and remembers one the server no longer has", () => {
    const asked: ResultUrl = { kind: "following", job: "b", asked: true };
    expect(step(asked, seen({ named: "b", endedGone: true }))).toEqual({
      state: { kind: "idle", seen: "b" },
      gone: "b",
    });
    expect(step(asked, seen({ named: "b" }))).toEqual({ state: { kind: "idle", seen: "b" } }); // failed otherwise
    expect(step({ kind: "idle", seen: "b" }, seen({ named: "b" }))).toEqual({ state: { kind: "idle", seen: "b" } });
    const gone = (job: string) => job === "b";
    expect(step(showing("a"), seen({ named: "b", resultId: "a", gone }))).toEqual({
      state: { kind: "idle", seen: "b" },
    });
  });

  it("fetches the URL's job after a reload, which holds no result", () => {
    expect(step(showing("a"), seen({ named: "a" }))).toEqual({
      state: { kind: "following", job: "a", asked: true },
      follow: "a",
    });
    expect(step(IDLE, seen({ named: "a" }))).toMatchObject({ follow: "a" });
  });

  it("on a mount mid-run with nothing kept, takes the URL's job for the result before the run", () => {
    // A reload resumed the run before the page mounted, and the URL still names the result before.
    const start = mountState(null, seen({ named: "x", running: true }));
    expect(start).toEqual(running("x"));
    expect(step(start, seen({ named: "x", running: true }))).toEqual({ state: running("x") });
    expect(step(running("x"), seen({ named: "x", resultId: "y" }))).toEqual({ state: showing("y"), write: "y" });
  });

  it("on a mount after a run ended while the page was away, shows that run's result", () => {
    // Left mid-run, the run ended, and Back came to the previous result's URL.
    expect(step(running("x"), seen({ named: "x", resultId: "y" }))).toEqual({ state: showing("y"), write: "y" });
  });

  it("on a mount, tries once more a job that could not be fetched, unless it is gone", () => {
    expect(mountState({ kind: "idle", seen: "b" }, seen())).toEqual(IDLE);
    expect(mountState({ kind: "idle", seen: "b" }, seen({ gone: (j) => j === "b" }))).toEqual({
      kind: "idle",
      seen: "b",
    });
  });

  it("reads back only a state of its own shape", () => {
    expect(isResultUrl(showing("a"))).toBe(true);
    expect(isResultUrl({ kind: "following", job: "a", asked: true })).toBe(true);
    expect(isResultUrl({ kind: "following", job: "a" })).toBe(false);
    expect(isResultUrl({ kind: "showing", job: 1 })).toBe(false);
    expect(isResultUrl({ kind: "lost" })).toBe(false);
    expect(isResultUrl(null)).toBe(false);
  });
});
