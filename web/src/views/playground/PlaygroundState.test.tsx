import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { api, ApiError } from "@/api/client";
import type { Jobs } from "@/session/jobs";
import { createJobs } from "@/session/jobs";
import type { PlaygroundStore } from "@/session/playgroundStore";
import { createPlaygroundStore } from "@/session/playgroundStore";
import { makeExtract, makeJob, makeMeta } from "@/test/fixtures";

import { finishWith, playgroundPage } from "./playground.test-utils";

beforeEach(() => {
  history.replaceState(null, "", "/#/playground");
  vi.spyOn(api, "datasets").mockResolvedValue([]);
});

const meta = makeMeta();
const page = (jobs: Jobs, store: PlaygroundStore = createPlaygroundStore()) => playgroundPage(meta, jobs, store);
const sample = () => screen.getByRole<HTMLSelectElement>("combobox", { name: "or use a sample" });
const profile = () => screen.getByRole<HTMLSelectElement>("combobox", { name: "Pipeline profile" });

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

  it("puts the result's job in the address, and fetches that result again after a reload", async () => {
    const jobs = createJobs();
    const shown = render(page(jobs));
    await finishWith(jobs, makeExtract({ run_id: "r1" }), "job-7");
    await waitFor(() => expect(window.location.hash).toBe("#/playground?job=job-7"));
    shown.unmount();

    const follow = vi.spyOn(api, "followExtractJob").mockResolvedValue(makeExtract({ run_id: "r1" }));
    const reloaded = createJobs(); // a reload: no result held, the URL names its job
    render(page(reloaded));
    expect(follow.mock.calls[0]?.[0]).toBe("job-7");
    await waitFor(() => expect(reloaded.extraction.getState()).toMatchObject({ resultId: "job-7" }));
    expect(reloaded.extraction.getState().result?.run_id).toBe("r1");
  });

  it("follows the address: a link or Back to another job's result fetches that one", async () => {
    const jobs = createJobs();
    render(page(jobs));
    await finishWith(jobs, makeExtract({ run_id: "r1" }), "job-1");
    await waitFor(() => expect(window.location.hash).toBe("#/playground?job=job-1"));
    const follow = vi.spyOn(api, "followExtractJob").mockResolvedValue(makeExtract({ run_id: "r2" }));
    act(() => {
      history.pushState(null, "", "/#/playground?job=job-2");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await waitFor(() => expect(jobs.extraction.getState().result?.run_id).toBe("r2"));
    expect(follow.mock.lastCall?.[0]).toBe("job-2");
    expect(window.location.hash).toBe("#/playground?job=job-2"); // not written back to job-1
  });

  it("reopens a job from the address with its own settings, leaving the setup shown as it is", async () => {
    history.replaceState(null, "", "/#/playground?job=job-9");
    vi.spyOn(api, "followExtractJob").mockImplementation((_id, onUpdate) => {
      onUpdate?.(makeJob({ id: "job-9", status: "running", profile: "offline.yaml" }));
      return new Promise(() => {});
    });
    const jobs = createJobs();
    const user = userEvent.setup();
    render(page(jobs));
    expect(jobs.extraction.getState().args).toEqual({ opts: {}, strategy: null }); // not the setup's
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
    // A reload: no result held, the URL names its job, so it is fetched again.
    const follow = vi.spyOn(api, "followExtractJob").mockResolvedValue(makeExtract({ run_id: "r1" }));
    render(page(createJobs(), createPlaygroundStore()));
    await waitFor(() => expect(follow).toHaveBeenCalledWith("job-7", expect.anything(), expect.anything()));
  });
});

describe("Playground result URL, with a run going on", () => {
  const openLink = (job: string) =>
    act(() => {
      history.pushState(null, "", `/#/playground?job=${job}`);
      window.dispatchEvent(new PopStateEvent("popstate"));
    });

  it("fetches a job a link names mid-run once the run ends, keeping the link's job in the URL", async () => {
    let finish!: () => void;
    vi.spyOn(api, "extractJob").mockImplementation(
      () => new Promise((resolve) => (finish = () => resolve(makeExtract({ run_id: "mine" })))),
    );
    const follow = vi.spyOn(api, "followExtractJob").mockResolvedValue(makeExtract({ run_id: "theirs" }));
    const jobs = createJobs();
    render(page(jobs));
    act(() => jobs.extraction.start({ opts: { sample: "a.pdf" }, strategy: "rules" }));
    openLink("job-x");
    expect(follow).not.toHaveBeenCalled(); // one run at a time: it waits
    await act(async () => finish());
    await waitFor(() => expect(follow.mock.lastCall?.[0]).toBe("job-x"));
    await waitFor(() => expect(jobs.extraction.getState().result?.run_id).toBe("theirs"));
    expect(window.location.hash).toBe("#/playground?job=job-x");
  });

  it("follows a link back to a job it fetched before, once another result was shown", async () => {
    const follow = vi.spyOn(api, "followExtractJob").mockResolvedValue(makeExtract({ run_id: "x" }));
    vi.spyOn(api, "extractJob").mockImplementation(async (_opts, onUpdate) => {
      onUpdate?.(makeJob({ id: "job-y", status: "running" }));
      return makeExtract({ run_id: "y" });
    });
    const jobs = createJobs();
    render(page(jobs));
    openLink("job-x");
    await waitFor(() => expect(jobs.extraction.getState().result?.run_id).toBe("x"));
    await act(async () => jobs.extraction.start({ opts: { sample: "a.pdf" }, strategy: "rules" }));
    await waitFor(() => expect(window.location.hash).toBe("#/playground?job=job-y"));
    openLink("job-x"); // back to the first result
    await waitFor(() => expect(follow).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(jobs.extraction.getState().result?.run_id).toBe("x"));
  });

  it("says which job is gone, keeps the link's URL, and never asks for it again in this tab", async () => {
    const jobs = createJobs();
    const store = createPlaygroundStore();
    const first = render(page(jobs, store));
    await finishWith(jobs, makeExtract({ run_id: "r1" }), "job-held"); // a result held
    await waitFor(() => expect(window.location.hash).toBe("#/playground?job=job-held"));
    const follow = vi.spyOn(api, "followExtractJob").mockRejectedValue(new ApiError(404, "unknown job"));
    follow.mockClear(); // finishWith's own call
    openLink("job-gone");
    expect(await screen.findByText(/Job job-gone is no longer on the server/)).toBeTruthy();
    await act(async () => {});
    expect(follow).toHaveBeenCalledTimes(1);
    expect(window.location.hash).toBe("#/playground?job=job-gone"); // not rewritten to the held result
    first.unmount(); // another page, and back: not asked again, still said
    const second = render(page(jobs, store));
    expect(screen.getByText(/Job job-gone is no longer on the server/)).toBeTruthy();
    second.unmount();
    render(page(createJobs(), createPlaygroundStore())); // a reload: the store remembers it for the tab
    expect(await screen.findByText(/is no longer on the server/)).toBeTruthy();
    await act(async () => {});
    expect(follow).toHaveBeenCalledTimes(1);
  });

  /** A run the page started, still going; `finish` ends it with result `runId`. */
  function runGoingOn(jobs: Jobs, id: string, runId: string): { finish: () => Promise<void> } {
    let end!: () => void;
    vi.spyOn(api, "extractJob").mockImplementation(
      (_opts, onUpdate) =>
        new Promise((resolve) => {
          onUpdate?.(makeJob({ id, status: "running" }));
          end = () => resolve(makeExtract({ run_id: runId }));
        }),
    );
    act(() => jobs.extraction.start({ opts: { sample: "a.pdf" }, strategy: "rules" }));
    return { finish: () => act(async () => end()) };
  }

  it("keeps the run's own result after a reload mid-run, not the previous one the URL named", async () => {
    const follow = vi.spyOn(api, "followExtractJob");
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
      return id === "job-y"
        ? new Promise((resolve) => (finishY = () => resolve(makeExtract({ run_id: "Y" }))))
        : Promise.resolve(makeExtract({ run_id: "X" }));
    });
    const reloaded = createJobs();
    reloaded.resumeFollowed();
    render(page(reloaded, createPlaygroundStore()));
    await act(async () => finishY());
    await waitFor(() => expect(window.location.hash).toBe("#/playground?job=job-y"));
    expect(reloaded.extraction.getState().result?.run_id).toBe("Y");
    expect(follow.mock.calls.map((c) => c[0])).toEqual(["job-x", "job-y"]); // job-x: finishWith's
  });

  it("keeps the run's own result after a reload mid-run with nothing kept of the URL (an older tab)", async () => {
    history.replaceState(null, "", "/#/playground?job=job-x");
    sessionStorage.setItem(
      "agx.jobs",
      JSON.stringify({ version: 1, value: { extraction: { id: "job-y", args: { opts: {}, strategy: "rules" } } } }),
    );
    let finishY!: () => void;
    const follow = vi.spyOn(api, "followExtractJob").mockImplementation((id, onUpdate) => {
      onUpdate?.(makeJob({ id, status: "running" }));
      return id === "job-y"
        ? new Promise((resolve) => (finishY = () => resolve(makeExtract({ run_id: "Y" }))))
        : Promise.resolve(makeExtract({ run_id: "X" }));
    });
    const jobs = createJobs();
    jobs.resumeFollowed(); // App's effect, before the page mounts
    render(page(jobs, createPlaygroundStore()));
    await act(async () => finishY());
    await waitFor(() => expect(window.location.hash).toBe("#/playground?job=job-y"));
    expect(jobs.extraction.getState().result?.run_id).toBe("Y");
    expect(follow.mock.calls.map((c) => c[0])).toEqual(["job-y"]);
  });

  it("keeps the run's own result after leaving mid-run and coming Back to the previous result's URL", async () => {
    const follow = vi.spyOn(api, "followExtractJob");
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
    expect(jobs.extraction.getState().result?.run_id).toBe("Y");
    expect(follow).toHaveBeenCalledTimes(1); // finishWith's: job-x is not fetched again
  });
});
