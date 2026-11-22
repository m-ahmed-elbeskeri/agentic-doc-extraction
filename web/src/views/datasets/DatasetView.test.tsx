import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "@/api/client";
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

  it("never offers to delete the default dataset", async () => {
    vi.spyOn(api, "datasets").mockResolvedValue([makeDatasetInfo({ file: "scans.yaml", default: true })]);
    render(<DatasetView file="scans.yaml" />);
    expect(await screen.findByText("default")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
  });
});

describe("DatasetView editing", () => {
  it("closes the form it opened by stepping back, so Back then leaves the dataset", async () => {
    vi.spyOn(api, "datasetCases").mockResolvedValue([]);
    history.replaceState(null, "", "/#/datasets");
    history.pushState(null, "", "/#/datasets/scans.yaml");
    render(<DatasetView file="scans.yaml" />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    expect(window.location.hash).toBe("#/datasets/scans.yaml?edit=1");
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(window.location.hash).toBe("#/datasets/scans.yaml"));
    // One entry for the dataset, not two: Back goes to the list.
    act(() => history.back());
    await waitFor(() => expect(window.location.hash).toBe("#/datasets"));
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
