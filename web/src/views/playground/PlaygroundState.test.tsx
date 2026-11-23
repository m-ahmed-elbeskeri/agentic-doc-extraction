import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { api, ApiError } from "@/api/client";
import { JOB_CANCELLED, JOB_LOST } from "@/api/pollJob";
import type { ExtractResponse, JobStatus } from "@/api/types";
import type { Jobs } from "@/session/jobs";
import { createJobs } from "@/session/jobs";
import type { PlaygroundStore } from "@/session/playgroundStore";
import { createPlaygroundStore } from "@/session/playgroundStore";
import { makeExtract, makeJob, makeMeta } from "@/test/fixtures";

import { finishWith, jobAnswer, playgroundPage } from "./playground.test-utils";

beforeEach(() => {
  history.replaceState(null, "", "/#/playground");
  vi.spyOn(api, "datasets").mockResolvedValue([]);
});

const meta = makeMeta();
const page = (jobs: Jobs, store: PlaygroundStore = createPlaygroundStore()) => playgroundPage(meta, jobs, store);
const sample = () => screen.getByRole<HTMLSelectElement>("combobox", { name: "or use a sample" });
const profile = () => screen.getByRole<HTMLSelectElement>("combobox", { name: "Pipeline profile" });
/** The run whose result is shown, from its page image's address (/api/runs/<run>/pages/<n>). */
const shownRun = () =>
  /\/api\/runs\/([^/]+)\/pages\//.exec(document.querySelector("img")?.getAttribute("src") ?? "")?.[1] ?? null;
/** A link to a job, or Back to one: the URL changes and popstate follows. */
const openLink = (job: string) =>
  act(() => {
    history.pushState(null, "", `/#/playground?job=${job}`);
    window.dispatchEvent(new PopStateEvent("popstate"));
  });

describe("Playground state", () => {
  it("shows the setup it was left with when it comes back", async () => {
    const jobs = createJobs();
    const user = userEvent.setup();
    const first = render(page(jobs));
    await user.selectOptions(sample(), "DataExtractionSmallForTest.pdf");
    await user.selectOptions(profile(), "offline.yaml");
    first.unmount(); // leave the page
    render(page(jobs));
    expect(sample().value).toBe("DataExtractionSmallForTest.pdf");
    expect(profile().value).toBe("offline.yaml");
  });

  it("restores the setup after a reload, saying the uploaded PDF must be chosen again", () => {
    sessionStorage.setItem(
      "agx.playground",
      JSON.stringify({
        version: 1,
        value: {
          sample: "DataExtractionSmallForTest.pdf",
          profile: "offline.yaml",
          overrides: {},
          fileName: "mine.pdf",
        },
      }),
    );
    render(page(createJobs()));
    expect(sample().value).toBe("DataExtractionSmallForTest.pdf");
    expect(screen.getByText(/mine\.pdf was chosen before the page reloaded/)).toBeTruthy();
  });

  it("can go back to the sample shown after a PDF was dropped", async () => {
    const user = userEvent.setup();
    render(page(createJobs()));
    const zone = screen.getByRole("button", { name: /Drop a PDF/ });
    const input = zone.querySelector<HTMLInputElement>("input[type=file]")!;
    await user.upload(input, new File(["%PDF"], "form.pdf", { type: "application/pdf" }));
    expect(screen.getByText("form.pdf")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Remove form.pdf and use the sample" }));
    expect(screen.queryByText("form.pdf")).toBeNull();
    expect(screen.getByText("Drop a PDF here or click to choose")).toBeTruthy();
  });

  it("puts the result's job in the address, and a reload shows that result without running anything", async () => {
    const jobs = createJobs();
    const shown = render(page(jobs));
    await finishWith(jobs, makeExtract({ run_id: "r1" }), "job-7");
    await waitFor(() => expect(window.location.hash).toBe("#/playground?job=job-7"));
    shown.unmount();

    const read = vi.spyOn(api, "extractionJob").mockResolvedValue(jobAnswer("job-7", makeExtract({ run_id: "r1" })));
    const follow = vi.spyOn(api, "followExtractJob");
    follow.mockClear();
    const reloaded = createJobs(); // a reload: no result held, the URL names its job
    render(page(reloaded));
    await waitFor(() => expect(shownRun()).toBe("r1"));
    expect(read.mock.calls[0]?.[0]).toBe("job-7");
    // Shown, not run again: no extraction running, nothing to cancel, Extract free for a new one.
    expect(follow).not.toHaveBeenCalled();
    expect(reloaded.extraction.getState().running).toBe(false);
    expect(screen.queryByRole("button", { name: /Cancel/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Extract" })).toBeTruthy();
  });

  it("follows the address: a link or Back to another job's result shows that one", async () => {
    const jobs = createJobs();
    render(page(jobs));
    await finishWith(jobs, makeExtract({ run_id: "r1" }), "job-1");
    await waitFor(() => expect(window.location.hash).toBe("#/playground?job=job-1"));
    const read = vi.spyOn(api, "extractionJob").mockResolvedValue(jobAnswer("job-2", makeExtract({ run_id: "r2" })));
    openLink("job-2");
    await waitFor(() => expect(shownRun()).toBe("r2"));
    expect(read.mock.lastCall?.[0]).toBe("job-2");
    expect(window.location.hash).toBe("#/playground?job=job-2"); // not written back to job-1
    openLink("job-1"); // Back: the task's own result again
    await waitFor(() => expect(shownRun()).toBe("r1"));
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("follows a linked job still running, with its own settings, leaving the setup shown as it is", async () => {
    history.replaceState(null, "", "/#/playground?job=job-9");
    vi.spyOn(api, "extractionJob").mockResolvedValue(jobAnswer("job-9", undefined, "running"));
    vi.spyOn(api, "followExtractJob").mockImplementation((_id, onUpdate) => {
      onUpdate?.(makeJob({ id: "job-9", status: "running", profile: "offline.yaml" }));
      return new Promise(() => {});
    });
    const jobs = createJobs();
    const user = userEvent.setup();
    render(page(jobs));
    await waitFor(() => expect(jobs.extraction.getState().running).toBe(true));
    expect(jobs.extraction.getState().args).toEqual({ opts: {}, strategy: null, from: "job-9" }); // not the setup's
    expect(screen.getByRole("button", { name: /Cancel/ })).toBeTruthy(); // its progress and Cancel show
    // The job kept for a reload holds none of the setup either.
    const kept = JSON.parse(sessionStorage.getItem("agx.jobs") ?? "{}") as {
      value?: { extraction?: { args: { opts: object } } };
    };
    expect(kept.value?.extraction?.args.opts).toEqual({});
    await user.selectOptions(sample(), "DataExtractionSmallForTest.pdf");
    expect(sample().value).toBe("DataExtractionSmallForTest.pdf"); // the setup is the user's still
    expect(jobs.extraction.getState().args?.opts).toEqual({});
  });
});

describe("Playground result URL, coming back by the sidebar", () => {
  it("puts the result's job back in a plain #/playground, so a reload still finds it", async () => {
    const jobs = createJobs();
    const store = createPlaygroundStore();
    const first = render(page(jobs, store));
    await finishWith(jobs, makeExtract({ run_id: "r1" }), "job-7");
    await waitFor(() => expect(window.location.hash).toBe("#/playground?job=job-7"));
    first.unmount();
    history.pushState(null, "", "/#/runs"); // another page
    history.pushState(null, "", "/#/playground"); // the sidebar's Playground link: no job
    render(page(jobs, store));
    await waitFor(() => expect(window.location.hash).toBe("#/playground?job=job-7"));
    cleanup();
    // A reload: no result held, the URL names its job, so it is read again.
    const read = vi.spyOn(api, "extractionJob").mockResolvedValue(jobAnswer("job-7", makeExtract({ run_id: "r1" })));
    render(page(createJobs(), createPlaygroundStore()));
    await waitFor(() => expect(shownRun()).toBe("r1"));
    expect(read.mock.calls[0]?.[0]).toBe("job-7");
  });
});

describe("Playground result URL, with a run going on", () => {
  /** A run started from the page, still going; `finish` ends it with result `runId`. */
  function runGoingOn(jobs: Jobs, id: string, runId: string): { finish: () => Promise<void> } {
    let end!: () => void;
    vi.spyOn(api, "extractJob").mockImplementation(
      (_opts, onUpdate) =>
        new Promise((resolve) => {
          onUpdate?.(makeJob({ id, status: "running" }));
          end = () => resolve(makeExtract({ run_id: runId }));
        }),
    );
    const from = new URLSearchParams(window.location.hash.split("?")[1]).get("job");
    act(() => jobs.extraction.start({ opts: { sample: "a.pdf" }, strategy: "rules", from }));
    return { finish: () => act(async () => end()) };
  }

  it("shows a job a link names mid-run at once, and keeps it in the URL when the run ends", async () => {
    vi.spyOn(api, "extractionJob").mockResolvedValue(jobAnswer("job-x", makeExtract({ run_id: "theirs" })));
    const jobs = createJobs();
    render(page(jobs));
    const run = runGoingOn(jobs, "job-mine", "mine");
    openLink("job-x");
    await waitFor(() => expect(shownRun()).toBe("theirs")); // not held back by the run
    await run.finish();
    expect(jobs.extraction.getState().result?.run_id).toBe("mine");
    await act(async () => {});
    expect(window.location.hash).toBe("#/playground?job=job-x");
    expect(shownRun()).toBe("theirs");
  });

  it("shows a job a link named before from what it read, once another result was shown", async () => {
    const read = vi.spyOn(api, "extractionJob").mockResolvedValue(jobAnswer("job-x", makeExtract({ run_id: "x" })));
    const jobs = createJobs();
    render(page(jobs));
    openLink("job-x");
    await waitFor(() => expect(shownRun()).toBe("x"));
    const run = runGoingOn(jobs, "job-y", "y");
    await run.finish();
    await waitFor(() => expect(window.location.hash).toBe("#/playground?job=job-y"));
    await waitFor(() => expect(shownRun()).toBe("y"));
    openLink("job-x"); // back to the first result
    await waitFor(() => expect(shownRun()).toBe("x"));
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("says which job is gone, keeps the link's URL, and does not ask again while the page is open", async () => {
    const jobs = createJobs();
    const store = createPlaygroundStore();
    const first = render(page(jobs, store));
    await finishWith(jobs, makeExtract({ run_id: "r1" }), "job-held"); // a result held
    await waitFor(() => expect(window.location.hash).toBe("#/playground?job=job-held"));
    const read = vi.spyOn(api, "extractionJob").mockRejectedValue(new ApiError(404, "unknown job"));
    openLink("job-gone");
    expect(await screen.findByText(/Job job-gone is no longer on the server/)).toBeTruthy();
    expect(read).toHaveBeenCalledTimes(1);
    expect(window.location.hash).toBe("#/playground?job=job-gone"); // not rewritten to the held result
    expect(jobs.extraction.getState().running).toBe(false); // nothing run for it
    first.unmount(); // another page, and back: not asked again, still said
    render(page(jobs, store));
    expect(screen.getByText(/Job job-gone is no longer on the server/)).toBeTruthy();
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("says why a linked job that failed has no result", async () => {
    vi.spyOn(api, "extractionJob").mockResolvedValue(jobAnswer("job-f", undefined, "failed"));
    history.replaceState(null, "", "/#/playground?job=job-f");
    render(page(createJobs()));
    expect(await screen.findByText("Job job-f failed: the OCR engine crashed.")).toBeTruthy();
  });

  it("keeps the run's own result after a reload mid-run, not the previous one the URL named", async () => {
    const follow = vi.spyOn(api, "followExtractJob");
    vi.spyOn(api, "extractionJob").mockResolvedValue(jobAnswer("job-x", makeExtract({ run_id: "X" })));
    const jobs = createJobs();
    const first = render(page(jobs));
    await finishWith(jobs, makeExtract({ run_id: "X" }), "job-x");
    await waitFor(() => expect(window.location.hash).toBe("#/playground?job=job-x"));
    runGoingOn(jobs, "job-y", "Y");
    expect(window.location.hash).toBe("#/playground?job=job-x"); // the previous result, still shown
    first.unmount();
    jobs.dispose(); // the reload: the page goes, the job runs on, kept for the tab

    let finishY!: () => void;
    follow.mockImplementation((id, onUpdate) => {
      onUpdate?.(makeJob({ id, status: "running" }));
      return new Promise((resolve) => (finishY = () => resolve(makeExtract({ run_id: "Y" }))));
    });
    const reloaded = createJobs();
    reloaded.resumeFollowed();
    render(page(reloaded, createPlaygroundStore()));
    await act(async () => finishY());
    await waitFor(() => expect(window.location.hash).toBe("#/playground?job=job-y"));
    await waitFor(() => expect(shownRun()).toBe("Y"));
    expect(follow.mock.calls.map((c) => c[0])).toEqual(["job-x", "job-y"]); // job-x: finishWith's
  });

  it("keeps the run's own result after a reload mid-run kept by an older version (its start unknown)", async () => {
    history.replaceState(null, "", "/#/playground?job=job-x");
    sessionStorage.setItem(
      "agx.jobs",
      JSON.stringify({ version: 1, value: { extraction: { id: "job-y", args: { opts: {}, strategy: "rules" } } } }),
    );
    vi.spyOn(api, "extractionJob").mockResolvedValue(jobAnswer("job-x", makeExtract({ run_id: "X" })));
    let finishY!: () => void;
    const follow = vi.spyOn(api, "followExtractJob").mockImplementation((id, onUpdate) => {
      onUpdate?.(makeJob({ id, status: "running" }));
      return new Promise((resolve) => (finishY = () => resolve(makeExtract({ run_id: "Y" }))));
    });
    const jobs = createJobs();
    jobs.resumeFollowed(); // App's effect, before the page mounts
    render(page(jobs, createPlaygroundStore()));
    await act(async () => finishY());
    await waitFor(() => expect(window.location.hash).toBe("#/playground?job=job-y"));
    await waitFor(() => expect(shownRun()).toBe("Y"));
    expect(follow.mock.calls.map((c) => c[0])).toEqual(["job-y"]);
  });

  it("keeps the run's own result after leaving mid-run and coming Back to the previous result's URL", async () => {
    const read = vi.spyOn(api, "extractionJob");
    const jobs = createJobs();
    const store = createPlaygroundStore();
    const first = render(page(jobs, store));
    await finishWith(jobs, makeExtract({ run_id: "X" }), "job-x");
    await waitFor(() => expect(window.location.hash).toBe("#/playground?job=job-x"));
    const run = runGoingOn(jobs, "job-y", "Y");
    history.pushState(null, "", "/#/evaluate"); // another page
    first.unmount();
    await run.finish(); // while the page is away
    history.pushState(null, "", "/#/playground?job=job-x"); // Back
    render(page(jobs, store));
    await waitFor(() => expect(window.location.hash).toBe("#/playground?job=job-y"));
    await waitFor(() => expect(shownRun()).toBe("Y"));
    expect(read).not.toHaveBeenCalled(); // job-x is not read again
  });
});

describe("Playground result reopened from the address", () => {
  const base = makeExtract();
  // One page, with one field on it, so the field's row is shown as the result opens.
  const withField = (runId: string): ExtractResponse => ({
    ...base,
    run_id: runId,
    golden: null,
    pages: [base.pages[0]!],
    report: {
      ...base.report,
      issues: [],
      unread: [],
      fields: [{ ...base.report.fields[0]!, path: "donor_details.name", page: 1 }],
      metrics: { ...base.report.metrics, review: { ...base.report.metrics.review, flagged_paths: [] } },
    },
  });
  const row = () => document.querySelector<HTMLElement>('[data-path="donor_details.name"]')!;
  const agentPressed = () => document.querySelector('[data-agent][aria-pressed="true"]');
  const chooseBoth = () => {
    fireEvent.click(row());
    fireEvent.click(document.querySelector<HTMLElement>("[data-agent]")!);
    expect(row().getAttribute("aria-expanded")).toBe("true");
    expect(agentPressed()).not.toBeNull();
  };

  it("opens another result with no field or agent left selected, by a link and by Back", async () => {
    const read = vi
      .spyOn(api, "extractionJob")
      .mockImplementation(async (id) => jobAnswer(id, withField(id === "job-1" ? "r1" : "r2")));
    render(page(createJobs()));
    openLink("job-1");
    await waitFor(() => expect(shownRun()).toBe("r1"));
    chooseBoth();
    openLink("job-2"); // a link to another result
    await waitFor(() => expect(shownRun()).toBe("r2"));
    expect(row().getAttribute("aria-expanded")).toBe("false");
    expect(agentPressed()).toBeNull();
    chooseBoth();
    openLink("job-1"); // Back to the first one
    await waitFor(() => expect(shownRun()).toBe("r1"));
    expect(read).toHaveBeenCalledTimes(2); // the first one from what was read
    expect(row().getAttribute("aria-expanded")).toBe("false");
    expect(agentPressed()).toBeNull();
  });
});

describe("Playground setup, meta reloaded", () => {
  const profileFile = (file: string, tracing = false) => ({
    ...meta.profiles[0]!,
    file,
    name: file,
    tracing,
    ready: true,
  });

  it("shows and uses the first-load fallback when the chosen sample and profile are gone", async () => {
    const extract = vi.spyOn(api, "extractJob").mockImplementation(() => new Promise(() => {}));
    const jobs = createJobs();
    const store = createPlaygroundStore();
    const user = userEvent.setup();
    const shown = render(playgroundPage(meta, jobs, store));
    await user.selectOptions(sample(), "DataExtractionSmallForTest.pdf");
    await user.selectOptions(profile(), "offline-300dpi.yaml");
    const reloaded = makeMeta({
      samples: ["new.pdf", "other.pdf"],
      default_sample: "other.pdf",
      profiles: [profileFile("tracing-langfuse.yaml", true), profileFile("plain.yaml")],
      default_profile: "tracing-langfuse.yaml",
    });
    shown.rerender(playgroundPage(reloaded, jobs, store));
    expect(sample().value).toBe("other.pdf");
    expect(profile().value).toBe("plain.yaml");
    await user.click(screen.getByRole("button", { name: "Extract" }));
    expect(extract.mock.lastCall?.[0]).toMatchObject({ sample: "other.pdf", profile: "plain.yaml" });
  });

  it("keeps a chosen sample and profile the reloaded meta still offers", async () => {
    const jobs = createJobs();
    const store = createPlaygroundStore();
    const user = userEvent.setup();
    const shown = render(playgroundPage(meta, jobs, store));
    await user.selectOptions(sample(), "DataExtractionSmallForTest.pdf");
    await user.selectOptions(profile(), "offline-300dpi.yaml");
    const reloaded = makeMeta({
      samples: ["DataExtractionSmallForTest.pdf", "new.pdf"],
      default_sample: "new.pdf",
      profiles: [profileFile("plain.yaml"), profileFile("offline-300dpi.yaml")],
      default_profile: "plain.yaml",
    });
    shown.rerender(playgroundPage(reloaded, jobs, store));
    expect(sample().value).toBe("DataExtractionSmallForTest.pdf");
    expect(profile().value).toBe("offline-300dpi.yaml");
  });
});

describe("Playground, a linked job that ends without a result", () => {
  /** The URL names job-9, read as running; following it ends with `ending` a few ms later. */
  async function linkedRunningThenEnds(ending: Error, finalRead: () => Promise<JobStatus<ExtractResponse>>) {
    history.replaceState(null, "", "/#/playground?job=job-9");
    let reads = 0;
    vi.spyOn(api, "extractionJob").mockImplementation(() =>
      ++reads === 1 ? Promise.resolve(jobAnswer("job-9", undefined, "running")) : finalRead(),
    );
    const follow = vi
      .spyOn(api, "followExtractJob")
      .mockImplementation(() => new Promise((_resolve, reject) => setTimeout(() => reject(ending), 5)));
    const jobs = createJobs();
    render(page(jobs));
    // Long enough for a loop to show itself many times over.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    return { jobs, follow };
  }
  const cancelled = () => Promise.resolve(jobAnswer("job-9", undefined, "cancelled"));

  it.each([
    [
      "cancelled",
      new ApiError(200, null, JOB_CANCELLED, "cancelled"),
      cancelled,
      "Job job-9 was cancelled before it finished.",
    ],
    [
      "failed",
      new ApiError(200, "the OCR engine crashed", "job_failed", "the OCR engine crashed"),
      () => Promise.resolve(jobAnswer("job-9", undefined, "failed")),
      "Job job-9 failed: the OCR engine crashed.",
    ],
    [
      "gone from the server",
      new ApiError(404, "unknown job"),
      () => Promise.reject(new ApiError(404, "unknown job")),
      "Job job-9 is no longer on the server (it was restarted).",
    ],
    [
      "lost track of",
      new ApiError(0, "job-9", JOB_LOST, "lost track of job job-9; it may still be running"),
      () => Promise.resolve(jobAnswer("job-9", undefined, "running")),
      "Lost track of job job-9: it may still be running on the server.",
    ],
  ])("follows it once when it ends %s, and says why", async (_how, ending, finalRead, says) => {
    const { jobs, follow } = await linkedRunningThenEnds(ending, finalRead);
    expect(follow).toHaveBeenCalledTimes(1);
    expect(jobs.extraction.getState().running).toBe(false);
    expect(screen.getByText(says)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Cancel/ })).toBeNull();
    expect(window.location.hash).toBe("#/playground?job=job-9");
  });

  it("says a linked job still running waits for the user's own run, then follows it", async () => {
    vi.spyOn(api, "extractionJob").mockResolvedValue(jobAnswer("job-9", undefined, "running"));
    let endMine!: () => void;
    vi.spyOn(api, "extractJob").mockImplementation(
      (_opts, onUpdate) =>
        new Promise((resolve) => {
          onUpdate?.(makeJob({ id: "job-mine", status: "running" }));
          endMine = () => resolve(makeExtract({ run_id: "mine" }));
        }),
    );
    const follow = vi.spyOn(api, "followExtractJob").mockReturnValue(new Promise(() => {}));
    const jobs = createJobs();
    render(page(jobs));
    act(() => jobs.extraction.start({ opts: { sample: "a.pdf" }, strategy: "rules", from: null }));
    openLink("job-9");
    expect(
      await screen.findByText(/is still running on the server\. It will be followed here when the current/),
    ).toBeTruthy();
    expect(screen.queryByText(/Reading job job-9/)).toBeNull();
    expect(follow).not.toHaveBeenCalled();
    await act(async () => endMine());
    await waitFor(() => expect(follow).toHaveBeenCalledTimes(1));
    expect(follow.mock.calls[0]?.[0]).toBe("job-9");
    expect(window.location.hash).toBe("#/playground?job=job-9"); // the link stays
  });
});
