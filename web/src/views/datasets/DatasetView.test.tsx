import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "@/api/client";
import { ApiError } from "@/api/http";
import { invalidateDatasets } from "@/api/queries";
import type { DatasetDetail } from "@/api/types";
import { makeDataset, makeDatasetCase, makeDatasetDetail, makeDatasetInfo } from "@/test/fixtures";

import { DatasetView } from "./DatasetView";

beforeEach(() => {
  history.replaceState(null, "", "/#/datasets/scans.yaml");
  const dataset = { file: "scans.yaml", name: "Scans", description: "", critical_fields: [], cases: [] };
  vi.spyOn(api, "dataset").mockResolvedValue(dataset);
  vi.spyOn(api, "datasets").mockResolvedValue([makeDatasetInfo({ file: "scans.yaml", default: false })]);
});

describe("DatasetView", () => {
  it("deletes the dataset only once confirmed, then opens the list", async () => {
    const remove = vi.spyOn(api, "deleteDataset").mockResolvedValue({ deleted: "scans.yaml" });
    render(<DatasetView file="scans.yaml" />);
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    expect(screen.getByRole("alertdialog", { name: "Delete this dataset?" })).toBeTruthy();
    expect(remove).not.toHaveBeenCalled();
    const asked = vi.mocked(api.dataset).mock.calls.length;
    const listed = vi.mocked(api.datasets).mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Delete dataset" }));
    await waitFor(() => expect(window.location.hash).toBe("#/datasets"));
    expect(remove).toHaveBeenCalledWith("scans.yaml");
    await waitFor(() => expect(vi.mocked(api.datasets).mock.calls.length).toBe(listed + 1)); // the list again
    expect(vi.mocked(api.dataset).mock.calls.length).toBe(asked); // never the dataset it deleted
  });

  it("shows only the server's not-found on Back to a deleted dataset, never its old data", async () => {
    vi.spyOn(api, "deleteDataset").mockResolvedValue({ deleted: "scans.yaml" });
    const { unmount } = render(<DatasetView file="scans.yaml" />);
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete dataset" }));
    await waitFor(() => expect(window.location.hash).toBe("#/datasets"));
    unmount(); // the list replaces the page
    vi.mocked(api.dataset).mockRejectedValue(new ApiError(404, "no dataset scans.yaml"));
    history.replaceState(null, "", "/#/datasets/scans.yaml"); // Back
    render(<DatasetView file="scans.yaml" />);
    expect(await screen.findByText("no dataset scans.yaml")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Scans" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
  });

  it("can be called off, and keeps the page with the server's objection", async () => {
    const remove = vi.spyOn(api, "deleteDataset").mockRejectedValue(new Error("scans.yaml is in use"));
    render(<DatasetView file="scans.yaml" />);
    const deleteButton = await screen.findByRole("button", { name: "Delete" });
    deleteButton.focus();
    fireEvent.click(deleteButton);
    // The confirmation takes focus, on the safe answer, and gives it back when called off.
    const cancel = screen.getByRole("button", { name: "Cancel" });
    expect(document.activeElement).toBe(cancel);
    fireEvent.click(cancel);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(document.activeElement).toBe(deleteButton);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete dataset" }));
    expect(await screen.findByText("scans.yaml is in use")).toBeTruthy();
    expect(remove).toHaveBeenCalledTimes(1);
    expect(window.location.hash).toBe("#/datasets/scans.yaml");
  });

  it("clears the objection on the next action, and once the dataset reloads", async () => {
    vi.spyOn(api, "deleteDataset").mockRejectedValue(new Error("scans.yaml is in use"));
    // A new object per answer, as JSON from the server is.
    const fresh = { file: "scans.yaml", name: "Scans", description: "", critical_fields: [], cases: [] };
    vi.spyOn(api, "dataset").mockImplementation(() => Promise.resolve({ ...fresh }));
    render(<DatasetView file="scans.yaml" />);
    const objection = async () => {
      fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
      fireEvent.click(screen.getByRole("button", { name: "Delete dataset" }));
      expect(await screen.findByText("scans.yaml is in use")).toBeTruthy();
    };
    await objection();
    fireEvent.click(screen.getByRole("button", { name: "Delete" })); // the next action
    expect(screen.queryByText("scans.yaml is in use")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await objection();
    act(() => invalidateDatasets()); // a reload: new data, so the old objection goes
    await waitFor(() => expect(screen.queryByText("scans.yaml is in use")).toBeNull());
  });

  it("opens on the case the address names, and keeps its card while another loads", async () => {
    history.replaceState(null, "", "/#/datasets/scans.yaml?case=b");
    const cases = ["a", "b"].map((id) => makeDatasetCase({ id, pages: 1 }));
    vi.spyOn(api, "dataset").mockResolvedValue(makeDataset({ file: "scans.yaml", name: "Scans", cases }));
    let answer: (d: DatasetDetail) => void = () => {};
    vi.spyOn(api, "datasetCase").mockImplementation(({ caseId: id }) =>
      id === "b" ? Promise.resolve(makeDatasetDetail({ id })) : new Promise((resolve) => (answer = resolve)),
    );
    render(<DatasetView file="scans.yaml" />);
    expect(await screen.findByRole("heading", { level: 2, name: "B" })).toBeTruthy();
    expect(api.datasetCase).toHaveBeenCalledWith({ datasetFile: "scans.yaml", caseId: "b" }, expect.anything());
    fireEvent.click(screen.getByRole("button", { name: "a" }));
    expect(window.location.hash).toBe("#/datasets/scans.yaml?case=a");
    // Loading: the card stays, under the new case's name, as a skeleton.
    const card = (await screen.findByRole("heading", { level: 2, name: "A" })).closest("section");
    expect(card?.getAttribute("aria-busy")).toBe("true");
    await act(async () => answer(makeDatasetDetail({ id: "a" })));
    expect(
      screen.getByRole("heading", { level: 2, name: "A" }).closest("section")?.getAttribute("aria-busy"),
    ).toBeNull();
  });

  it("sends one delete however often the confirm button is pressed while it runs", async () => {
    let answer: (value: { deleted: string }) => void = () => {};
    const remove = vi.spyOn(api, "deleteDataset").mockReturnValue(new Promise((resolve) => (answer = resolve)));
    render(<DatasetView file="scans.yaml" />);
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    const confirm = screen.getByRole<HTMLButtonElement>("button", { name: "Delete dataset" });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(confirm.getAttribute("aria-disabled")).toBe("true"); // off, but it keeps focus
    expect(remove).toHaveBeenCalledTimes(1);
    await act(async () => answer({ deleted: "scans.yaml" }));
    expect(window.location.hash).toBe("#/datasets");
  });
});

describe("DatasetView actions", () => {
  it("offers Delete only once the list says the dataset is not the default", async () => {
    let list!: (infos: ReturnType<typeof makeDatasetInfo>[]) => void;
    vi.spyOn(api, "datasets").mockImplementation(() => new Promise((resolve) => (list = resolve)));
    render(<DatasetView file="scans.yaml" />);
    expect(await screen.findByRole("button", { name: "Edit" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull(); // not known yet
    await act(async () => list([makeDatasetInfo({ file: "scans.yaml", default: false })]));
    expect(screen.getByRole("button", { name: "Delete" })).toBeTruthy();
  });

  it("says why Delete is missing when the list of datasets failed, and tries it again", async () => {
    vi.spyOn(api, "datasets").mockRejectedValueOnce(new Error("server down"));
    render(<DatasetView file="scans.yaml" />);
    const why = await screen.findByText(/Could not load the list of datasets \(server down\)/);
    expect(why.textContent).toMatch(/Delete stays hidden until it is/);
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
    vi.mocked(api.datasets).mockResolvedValue([makeDatasetInfo({ file: "scans.yaml", default: false })]);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: "Delete" })).toBeTruthy();
    expect(screen.queryByText(/Could not load the list of datasets/)).toBeNull();
  });

  it("never offers to delete the default dataset", async () => {
    vi.spyOn(api, "datasets").mockResolvedValue([makeDatasetInfo({ file: "scans.yaml", default: true })]);
    render(<DatasetView file="scans.yaml" />);
    expect(await screen.findByText("default")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
  });
});

describe("DatasetView editing", () => {
  it("closes the form it opened to the dataset's page, keeping the case, and Back never reopens it", async () => {
    vi.spyOn(api, "datasetCases").mockResolvedValue([]);
    history.replaceState(null, "", "/#/datasets");
    history.pushState(null, "", "/#/datasets/scans.yaml?case=a");
    const back = vi.spyOn(history, "back");
    render(<DatasetView file="scans.yaml" />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    expect(window.location.hash).toBe("#/datasets/scans.yaml?case=a&edit=1");
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    // An explicit close, replacing the form's entry: not a step back that assumes what came before.
    expect(window.location.hash).toBe("#/datasets/scans.yaml?case=a");
    expect(back).not.toHaveBeenCalled();
    expect(await screen.findByRole("button", { name: "Edit" })).toBeTruthy();
    back.mockRestore();
    act(() => history.back());
    await waitFor(() => expect(window.location.hash).toBe("#/datasets/scans.yaml?case=a")); // not the form
    act(() => history.back());
    await waitFor(() => expect(window.location.hash).toBe("#/datasets"));
  });

  it("closes to the dataset's page after a save, whatever the entry before the form was", async () => {
    vi.spyOn(api, "datasetCases").mockResolvedValue([]);
    const save = vi.spyOn(api, "editDataset").mockResolvedValue(makeDatasetInfo({ file: "scans.yaml" }));
    // The form opened from elsewhere (a link from the runs page): stepping back would leave the dataset.
    history.replaceState(null, "", "/#/runs");
    history.pushState(null, "", "/#/datasets/scans.yaml?edit=1");
    const back = vi.spyOn(history, "back");
    render(<DatasetView file="scans.yaml" />);
    fireEvent.change(await screen.findByRole("textbox", { name: /Name/ }), { target: { value: "Scans, renamed" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(window.location.hash).toBe("#/datasets/scans.yaml"));
    expect(save).toHaveBeenCalledWith("scans.yaml", expect.objectContaining({ name: "Scans, renamed" }));
    expect(back).not.toHaveBeenCalled();
    expect(await screen.findByRole("button", { name: "Edit" })).toBeTruthy();
  });

  it("asks before Back closes the form with changes in it, and keeps them on a no", async () => {
    vi.spyOn(api, "datasetCases").mockResolvedValue([]);
    render(<DatasetView file="scans.yaml" />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    const name = await screen.findByRole<HTMLInputElement>("textbox", { name: /Name/ });
    fireEvent.change(name, { target: { value: "Scans, renamed" } });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    act(() => history.back());
    await waitFor(() => expect(confirm).toHaveBeenCalled());
    await waitFor(() => expect(window.location.hash).toBe("#/datasets/scans.yaml?edit=1"));
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: /Name/ }).value).toBe("Scans, renamed");
  });

  it("closes a form opened by a link in place", async () => {
    vi.spyOn(api, "datasetCases").mockResolvedValue([]);
    history.replaceState(null, "", "/#/datasets/scans.yaml?edit=1");
    render(<DatasetView file="scans.yaml" />);
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(window.location.hash).toBe("#/datasets/scans.yaml"));
  });

  it("keeps what was typed, and that it is a change, when the dataset reloads while the form is open", async () => {
    vi.spyOn(api, "datasetCases").mockResolvedValue([]);
    render(<DatasetView file="scans.yaml" />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    const description = await screen.findByRole<HTMLInputElement>("textbox", { name: /Description/ });
    fireEvent.change(description, { target: { value: "Fresh" } });
    // Saved elsewhere meanwhile: the server now has the very description typed here.
    const asked = vi.mocked(api.dataset).mock.calls.length;
    const changed = { file: "scans.yaml", name: "Scans", description: "Fresh", critical_fields: [], cases: [] };
    vi.mocked(api.dataset).mockResolvedValue(changed);
    act(() => invalidateDatasets());
    await waitFor(() => expect(vi.mocked(api.dataset).mock.calls.length).toBe(asked + 1));
    await act(async () => {});
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: /Name/ }).value).toBe("Scans");
    expect(description.value).toBe("Fresh");
    // Still a change against the dataset the form opened on, so Cancel asks.
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(confirm).toHaveBeenCalledWith("Discard your changes to this dataset?");
    expect(window.location.hash).toBe("#/datasets/scans.yaml?edit=1");
  });

  it("keeps the form open in the address, and asks before dropping unsaved changes", async () => {
    vi.spyOn(api, "datasetCases").mockResolvedValue([]);
    render(<DatasetView file="scans.yaml" />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    expect(window.location.hash).toBe("#/datasets/scans.yaml?edit=1"); // a reload opens the form again
    const name = await screen.findByRole<HTMLInputElement>("textbox", { name: /Name/ });
    fireEvent.change(name, { target: { value: "Scans, renamed" } });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(confirm).toHaveBeenCalledWith("Discard your changes to this dataset?");
    expect(window.location.hash).toBe("#/datasets/scans.yaml?edit=1"); // kept: the user said no
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(window.location.hash).toBe("#/datasets/scans.yaml"));
    expect(await screen.findByRole("button", { name: "Edit" })).toBeTruthy();
  });
});

describe("DatasetView, another case", () => {
  it("opens another case on its own first page, not on the page the last one was left on", async () => {
    history.replaceState(null, "", "/#/datasets/scans.yaml?case=a");
    const cases = [
      makeDatasetCase({ id: "a", pages: 3, input: "a.pdf" }),
      makeDatasetCase({ id: "b", pages: 1, input: "b.pdf" }),
    ];
    vi.spyOn(api, "dataset").mockResolvedValue(makeDataset({ file: "scans.yaml", name: "Scans", cases }));
    vi.spyOn(api, "datasetCase").mockImplementation(async ({ caseId: id }) => makeDatasetDetail({ id }));
    render(<DatasetView file="scans.yaml" />);
    expect(await screen.findByRole("img", { name: "a.pdf, page 1" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Page 3" }));
    expect(screen.getByRole("img", { name: "a.pdf, page 3" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "b" }));
    expect(await screen.findByRole("img", { name: "b.pdf, page 1" })).toBeTruthy(); // b has one page
  });
});

describe("DatasetView, the cases table", () => {
  it("picks a case from anywhere on its row, and shows a case with no offline gate as ungated", async () => {
    const cases = [makeDatasetCase({ id: "a" }), makeDatasetCase({ id: "b", description: "second", thresholds: {} })];
    vi.spyOn(api, "dataset").mockResolvedValue(makeDataset({ file: "scans.yaml", name: "Scans", cases }));
    vi.spyOn(api, "datasetCase").mockImplementation(async ({ caseId: id }) => makeDatasetDetail({ id }));
    render(<DatasetView file="scans.yaml" />);
    const row = (await screen.findByText("second")).closest("tr")!;
    expect(within(row).getByText("—")).toBeTruthy();
    // A gated case lists every bar of its offline gate, not flagged included.
    const gated = (await screen.findByRole("button", { name: "a" })).closest("tr")!;
    expect(gated.textContent).toContain("F1 ≥ 85%, critical ≥ 85%, not flagged ≥ 35%, silent ≤ 3, silent critical ≤ 0");
    fireEvent.click(within(row).getByText("second"));
    expect(window.location.hash).toBe("#/datasets/scans.yaml?case=b");
  });
});

describe("DatasetView, what went wrong", () => {
  const withCase = () => makeDataset({ file: "scans.yaml", name: "Scans", cases: [makeDatasetCase({ id: "a" })] });
  const alerts = () => screen.queryAllByRole("alert");

  it("offers to load the dataset again when it could not be loaded", async () => {
    vi.spyOn(api, "dataset").mockRejectedValueOnce(new Error("server down"));
    render(<DatasetView file="scans.yaml" />);
    const alert = (await screen.findByText(/server down/)).closest<HTMLElement>("[role=alert]")!;
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Scans" })).toBeTruthy();
    expect(alerts()).toHaveLength(0);
  });

  it("keeps the dataset when loading it again fails, and offers to try again", async () => {
    render(<DatasetView file="scans.yaml" />);
    await screen.findByRole("heading", { level: 1, name: "Scans" });
    vi.mocked(api.dataset).mockRejectedValueOnce(new Error("server down"));
    act(() => invalidateDatasets());
    const alert = (await screen.findByText(/server down/)).closest<HTMLElement>("[role=alert]")!;
    expect(screen.getByRole("heading", { level: 1, name: "Scans" })).toBeTruthy(); // still shown
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(alerts()).toHaveLength(0));
  });

  it("says when the picked case could not be loaded, on its own, and loads it again on request", async () => {
    vi.spyOn(api, "dataset").mockResolvedValue(withCase());
    const load = vi
      .spyOn(api, "datasetCase")
      .mockRejectedValueOnce(new Error("labels unreadable"))
      .mockImplementation(async ({ caseId: id }) => makeDatasetDetail({ id }));
    render(<DatasetView file="scans.yaml" />);
    const alert = (await screen.findByText(/labels unreadable/)).closest<HTMLElement>("[role=alert]")!;
    expect(alerts()).toHaveLength(1); // the dataset loaded: only the case failed
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { level: 2, name: "A" })).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(2);
    expect(alerts()).toHaveLength(0);
  });

  it("lets a refused delete be dismissed, and offers no retry for it", async () => {
    vi.spyOn(api, "deleteDataset").mockRejectedValue(new Error("scans.yaml is in use"));
    render(<DatasetView file="scans.yaml" />);
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete dataset" }));
    const alert = (await screen.findByText(/scans.yaml is in use/)).closest<HTMLElement>("[role=alert]")!;
    expect(within(alert).queryByRole("button", { name: "Try again" })).toBeNull();
    fireEvent.click(within(alert).getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText(/scans.yaml is in use/)).toBeNull();
  });

  it("shows a refused delete and a case that would not load as two alerts", async () => {
    vi.spyOn(api, "dataset").mockResolvedValue(withCase());
    vi.spyOn(api, "datasetCase").mockRejectedValue(new Error("labels unreadable"));
    vi.spyOn(api, "deleteDataset").mockRejectedValue(new Error("scans.yaml is in use"));
    render(<DatasetView file="scans.yaml" />);
    await screen.findByText(/labels unreadable/);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete dataset" }));
    await screen.findByText(/scans.yaml is in use/);
    expect(alerts().map((a) => a.textContent)).toEqual([
      expect.stringContaining("scans.yaml is in use"),
      expect.stringContaining("labels unreadable"),
    ]);
  });
});

describe("DatasetView, a case's label edited", () => {
  const cases = ["a", "b"].map((id) => makeDatasetCase({ id, pages: 1 }));
  const labelled = (surname: string) => ({ donor_details: { surname } });
  const box = () => screen.queryByRole<HTMLTextAreaElement>("textbox", { name: "Golden label (JSON)" });

  beforeEach(() => {
    history.replaceState(null, "", "/#/datasets/scans.yaml?case=a");
    vi.spyOn(api, "dataset").mockResolvedValue(makeDataset({ file: "scans.yaml", name: "Scans", cases }));
  });

  it("loads the case's labels again once saved, and shows the new ones", async () => {
    const load = vi
      .spyOn(api, "datasetCase")
      .mockImplementation(async ({ caseId: id }) => makeDatasetDetail({ id, document: labelled("Doe") }));
    vi.spyOn(api, "updateCase").mockImplementation(async () => {
      load.mockImplementation(async ({ caseId: id }) => makeDatasetDetail({ id, document: labelled("Dee") }));
      return { saved: "a.golden.json" };
    });
    render(<DatasetView file="scans.yaml" />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit label" }));
    fireEvent.change(box()!, { target: { value: JSON.stringify(labelled("Dee")) } });
    fireEvent.click(screen.getByRole("button", { name: "Save label" }));
    expect(await screen.findByText("Dee")).toBeTruthy();
    expect(api.updateCase).toHaveBeenCalledWith({ datasetFile: "scans.yaml", caseId: "a" }, labelled("Dee"));
    expect(screen.getByRole("status").textContent).toBe("Saved a.golden.json");
  });

  it("deletes the dataset with a label being edited without asking about the label, and opens the list", async () => {
    vi.spyOn(api, "datasetCase").mockImplementation(async ({ caseId: id }) =>
      makeDatasetDetail({ id, document: labelled("Doe") }),
    );
    vi.spyOn(api, "deleteDataset").mockResolvedValue({ deleted: "scans.yaml" });
    render(<DatasetView file="scans.yaml" />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit label" }));
    fireEvent.change(box()!, { target: { value: "{}" } });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete dataset" }));
    await waitFor(() => expect(window.location.hash).toBe("#/datasets"));
    expect(confirm).not.toHaveBeenCalled(); // the delete was confirmed already
  });

  it("asks before another case, the dataset's form or Back drops an edited label, and keeps it on a no", async () => {
    vi.spyOn(api, "datasetCase").mockImplementation(async ({ caseId: id }) =>
      makeDatasetDetail({ id, document: labelled("Doe") }),
    );
    history.replaceState(null, "", "/#/datasets");
    history.pushState(null, "", "/#/datasets/scans.yaml?case=a"); // so Back has somewhere to go
    render(<DatasetView file="scans.yaml" />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit label" }));
    fireEvent.change(box()!, { target: { value: "{}" } });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(screen.getByRole("button", { name: "b" }));
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(window.location.hash).toBe("#/datasets/scans.yaml?case=a");
    act(() => history.back());
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(window.location.hash).toBe("#/datasets/scans.yaml?case=a"));
    expect(box()?.value).toBe("{}"); // kept: the user said no each time
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "b" }));
    expect(window.location.hash).toBe("#/datasets/scans.yaml?case=b");
    expect(await screen.findByRole("heading", { level: 2, name: "B" })).toBeTruthy();
    expect(box()).toBeNull();
  });
});
