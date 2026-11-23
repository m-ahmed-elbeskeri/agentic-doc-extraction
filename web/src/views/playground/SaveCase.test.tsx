import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { api, ApiError } from "@/api/client";
import * as queries from "@/api/queries";
import type { NewCaseResult } from "@/api/types";
import { createPlaygroundStore, PlaygroundStoreContext } from "@/session/playgroundStore";
import { makeDatasetInfo, makeExtract } from "@/test/fixtures";

import { suggestCaseId } from "./newCase";
import { SaveCase } from "./SaveCase";

const DATASETS = [
  makeDatasetInfo({ file: "suite.yaml", name: "Golden set", default: true }),
  makeDatasetInfo({ file: "scans.yaml", name: "Scans", default: false }),
];
const result = makeExtract({ run_id: "run-7", filename: "Donor Form 2.pdf", golden: null });

const saveCase = (store = createPlaygroundStore()) => (
  <PlaygroundStoreContext.Provider value={store}>
    <SaveCase result={result} />
  </PlaygroundStoreContext.Provider>
);

function open() {
  vi.spyOn(api, "datasets").mockResolvedValue(DATASETS);
  render(saveCase());
  fireEvent.click(screen.getByRole("button", { name: "Save as a labelled case" }));
}
const field = (name: string) => screen.getByRole<HTMLInputElement>("textbox", { name: new RegExp(`^${name}`) });

describe("suggestCaseId", () => {
  it("makes a case id from the file name, in the server's characters", () => {
    expect(suggestCaseId("Donor Form 2.pdf")).toBe("donor-form-2");
    expect(suggestCaseId("__scan__.PDF")).toBe("scan");
  });
});

describe("SaveCase", () => {
  it("says the label is the extraction as it stands, and saves the run's document to the dataset chosen", async () => {
    open();
    screen.getByText(/this extraction's output as it stands/);
    const dataset = await screen.findByRole<HTMLSelectElement>("combobox", { name: "Dataset" });
    // It starts on the app's own dataset, named explicitly and said to be ungated, never a gated one.
    expect(dataset.value).toBe("app-cases.yaml");
    expect(screen.getByRole("combobox", { name: "Dataset", description: /Not gated/ })).toBe(dataset);
    // Gates are set in the dataset's file on disk, per case, not in the app.
    expect(
      screen.getByRole("combobox", { description: /thresholds entry to this case in evals\/app-cases\.yaml/ }),
    ).toBe(dataset);
    screen.getByText(/correct it in Datasets \(Edit label\)/);
    screen.getByRole("option", { name: /app-cases.yaml, made on the first save/ });
    fireEvent.change(dataset, { target: { value: "scans.yaml" } });
    expect(field("Case id").value).toBe("donor-form-2");
    fireEvent.change(field("Case id"), { target: { value: "donor-2" } });
    fireEvent.change(field("Description"), { target: { value: "  A second donor  " } });
    const add = vi.spyOn(api, "addCase").mockResolvedValue({
      case_id: "donor-2",
      golden: "golden/donor-2.golden.json",
      input: "x.pdf",
      dataset_file: "scans.yaml",
    });
    const invalidate = vi.spyOn(queries, "invalidateDatasets");
    const region = screen.getByRole("status"); // there before the news, so it is announced
    expect(region.textContent).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Save case" }));

    const link = await screen.findByRole<HTMLAnchorElement>("link", { name: "Open the case in Datasets" });
    expect(link).toHaveAttribute("href", "#/datasets/scans.yaml?case=donor-2");
    expect(add).toHaveBeenCalledWith({
      document: result.document,
      dataset_file: "scans.yaml",
      case_id: "donor-2",
      description: "A second donor",
      run_id: "run-7",
    });
    expect(invalidate).toHaveBeenCalled();
    expect(screen.getByRole("status")).toBe(region);
    expect(screen.getByRole("status").textContent).toMatch(/golden\/donor-2\.golden\.json/);
    expect(screen.getByRole("status").textContent).toMatch(/correct it with Edit label in Datasets/);
  });

  it("keeps a save that finishes after the page was left, so coming back shows it (no second save)", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "datasets").mockResolvedValue(DATASETS);
    let answer!: (r: NewCaseResult) => void;
    const add = vi.spyOn(api, "addCase").mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    const store = createPlaygroundStore();
    const first = render(saveCase(store));
    await user.click(screen.getByRole("button", { name: "Save as a labelled case" }));
    await screen.findByRole("option", { name: /Golden set/ });
    await user.click(screen.getByRole("button", { name: "Save case" }));
    first.unmount(); // another tab, mid-request
    await act(async () =>
      answer({ case_id: "donor-form-2", golden: "golden/x.golden.json", input: "x.pdf", dataset_file: "suite.yaml" }),
    );
    render(saveCase(store));
    screen.getByRole("link", { name: "Open the case in Datasets" });
    expect(add).toHaveBeenCalledTimes(1);
  });

  it("shown again while a save is on its way, waits for it rather than offering a second save", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "datasets").mockResolvedValue(DATASETS);
    let answer!: (r: NewCaseResult) => void;
    const add = vi.spyOn(api, "addCase").mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    const store = createPlaygroundStore();
    const first = render(saveCase(store));
    await user.click(screen.getByRole("button", { name: "Save as a labelled case" }));
    await screen.findByRole("option", { name: /Golden set/ });
    await user.click(screen.getByRole("button", { name: "Save case" }));
    first.unmount(); // another page, and straight back, mid-request
    render(saveCase(store));
    const button = screen.getByRole("button", { name: "Saving" });
    expect(button).toHaveAttribute("aria-disabled", "true");
    await user.click(button);
    expect(add).toHaveBeenCalledTimes(1); // no second save (the server would refuse it, 409)
    await act(async () =>
      answer({ case_id: "donor-form-2", golden: "golden/x.golden.json", input: "x.pdf", dataset_file: "suite.yaml" }),
    );
    // The save ends in the form shown now: closed, with what was saved.
    screen.getByRole("link", { name: "Open the case in Datasets" });
    expect(screen.getByRole("button", { name: "Save as a labelled case" })).toHaveAttribute("aria-expanded", "false");
  });

  it("shows a refusal that came while the page was away, once it is shown again", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "datasets").mockResolvedValue(DATASETS);
    let refuse!: (e: unknown) => void;
    vi.spyOn(api, "addCase").mockImplementation(() => new Promise((_resolve, reject) => (refuse = reject)));
    const store = createPlaygroundStore();
    const first = render(saveCase(store));
    await user.click(screen.getByRole("button", { name: "Save as a labelled case" }));
    await screen.findByRole("option", { name: /Golden set/ });
    await user.click(screen.getByRole("button", { name: "Save case" }));
    first.unmount(); // another page, mid-request
    await act(async () => refuse(new ApiError(409, "case id donor-form-2 is taken")));
    render(saveCase(store));
    screen.getByText("case id donor-form-2 is taken");
    expect(screen.getByRole("button", { name: "Save case" }).getAttribute("aria-disabled")).not.toBe("true");
  });

  it("keeps what was typed, and that it was saved, when the page is left and shown again", async () => {
    vi.spyOn(api, "datasets").mockResolvedValue(DATASETS);
    vi.spyOn(api, "addCase").mockResolvedValue({
      case_id: "donor-9",
      golden: "golden/donor-9.golden.json",
      input: "x.pdf",
      dataset_file: "suite.yaml",
    });
    const store = createPlaygroundStore();
    const first = render(saveCase(store));
    fireEvent.click(screen.getByRole("button", { name: "Save as a labelled case" }));
    await screen.findByRole("option", { name: /Golden set/ });
    fireEvent.change(field("Case id"), { target: { value: "donor-9" } });
    fireEvent.change(field("Description"), { target: { value: "half done" } });
    first.unmount(); // another page
    const second = render(saveCase(store));
    expect(field("Case id").value).toBe("donor-9");
    expect(field("Description").value).toBe("half done");
    await screen.findByRole("option", { name: /Golden set/ });
    fireEvent.click(screen.getByRole("button", { name: "Save case" }));
    await screen.findByRole("link", { name: "Open the case in Datasets" });
    second.unmount();
    render(saveCase(store));
    screen.getByRole("link", { name: "Open the case in Datasets" });
  });

  it("shows the server's objection in its own words: a taken or bad case id", async () => {
    open();
    await screen.findByRole("option", { name: /Golden set/ });
    vi.spyOn(api, "addCase").mockRejectedValue(
      new ApiError(409, "case id 'donor-form-2' already exists in suite.yaml"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save case" }));
    expect((await screen.findByRole("alert")).textContent).toBe("case id 'donor-form-2' already exists in suite.yaml");
    expect(screen.queryByRole("link", { name: "Open the case in Datasets" })).toBeNull();
  });

  it("lists the schema's errors when the server refuses the document (422)", async () => {
    open();
    await screen.findByRole("option", { name: /Golden set/ });
    const report = { valid: false, errors: [{ path: "donor_details.dob", message: "not a date", source: "pydantic" }] };
    vi.spyOn(api, "addCase").mockRejectedValue(new ApiError(422, report));
    fireEvent.click(screen.getByRole("button", { name: "Save case" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/schema rejects this document/);
    expect(alert.textContent).toMatch(/donor_details\.dob: not a date/);
  });
});

describe("SaveCase disclosure", () => {
  it("stays one button that says whether the form is open, moving focus in and back out", async () => {
    vi.spyOn(api, "datasets").mockResolvedValue(DATASETS);
    const user = userEvent.setup();
    render(saveCase());
    const toggle = screen.getByRole("button", { name: "Save as a labelled case" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("form", { name: "Save as a labelled case" })).toBeNull(); // hidden
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(document.activeElement).toBe(screen.getByRole("combobox", { name: "Dataset" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(document.activeElement).toBe(toggle);
  });
});
