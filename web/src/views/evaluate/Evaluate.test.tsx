import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { MockInstance } from "vitest";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { api, ApiError } from "@/api/client";
import { JOB_CANCELLED } from "@/api/pollJob";
import { invalidateDatasets } from "@/api/queries";
import type { Dataset, JobStatus, RunSummary } from "@/api/types";
import { createEvaluateStore, EvaluateStoreContext } from "@/session/evaluateStore";
import { createJobs, JobsContext } from "@/session/jobs";
import {
  makeDataset,
  makeDatasetCase,
  makeDatasetInfo,
  makeEvalResult,
  makeJob,
  makeMeta,
  makeProfile,
  makeRunSummary,
} from "@/test/fixtures";

import { EvaluatePage } from ".";

beforeEach(() => {
  history.replaceState(null, "", "/#/evaluate");
});

const meta = makeMeta({
  profiles: [
    makeProfile({ file: "offline.yaml", name: "Offline", strategy: "rules", values: {} }),
    makeProfile({ file: "offline-300dpi.yaml", name: "Offline 300 dpi", strategy: "rules", values: {} }),
    makeProfile({ file: "vision.yaml", name: "Vision", strategy: "vlm", ready: true, values: {} }),
  ],
  tunables: [],
});
const info = (file: string, isDefault: boolean) =>
  makeDatasetInfo({ file, name: file.replace(".yaml", ""), description: "", cases: 2, default: isDefault });
const dataset = (file: string, ids: string[]): Dataset =>
  makeDataset({
    file,
    name: file.replace(".yaml", ""),
    cases: ids.map((id) => makeDatasetCase({ id, pages: 1, fields: 3 })),
  });
const DATASETS: Record<string, Dataset> = {
  "suite.yaml": dataset("suite.yaml", ["a", "b"]),
  "other.yaml": dataset("other.yaml", ["x", "y", "z"]),
};

/** An earlier run of the Offline profile on `dataset`. */
const past = (name: string, dataset: string, elapsed: number, cases: RunSummary["cases"] = []) =>
  makeRunSummary({
    name,
    config: { file: "offline.yaml", dataset_file: dataset },
    elapsed_s: elapsed,
    usd: 0,
    elapsed_total_s: elapsed,
    usd_total: 0,
    cases,
  });

/** The Evaluate page over two datasets; `runs` is the runs list, or why it fails. */
function renderEvaluate(
  runs: RunSummary[] | Error = [],
  store = createEvaluateStore(),
  datasets = [info("suite.yaml", true), info("other.yaml", false)],
) {
  vi.spyOn(api, "datasets").mockResolvedValue(datasets);
  vi.spyOn(api, "dataset").mockImplementation(async (file) => {
    const found = DATASETS[file ?? "suite.yaml"];
    if (!found) throw new Error(`unknown dataset ${file}`);
    return found;
  });
  if (runs instanceof Error) vi.spyOn(api, "runs").mockRejectedValue(runs);
  else vi.spyOn(api, "runs").mockResolvedValue(runs);
  const evaluate = vi.spyOn(api, "evaluateJob").mockResolvedValue(makeEvalResult({ name: "run-1" }));
  const page = (
    <JobsContext.Provider value={createJobs()}>
      <EvaluateStoreContext.Provider value={store}>
        <EvaluatePage meta={meta} />
      </EvaluateStoreContext.Provider>
    </JobsContext.Provider>
  );
  const view = render(page);
  return { evaluate, page, view };
}
/** Hold the evaluation job: the test reports its summaries and ends it, as the server would. */
function holdJob(evaluate: MockInstance<typeof api.evaluateJob>) {
  let update!: (job: JobStatus) => void;
  let end!: (failure: unknown) => void;
  evaluate.mockImplementation(
    (_body, onUpdate) =>
      new Promise((_resolve, reject) => {
        update = (job) => onUpdate?.(job);
        end = reject;
      }),
  );
  return { update: (job: JobStatus) => update(job), end: (failure: unknown) => end(failure) };
}
/** The summary under the setup, once the dataset is in: its name and case count. */
const summary = (text: RegExp) => screen.findByText(text);
const runButton = () => screen.getByRole<HTMLButtonElement>("button", { name: "Run evaluation" });
const repeatsBox = () => screen.getByRole<HTMLInputElement>("spinbutton", { name: "Runs per document" });
/** Types `text` into the runs-per-document box in place of what it holds. */
async function setRepeats(text: string) {
  const user = userEvent.setup();
  await user.clear(repeatsBox());
  if (text) await user.type(repeatsBox(), text);
}

describe("Evaluate", () => {
  it("keeps the pipeline, its settings and the label when the page is left and shown again", async () => {
    const store = createEvaluateStore();
    const { view } = renderEvaluate([], store);
    await summary(/suite: 2 cases · Offline/);
    fireEvent.change(screen.getByRole("combobox", { name: "Pipeline profile" }), {
      target: { value: "offline-300dpi.yaml" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Run label" }), { target: { value: "try 300 dpi" } });
    await setRepeats("4");
    view.unmount(); // another page
    renderEvaluate([], store);
    expect(screen.getByRole<HTMLSelectElement>("combobox", { name: "Pipeline profile" }).value).toBe(
      "offline-300dpi.yaml",
    );
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Run label" }).value).toBe("try 300 dpi");
    expect(repeatsBox().value).toBe("4");
  });

  it("keeps only a valid runs per document: a bad one left behind comes back as the default", async () => {
    const store = createEvaluateStore();
    const { view } = renderEvaluate([], store);
    await summary(/suite: 2 cases/);
    await setRepeats("30");
    view.unmount();
    renderEvaluate([], store);
    expect(repeatsBox().value).toBe("1");
  });

  it("runs each document once by default, leaving the count out of the request", async () => {
    const { evaluate } = renderEvaluate();
    await summary(/suite: 2 cases/);
    const box = repeatsBox();
    expect(box.value).toBe("1");
    expect([box.min, box.max, box.step]).toEqual(["1", "20", "1"]);
    expect(box).not.toHaveAttribute("aria-invalid");
    fireEvent.click(runButton());
    await waitFor(() => expect(evaluate).toHaveBeenCalled());
    expect(evaluate.mock.calls[0]?.[0]?.repeats).toBeUndefined(); // so it is not on the wire
  });

  it("sends the runs per document asked for, and says so while it runs", async () => {
    const { evaluate } = renderEvaluate();
    holdJob(evaluate);
    await summary(/suite: 2 cases/);
    await setRepeats("3");
    fireEvent.click(runButton());
    expect(evaluate.mock.calls[0]?.[0]).toMatchObject({ dataset_file: "suite.yaml", repeats: 3 });
    await screen.findByText("Running Offline on suite, each document 3 times");
  });

  it.each(["0", "21", ""])("turns the run button off, saying why, while the count is %j", async (text) => {
    const { evaluate } = renderEvaluate([past("here", "suite.yaml", 12)]);
    await screen.findByText(/last run of this pipeline took 12/);
    await setRepeats(text);
    expect(runButton()).toHaveAttribute("aria-disabled", "true");
    const why = screen.getByText("Runs per document must be a whole number from 1 to 20.");
    expect(repeatsBox()).toHaveAttribute("aria-invalid", "true");
    expect(repeatsBox().getAttribute("aria-describedby")).toContain(why.id); // read out with the box
    expect(screen.queryByText(/last run of this pipeline/)).toBeNull(); // no estimate for a count it cannot run
    fireEvent.click(runButton());
    expect(evaluate).not.toHaveBeenCalled();
    await setRepeats("20");
    expect(runButton().getAttribute("aria-disabled")).not.toBe("true");
    expect(screen.queryByText(/must be a whole number/)).toBeNull();
  });

  it("multiplies the estimate by the runs per document, and says so", async () => {
    renderEvaluate([past("here", "suite.yaml", 12)]);
    await screen.findByText(/last run of this pipeline took 12/);
    await setRepeats("3");
    screen.getByText(/about 36(.0)? ?s and .* for 3 runs of each of 2 cases, by the last run/);
  });

  it("explains the runs per document, saying 1 is enough for an offline pipeline", async () => {
    renderEvaluate();
    await summary(/suite: 2 cases · Offline/);
    const hint = () => document.getElementById(repeatsBox().getAttribute("aria-describedby")!.split(" ")[0]!);
    expect(hint()?.textContent).toContain("Each document is run this many times. A model can answer differently");
    expect(hint()?.textContent).toContain("This pipeline is offline (rules, no model)");
    fireEvent.change(screen.getByRole("combobox", { name: "Pipeline profile" }), { target: { value: "vision.yaml" } });
    expect(hint()?.textContent).not.toContain("This pipeline is offline");
    expect(hint()?.textContent).toContain(
      "An offline pipeline gives the same answer every time, so 1 is enough for it.",
    );
  });

  it("runs every case of the chosen dataset, naming none", async () => {
    const { evaluate } = renderEvaluate();
    expect(await summary(/suite: 2 cases · Offline/)).toBeTruthy();
    expect(screen.queryByRole("checkbox")).toBeNull(); // no cases to pick
    fireEvent.click(runButton());
    await waitFor(() => expect(window.location.hash).toBe("#/runs/run-1")); // the new run opens
    const sent = evaluate.mock.calls[0]?.[0];
    expect(sent).toMatchObject({ dataset_file: "suite.yaml", profile: "offline.yaml" });
    expect(sent).not.toHaveProperty("cases");
  });

  it("runs another dataset once it is chosen, counting its cases", async () => {
    const { evaluate } = renderEvaluate();
    await summary(/suite: 2 cases/);
    fireEvent.change(screen.getByRole("combobox", { name: "Dataset" }), { target: { value: "other.yaml" } });
    expect(await summary(/other: 3 cases/)).toBeTruthy();
    fireEvent.click(runButton());
    await waitFor(() => expect(evaluate).toHaveBeenCalled());
    expect(evaluate.mock.calls[0]?.[0]).toMatchObject({ dataset_file: "other.yaml" });
  });

  it("says what the running evaluation was asked to do, whatever the pickers show on return", async () => {
    const { evaluate, page } = renderEvaluate();
    const held = holdJob(evaluate);
    await summary(/suite: 2 cases/);
    fireEvent.change(screen.getByRole("combobox", { name: "Dataset" }), { target: { value: "other.yaml" } });
    await summary(/other: 3 cases/);
    fireEvent.change(screen.getByRole("textbox", { name: "Run label" }), { target: { value: "night" } });
    fireEvent.click(runButton());
    await screen.findByText(`Running Offline on other, labelled "night"`);
    // Kept until the server accepts the run, then cleared: it was this run's.
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Run label" }).value).toBe("night");
    act(() => held.update(makeJob({ id: "e1", kind: "eval", status: "queued", position: 0 })));
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Run label" }).value).toBe("");
    cleanup(); // leave the page, the job still running in App's jobs, and come back
    render(page);
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Run label" }).value).toBe(""); // the form afresh
    await screen.findByText(`Running Offline on other, labelled "night"`);
  });

  it("says the dataset is loading rather than counting 0 cases", async () => {
    renderEvaluate();
    vi.mocked(api.dataset).mockReturnValue(new Promise(() => {}));
    fireEvent.change(await screen.findByRole("combobox", { name: "Dataset" }), { target: { value: "other.yaml" } });
    await screen.findByText(/loading the dataset · Offline/);
    expect(screen.queryByText(/0 cases/)).toBeNull();
  });

  it("keeps the label when the server refuses the run (a full queue)", async () => {
    const { evaluate } = renderEvaluate();
    evaluate.mockRejectedValue(new ApiError(429, "the queue is full"));
    await summary(/suite: 2 cases/);
    fireEvent.change(screen.getByRole("textbox", { name: "Run label" }), { target: { value: "night" } });
    fireEvent.click(runButton());
    await screen.findByText(/the queue is full/);
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Run label" }).value).toBe("night");
  });

  it("cannot run a dataset with no cases", async () => {
    renderEvaluate();
    vi.mocked(api.dataset).mockResolvedValue(dataset("suite.yaml", []));
    act(() => invalidateDatasets());
    expect(await summary(/suite: 0 cases/)).toBeTruthy();
    expect(runButton()).toHaveAttribute("aria-disabled", "true"); // off, but still focusable
  });

  it("shows the job's place in the queue, then the case it is on", async () => {
    const { evaluate } = renderEvaluate();
    const held = holdJob(evaluate);
    await summary(/suite: 2 cases/);
    fireEvent.click(runButton());
    act(() => held.update(makeJob({ id: "e1", kind: "eval", status: "queued", position: 2 })));
    screen.getByRole("button", { name: /Queued, 2 ahead/ });
    screen.getByText("Waiting in the queue");
    act(() => held.update(makeJob({ id: "e1", kind: "eval", status: "running", progress: "case 1 of 2: small" })));
    screen.getByRole("button", { name: /Running/ });
    screen.getByText("case 1 of 2: small");
  });

  it("cancels the job on the server, says it is stopping, then that it was cancelled", async () => {
    const { evaluate } = renderEvaluate();
    const held = holdJob(evaluate);
    const cancel = vi.spyOn(api, "cancelJob").mockResolvedValue(makeJob({ status: "running", stopping: true }));
    await summary(/suite: 2 cases/);
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    const regions = screen.getAllByRole("status"); // the note's region is there before the note
    fireEvent.click(runButton());
    act(() => held.update(makeJob({ id: "e1", kind: "eval", status: "running" })));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(cancel).toHaveBeenCalledWith("e1");
    // Still running until the server stops it: no second run can start meanwhile.
    expect(screen.getByRole("button", { name: /Stopping/ })).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveAttribute("aria-disabled", "true");
    await act(async () => held.end(new ApiError(200, "cancelled while it ran", JOB_CANCELLED)));
    expect(regions).toContain(screen.getByText(/Cancelled: the evaluation stopped, and no run was saved/));
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    expect(window.location.hash).toBe("#/evaluate"); // no run to open
    expect(screen.queryByRole("alert")).toBeNull(); // a cancel is not a failure
  });

  it("estimates from the last run of the pipeline on this dataset's file", async () => {
    // Newest first: the run on another dataset of the same name must not be taken.
    renderEvaluate([past("elsewhere", "other.yaml", 99), past("here", "suite.yaml", 12)]);
    await screen.findByText(/last run of this pipeline took 12/);
  });

  it("scales the estimate to the dataset's case count when the last run scored fewer", async () => {
    const one = makeRunSummary().cases.slice(0, 1);
    renderEvaluate([past("subset", "suite.yaml", 10, one)]);
    expect(
      await screen.findByText(/about 20(.0)? ?s and .* for 2 cases, by the last run of this pipeline/),
    ).toBeTruthy();
  });

  it("shows a failed dataset and a failed run, both", async () => {
    const { evaluate } = renderEvaluate();
    await summary(/suite: 2 cases/);
    evaluate.mockRejectedValue(new Error("the run failed"));
    fireEvent.click(screen.getByRole("button", { name: "Run evaluation" }));
    await screen.findByText("the run failed");
    vi.mocked(api.dataset).mockRejectedValue(new Error("other.yaml is unreadable"));
    fireEvent.change(screen.getByRole("combobox", { name: "Dataset" }), { target: { value: "other.yaml" } });
    await screen.findByText("Could not load the dataset: other.yaml is unreadable");
    screen.getByText("the run failed");
  });

  it("says the recent runs could not be loaded, rather than loading them for good, and tries again", async () => {
    renderEvaluate(new Error("the server is down"));
    const recent = screen.getByRole("heading", { name: "Recent runs" }).closest("section")!;
    const alert = await within(recent).findByRole("alert");
    expect(alert.textContent).toMatch(/Could not load the runs: the server is down/);
    expect(recent.querySelector(".skeleton")).toBeNull();
    expect(within(recent).queryByText(/No evaluation runs/)).toBeNull();
    // The line under the button says why there is no estimate instead of leaving it out.
    expect(
      await screen.findByText(/the earlier runs could not be loaded, so there is no time and cost estimate/),
    ).toBeTruthy();
    vi.mocked(api.runs).mockResolvedValue([past("here", "suite.yaml", 12)]);
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    await screen.findByText(/last run of this pipeline took 12/);
    expect(within(recent).queryByRole("alert")).toBeNull();
  });

  it('links to the datasets, not to "this dataset", while there is none to run', async () => {
    renderEvaluate([], createEvaluateStore(), []);
    const link = await screen.findByRole("link", { name: "View the datasets" });
    expect(link).toHaveAttribute("href", "#/datasets");
    expect(screen.queryByRole("link", { name: "View this dataset" })).toBeNull();
  });

  it("loads the runs again on each visit, for runs made from the command line", async () => {
    const { page } = renderEvaluate();
    await waitFor(() => expect(api.runs).toHaveBeenCalledTimes(1));
    cleanup();
    render(page);
    await waitFor(() => expect(api.runs).toHaveBeenCalledTimes(2));
  });
});
