// @vitest-environment node
import { describe, expect, it } from "vitest";

import { ApiError } from "@/api/client";
import type { ExtractResponse, JobStatus } from "@/api/types";

import type { ResultFacts, ResultState, ResultView } from "./resultAddress";
import { changed, startState, step } from "./resultAddress";

const result = { run_id: "r" } as ExtractResponse;
const status = (s: JobStatus["status"], extra: Partial<JobStatus<ExtractResponse>> = {}) =>
  ({ id: "x", status: s, error: null, ...extra }) as JobStatus<ExtractResponse>;
const NOT_ENDED = { cancelled: false, lost: false, errorCode: null, error: null };

/** What the page sees: the URL names `urlJob`; the task and the read as given. */
const facts = (
  urlJob: string | null,
  task: Partial<ResultFacts["task"]> = {},
  read: Partial<NonNullable<ResultFacts["read"]>> | null = null,
): ResultFacts => ({
  urlJob,
  task: { running: false, followedJob: null, resultJob: null, resultStartedFrom: null, ended: NOT_ENDED, ...task },
  read: read && urlJob ? { job: urlJob, status: null, failure: null, stale: false, ...read } : null,
});
const at = (view: ResultView, extra: Partial<ResultState> = {}): ResultState => ({
  ...startState(null),
  view,
  ...extra,
});
const gone = new ApiError(404, "unknown job");

// The transition table: from a state, on what the page sees, to the view (and what it asks for).
const TABLE: [string, ResultState, ResultFacts, Partial<ResultState>][] = [
  ["no job: this tab's run", startState(null), facts(null), { view: { kind: "thisTabsRun" } }],
  [
    "the task's result's job: this tab's run",
    at({ kind: "thisTabsRun" }, { handledResult: "a" }),
    facts("a", { resultJob: "a" }),
    { view: { kind: "thisTabsRun" } },
  ],
  ["another job, not read yet: reading", startState(null), facts("x"), { view: { kind: "reading", job: "x" } }],
  [
    "a read on its way is not trusted",
    startState(null),
    facts("x", {}, { status: status("running"), stale: true }),
    { view: { kind: "reading", job: "x" } },
  ],
  [
    "read done: linked",
    at({ kind: "reading", job: "x" }),
    facts("x", {}, { status: status("done", { result }) }),
    { view: { kind: "linked", job: "x", result } },
  ],
  [
    "read failed: ended",
    at({ kind: "reading", job: "x" }),
    facts("x", {}, { status: status("failed", { error: "OCR crashed" }) }),
    { view: { kind: "ended", job: "x", problem: "Job x failed: OCR crashed." } },
  ],
  [
    "read cancelled: ended",
    at({ kind: "reading", job: "x" }),
    facts("x", {}, { status: status("cancelled") }),
    { view: { kind: "ended", job: "x", problem: "Job x was cancelled before it finished." } },
  ],
  [
    "read 404: ended, gone",
    at({ kind: "reading", job: "x" }),
    facts("x", {}, { failure: gone }),
    { view: { kind: "ended", job: "x", problem: "Job x is no longer on the server (it was restarted)." } },
  ],
  [
    "read running, task free: following, handed over",
    at({ kind: "reading", job: "x" }),
    facts("x", {}, { status: status("running") }),
    { view: { kind: "followedByTask", job: "x" }, handOff: "x", handedOff: ["x"] },
  ],
  [
    "read running, task busy: waiting",
    at({ kind: "reading", job: "x" }),
    facts("x", { running: true, followedJob: "mine" }, { status: status("running") }),
    { view: { kind: "waiting", job: "x" } },
  ],
  [
    "waiting, task busy still",
    at({ kind: "waiting", job: "x" }),
    facts("x", { running: true, followedJob: "mine" }),
    { view: { kind: "waiting", job: "x" } },
  ],
  [
    "waiting, task free: following",
    at({ kind: "waiting", job: "x" }),
    facts("x"),
    { view: { kind: "followedByTask", job: "x" }, handOff: "x" },
  ],
  [
    "handed over, not started yet: still following",
    at({ kind: "followedByTask", job: "x" }, { handOff: "x", handedOff: ["x"] }),
    facts("x"),
    { view: { kind: "followedByTask", job: "x" }, handOff: "x" },
  ],
  [
    "the task follows it",
    at({ kind: "followedByTask", job: "x" }, { handOff: "x", handedOff: ["x"] }),
    facts("x", { running: true, followedJob: "x" }),
    { view: { kind: "followedByTask", job: "x" }, handOff: null },
  ],
  [
    "the follow ends cancelled: ended",
    at({ kind: "followedByTask", job: "x" }, { handedOff: ["x"] }),
    facts("x", { ended: { ...NOT_ENDED, cancelled: true } }, { status: status("running"), stale: false }),
    { view: { kind: "ended", job: "x", problem: "Job x was cancelled before it finished." } },
  ],
  [
    "the follow ends lost: ended",
    at({ kind: "followedByTask", job: "x" }, { handedOff: ["x"] }),
    facts("x", { ended: { ...NOT_ENDED, lost: true } }),
    { view: { kind: "ended", job: "x", problem: "Lost track of job x: it may still be running on the server." } },
  ],
  [
    "the follow ends gone: ended",
    at({ kind: "followedByTask", job: "x" }, { handedOff: ["x"] }),
    facts("x", { ended: { ...NOT_ENDED, errorCode: "job_gone" } }),
    { view: { kind: "ended", job: "x", problem: "Job x is no longer on the server (it was restarted)." } },
  ],
  [
    "the follow ends failed: ended",
    at({ kind: "followedByTask", job: "x" }, { handedOff: ["x"] }),
    facts("x", { ended: { ...NOT_ENDED, errorCode: "job_failed", error: "OCR crashed" } }),
    { view: { kind: "ended", job: "x", problem: "Job x failed: OCR crashed." } },
  ],
  [
    "the follow ends with its result: this tab's run",
    at({ kind: "followedByTask", job: "x" }, { handedOff: ["x"] }),
    facts("x", { resultJob: "x", resultStartedFrom: "x" }),
    { view: { kind: "thisTabsRun" } },
  ],
  [
    "ended stays ended, whatever an old read says",
    at({ kind: "ended", job: "x", problem: "p" }, { handedOff: ["x"] }),
    facts("x", {}, { status: status("running") }),
    { view: { kind: "ended", job: "x", problem: "p" }, handOff: null },
  ],
  [
    "never handed over twice in a page view",
    at({ kind: "reading", job: "x" }, { handedOff: ["x"] }),
    facts("x", {}, { status: status("running") }),
    { view: { kind: "ended", job: "x", problem: "Job x stopped being followed while it ran." }, handOff: null },
  ],
];

describe("step, the transition table", () => {
  it.each(TABLE)("%s", (_name, from, seen, to) => {
    expect(step(from, seen)).toMatchObject(to);
  });

  it.each(TABLE)("%s: stepping again changes nothing", (_name, from, seen) => {
    const once = step(from, seen);
    expect(changed(once, step(once, seen))).toBe(false);
  });
});

describe("step, the URL write", () => {
  it("writes a new result's job in place of no job, or of the job its run started from", () => {
    expect(step(startState(null), facts(null, { resultJob: "b" }))).toMatchObject({
      pendingUrlWrite: "b",
      handledResult: "b",
    });
    expect(step(startState("a"), facts("a", { resultJob: "b", resultStartedFrom: "a" }))).toMatchObject({
      pendingUrlWrite: "b",
      handledResult: "b",
    });
  });

  it("leaves a link opened mid-run in the URL, and counts the new result as dealt with", () => {
    expect(step(startState("a"), facts("x", { resultJob: "b", resultStartedFrom: "a" }))).toMatchObject({
      pendingUrlWrite: null,
      handledResult: "b",
      view: { kind: "reading", job: "x" },
    });
  });

  it("writes a result once: Back to the job its run started from then shows that job", () => {
    expect(step(startState("b"), facts("a", { resultJob: "b", resultStartedFrom: "a" }))).toMatchObject({
      pendingUrlWrite: null,
      view: { kind: "reading", job: "a" },
    });
  });

  it("puts the task's result back in a URL with no job, new or not, and one whose run's start is unknown", () => {
    expect(step(startState("b"), facts(null, { resultJob: "b" })).pendingUrlWrite).toBe("b");
    expect(step(startState(null), facts("x", { resultJob: "b", resultStartedFrom: undefined })).pendingUrlWrite).toBe(
      "b",
    );
  });
});
