import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { api, ApiError } from "@/api/client";
import { JOB_CANCELLED } from "@/api/pollJob";
import type { ExtractResponse, Field, JobStatus } from "@/api/types";
import type { Jobs } from "@/session/jobs";
import { createJobs } from "@/session/jobs";
import { createPlaygroundStore } from "@/session/playgroundStore";
import { violations } from "@/test/axe";
import { makeExtract, makeJob, makeMeta } from "@/test/fixtures";

import { finishWith, playgroundPage } from "./playground.test-utils";

// The server's own JSON (the API contract's recording), with three pages and one field on each.
// The field on page 2 is the one sent for review.
const base = makeExtract();
const meta = makeMeta();
const onPage = (page: number): Field => ({ ...base.report.fields[0]!, path: `donor_details.f${page}`, page });
const result = (runId: string): ExtractResponse => ({
  ...base,
  run_id: runId,
  golden: null,
  pages: [1, 2, 3].map((number) => ({ ...base.pages[0]!, number })),
  report: {
    ...base.report,
    issues: [],
    unread: [],
    fields: [onPage(1), onPage(2), onPage(3)],
    metrics: { ...base.report.metrics, review: { ...base.report.metrics.review, flagged_paths: ["donor_details.f2"] } },
  },
});

const page = (jobs: Jobs, store = defaultStore) => playgroundPage(meta, jobs, store);
let defaultStore = createPlaygroundStore();
beforeEach(() => {
  defaultStore = createPlaygroundStore();
  history.replaceState(null, "", "/#/playground");
});
const pageShown = () => screen.getByRole("button", { current: "page" }).textContent;

describe("Playground", () => {
  it("opens a result that arrived while the page was away on its first page to review, once", async () => {
    const jobs = createJobs();
    render(page(jobs)).unmount(); // start a run, then leave the page
    await finishWith(jobs, result("run-1"));
    const back = render(page(jobs));
    expect(pageShown()).toBe("2");
    screen.getByText(/first page with a field to review/);
    back.unmount();
    // Already opened: coming back again starts the panels as they start, on page 1.
    render(page(jobs));
    expect(pageShown()).toBe("1");
  });

  it("turns pages with the arrow keys anywhere in the result, stopping at the ends", async () => {
    const jobs = createJobs();
    render(page(jobs));
    await finishWith(jobs, result("run-2")); // extracted while the page is shown
    const split = screen.getByRole("region", { name: "Result" });
    fireEvent.keyDown(split, { key: "ArrowRight" });
    expect(pageShown()).toBe("3");
    fireEvent.keyDown(split, { key: "ArrowRight" });
    expect(pageShown()).toBe("3");
    fireEvent.keyDown(split, { key: "ArrowLeft" });
    fireEvent.keyDown(split, { key: "ArrowLeft" });
    fireEvent.keyDown(split, { key: "ArrowLeft" });
    expect(pageShown()).toBe("1");
  });

  const tabShown = () => screen.getByRole("tab", { selected: true }).textContent;
  const rowOf = (path: string) => document.querySelector<HTMLElement>(`[data-path="${path}"]`);

  it("locates a field from the summary: the Fields tab, on the field's page, its row open", async () => {
    const jobs = createJobs();
    render(page(jobs));
    await finishWith(jobs, result("run-4"));
    fireEvent.keyDown(screen.getByRole("region", { name: "Result" }), { key: "ArrowRight" });
    fireEvent.click(screen.getByRole("tab", { name: /^JSON/ }));
    expect([pageShown(), tabShown()]).toEqual(["3", "JSON"]);
    fireEvent.click(screen.getByRole("button", { name: /sent for review/ })); // the field on page 2
    expect(pageShown()).toBe("2");
    expect(tabShown()).toMatch(/^Fields/);
    expect(rowOf("donor_details.f2")).toHaveAttribute("aria-expanded", "true");
  });

  it("locates a field from the Checks tab, staying there, and opens it in Fields", async () => {
    const jobs = createJobs();
    render(page(jobs));
    const issue = {
      severity: "warning" as const,
      code: "ODD",
      message: "looks odd",
      path: "donor_details.f3",
      agent: "validation",
    };
    const withIssue = result("run-5");
    await finishWith(jobs, { ...withIssue, report: { ...withIssue.report, issues: [issue] } });
    fireEvent.click(screen.getByRole("tab", { name: /^Checks/ }));
    const row = within(screen.getByRole("tabpanel")).getByRole("button", { expanded: false });
    fireEvent.click(row);
    expect(pageShown()).toBe("3"); // the page turns to the field
    expect(tabShown()).toMatch(/^Checks/); // and the list stays
    expect(row).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(screen.getByRole("button", { name: "Open field" }));
    expect(tabShown()).toMatch(/^Fields/);
    expect(rowOf("donor_details.f3")).toHaveAttribute("aria-expanded", "true");
  });

  it("opens a new result afresh: its first page to review, on Fields", async () => {
    const jobs = createJobs();
    render(page(jobs));
    await finishWith(jobs, result("run-6"));
    fireEvent.keyDown(screen.getByRole("region", { name: "Result" }), { key: "ArrowRight" });
    fireEvent.click(screen.getByRole("tab", { name: /^Checks/ }));
    expect([pageShown(), tabShown()]).toEqual(["3", "Checks0"]);
    await finishWith(jobs, result("run-7"), "job-2");
    expect(pageShown()).toBe("2");
    expect(tabShown()).toMatch(/^Fields/);
    screen.getByText(/first page with a field to review/);
  });

  it("marks the result shown as the previous one while a new extraction runs", async () => {
    vi.spyOn(api, "extractJob").mockReturnValue(new Promise(() => {})); // still running
    const jobs = createJobs();
    await finishWith(jobs, result("run-3"));
    render(page(jobs));
    expect(screen.queryByText(/is the previous result/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Extract" }));
    expect((await screen.findByText(/Below is the previous result/)).textContent).toContain(base.filename);
    const previous = document.querySelector<HTMLElement>('section[aria-label="Result"]')!;
    expect(previous.classList.contains("is-previous")).toBe(true);
    // Looked at, not used: nothing in it (Save case, its tabs) can be reached or pressed meanwhile.
    expect(previous.hasAttribute("inert")).toBe(true);
    expect(await violations()).toEqual([]);
  });

  it("keeps Extract off with no PDF and no sample to extract, until a PDF is dropped", () => {
    const extract = vi.spyOn(api, "extractJob");
    render(playgroundPage(makeMeta({ samples: [], default_sample: null }), createJobs(), defaultStore));
    const button = screen.getByRole("button", { name: "Extract" });
    expect(button).toHaveAttribute("aria-disabled", "true");
    screen.getByText(/this server has no samples/);
    fireEvent.click(button);
    expect(extract).not.toHaveBeenCalled();
    const pdf = new File(["%PDF"], "mine.pdf", { type: "application/pdf" });
    fireEvent.drop(screen.getByRole("button", { name: /Drop a PDF/ }), { dataTransfer: { files: [pdf] } });
    expect(screen.getByRole("button", { name: "Extract" }).hasAttribute("aria-disabled")).toBe(false);
  });

  it("cancels the extraction on the server, and says so once it has stopped", async () => {
    let update!: (job: JobStatus) => void;
    let end!: (failure: unknown) => void;
    vi.spyOn(api, "extractJob").mockImplementation(
      (_opts, onUpdate) =>
        new Promise((_resolve, reject) => {
          update = (job) => onUpdate?.(job);
          end = reject;
        }),
    );
    const cancel = vi.spyOn(api, "cancelJob").mockResolvedValue(makeJob({ status: "cancelled" }));
    render(page(createJobs()));
    const regions = screen.getAllByRole("status"); // the note's region is there before the note
    fireEvent.click(screen.getByRole("button", { name: "Extract" }));
    act(() => update(makeJob({ id: "x1", status: "queued", position: 1 })));
    screen.getByRole("button", { name: /Queued, 1 ahead/ });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(cancel).toHaveBeenCalledWith("x1");
    screen.getByRole("button", { name: /Stopping/ });
    expect(screen.queryByRole("button", { name: "Extract" })).toBeNull(); // nothing new until it stops
    await act(async () => end(new ApiError(200, "cancelled before it ran", JOB_CANCELLED)));
    expect(regions).toContain(screen.getByText("Cancelled: the extraction stopped before it finished."));
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Extract" }).disabled).toBe(false);
  });
});
