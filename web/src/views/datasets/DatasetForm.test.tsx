import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "@/api/client";
import type { DatasetInfo, PoolCase } from "@/api/types";
import { go } from "@/lib/routes";
import { makeDataset, makeDatasetCase, makeDatasetInfo } from "@/test/fixtures";

import { DatasetForm } from "./DatasetForm";
import { slug } from "./helpers";

beforeEach(() => history.replaceState(null, "", "/#/datasets/new"));

describe("slug", () => {
  it("makes a file name from a dataset's name", () => {
    expect(slug("Scanned forms only")).toBe("scanned-forms-only");
    expect(slug("  --Ünïcode & symbols!! ")).toBe("unicode-symbols");
    expect(slug("x".repeat(60))).toHaveLength(48);
    expect(slug("!!!")).toBe("");
    // Cut at 48 characters, never leaving a "-" at the end, which the server would not keep.
    expect(slug(`${"a".repeat(47)} b`)).toBe("a".repeat(47));
  });
});

const poolCase = (id: string): PoolCase => ({
  id,
  description: "",
  input: `${id}.pdf`,
  tags: [],
  pages: 2,
  fields: 10,
  datasets: ["suite"],
});

describe("DatasetForm", () => {
  beforeEach(() => {
    // A new dataset starts from the default dataset's critical fields, asked for by its file.
    vi.spyOn(api, "datasets").mockResolvedValue([makeDatasetInfo({ file: "suite.yaml", default: true })]);
    vi.spyOn(api, "dataset").mockResolvedValue(makeDataset({ critical_fields: ["*.surname"] }));
  });

  it("asks for the default dataset by its file, so it is cached once, as any dataset is", async () => {
    vi.spyOn(api, "datasetCases").mockResolvedValue([]);
    render(<DatasetForm />);
    await waitFor(() => expect(api.dataset).toHaveBeenCalledWith("suite.yaml", expect.anything()));
  });

  it("leaves a new dataset without asking when nothing was changed, the default patterns included", async () => {
    vi.spyOn(api, "datasetCases").mockResolvedValue([poolCase("a")]);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<DatasetForm />);
    const patterns = screen.getByRole<HTMLTextAreaElement>("textbox", { name: /Critical fields/ });
    await waitFor(() => expect(patterns.value).toBe("*.surname"));
    fireEvent.change(patterns, { target: { value: "*.surname" } }); // typed back to the default
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(confirm).not.toHaveBeenCalled();
    expect(window.location.hash).toBe("#/datasets");
  });

  it("creates the dataset from the cases ticked and opens it", async () => {
    vi.spyOn(api, "datasetCases").mockResolvedValue([poolCase("a"), poolCase("b")]);
    const create = vi.spyOn(api, "createDataset").mockResolvedValue({ file: "scans.yaml" } as DatasetInfo);
    render(<DatasetForm />);
    fireEvent.change(screen.getByPlaceholderText("e.g. Scanned forms only"), { target: { value: "Scans" } });
    screen.getByText("evals/scans.yaml");
    fireEvent.click(await screen.findByRole("checkbox", { name: "Include b" }));
    await waitFor(() =>
      expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: /Critical fields/ }).value).toBe("*.surname"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Create dataset" }));
    await waitFor(() => expect(window.location.hash).toBe("#/datasets/scans.yaml"));
    expect(create).toHaveBeenCalledWith({
      file: "scans.yaml", // the file previewed, so the server writes that one
      name: "Scans",
      description: "",
      critical_fields: ["*.surname"],
      cases: ["b"],
    });
  });

  it("leaves the critical fields to the server when the default dataset's did not load", async () => {
    vi.spyOn(api, "dataset").mockRejectedValue(new Error("unknown dataset"));
    vi.spyOn(api, "datasetCases").mockResolvedValue([poolCase("a")]);
    const create = vi.spyOn(api, "createDataset").mockResolvedValue({ file: "scans.yaml" } as DatasetInfo);
    render(<DatasetForm />);
    // Said, not left silent: the box is empty because the default's patterns did not load.
    expect(
      await screen.findByText(/default dataset's critical fields could not be loaded \(unknown dataset\)/),
    ).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText("e.g. Scanned forms only"), { target: { value: "Scans!" } });
    fireEvent.click(screen.getByRole("button", { name: "Create dataset" }));
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create.mock.calls[0]?.[0]).toEqual({ file: "scans.yaml", name: "Scans!", description: "", cases: [] });
  });

  it("sends the patterns typed, even when the default dataset's did not load", async () => {
    vi.spyOn(api, "dataset").mockRejectedValue(new Error("unknown dataset"));
    vi.spyOn(api, "datasetCases").mockResolvedValue([]);
    const create = vi.spyOn(api, "createDataset").mockResolvedValue({ file: "scans.yaml" } as DatasetInfo);
    render(<DatasetForm />);
    fireEvent.change(screen.getByPlaceholderText("e.g. Scanned forms only"), { target: { value: "Scans" } });
    fireEvent.change(screen.getByRole("textbox", { name: /Critical fields/ }), { target: { value: "a.*\n\n b " } });
    fireEvent.click(screen.getByRole("button", { name: "Create dataset" }));
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create.mock.calls[0]?.[0]).toMatchObject({ critical_fields: ["a.*", "b"] });
  });

  it("says why the labelled cases are missing instead of loading forever", async () => {
    vi.spyOn(api, "datasetCases").mockRejectedValue(new Error("502 Bad Gateway"));
    render(<DatasetForm />);
    await waitFor(() => expect(screen.getByText(/Could not load the labelled cases: 502 Bad Gateway/)).toBeTruthy());
    expect(document.querySelector("fieldset [aria-busy]")).toBeNull();
  });

  it("asks before a link elsewhere drops unsaved changes, and on a no stays, history untouched", async () => {
    vi.spyOn(api, "datasetCases").mockResolvedValue([]);
    render(
      <>
        <a href="#/runs">Runs</a>
        <DatasetForm />
      </>,
    );
    fireEvent.change(screen.getByPlaceholderText("e.g. Scanned forms only"), { target: { value: "Scans" } });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const before = history.length;
    fireEvent.click(screen.getByRole("link", { name: "Runs" })); // a sidebar link, say
    expect(confirm).toHaveBeenCalledWith("Discard your changes to this dataset?");
    expect(window.location.hash).toBe("#/datasets/new");
    expect(history.length).toBe(before); // no entry added, so none to undo
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole("link", { name: "Runs" }));
    await waitFor(() => expect(window.location.hash).toBe("#/runs"));
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it("asks before the app moves away by code (go), and on a no stays", async () => {
    vi.spyOn(api, "datasetCases").mockResolvedValue([]);
    render(<DatasetForm />);
    fireEvent.change(screen.getByPlaceholderText("e.g. Scanned forms only"), { target: { value: "Scans" } });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const before = history.length;
    go("#/runs");
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(window.location.hash).toBe("#/datasets/new");
    expect(history.length).toBe(before);
  });

  it("asks when Back leaves it with changes, and on a no puts the form back as it was", async () => {
    vi.spyOn(api, "datasetCases").mockResolvedValue([]);
    history.replaceState(null, "", "/#/datasets");
    history.pushState(null, "", "/#/datasets/new");
    render(<DatasetForm />);
    const name = screen.getByPlaceholderText<HTMLInputElement>("e.g. Scanned forms only");
    fireEvent.change(name, { target: { value: "Scans" } });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    act(() => history.back());
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(window.location.hash).toBe("#/datasets/new"));
    expect(name.value).toBe("Scans"); // nothing lost
    confirm.mockReturnValue(true);
    act(() => history.back());
    await waitFor(() => expect(window.location.hash).toBe("#/datasets"));
  });

  it("asks nothing once nothing is changed", async () => {
    vi.spyOn(api, "datasetCases").mockResolvedValue([]);
    render(
      <>
        <a href="#/runs">Runs</a>
        <DatasetForm />
      </>,
    );
    const confirm = vi.spyOn(window, "confirm");
    fireEvent.click(screen.getByRole("link", { name: "Runs" }));
    await waitFor(() => expect(window.location.hash).toBe("#/runs"));
    expect(confirm).not.toHaveBeenCalled();
  });

  it("turns Create off while it saves, keeping focus on it, and sends once", async () => {
    vi.spyOn(api, "datasetCases").mockResolvedValue([]);
    let done!: (info: DatasetInfo) => void;
    const create = vi
      .spyOn(api, "createDataset")
      .mockImplementation(() => new Promise<DatasetInfo>((resolve) => (done = resolve)));
    render(<DatasetForm />);
    const user = userEvent.setup();
    await user.type(screen.getByPlaceholderText("e.g. Scanned forms only"), "Scans");
    await user.click(screen.getByRole("button", { name: "Create dataset" }));
    const saving = screen.getByRole("button", { name: "Saving" });
    expect(saving).toHaveAttribute("aria-disabled", "true");
    expect(document.activeElement).toBe(saving);
    await user.click(saving);
    await user.type(screen.getByPlaceholderText("e.g. Scanned forms only"), "{Enter}");
    expect(create).toHaveBeenCalledTimes(1);
    await act(async () => done({ file: "scans.yaml" } as DatasetInfo));
    expect(window.location.hash).toBe("#/datasets/scans.yaml");
  });

  it("keeps the form open with the server's objection", async () => {
    vi.spyOn(api, "datasetCases").mockResolvedValue([poolCase("a")]);
    vi.spyOn(api, "createDataset").mockRejectedValue(new Error("scans.yaml already exists"));
    render(<DatasetForm />);
    fireEvent.change(screen.getByPlaceholderText("e.g. Scanned forms only"), { target: { value: "Scans" } });
    fireEvent.click(screen.getByRole("button", { name: "Create dataset" }));
    await waitFor(() => expect(screen.getByText("scans.yaml already exists")).toBeTruthy());
    expect(window.location.hash).toBe("#/datasets/new");
  });
});

describe("DatasetForm, the cases of a dataset edited", () => {
  const editing = () =>
    makeDataset({
      file: "scans.yaml",
      name: "Scans",
      cases: ["c", "a"].map((id) => makeDatasetCase({ id })),
    });

  it("counts a case unticked and ticked again as no change", async () => {
    vi.spyOn(api, "datasetCases").mockResolvedValue(["a", "b", "c"].map(poolCase));
    render(
      <>
        <a href="#/runs">Runs</a>
        <DatasetForm initial={editing()} onDone={() => {}} />
      </>,
    );
    const a = await screen.findByRole("checkbox", { name: "Include a" });
    fireEvent.click(a);
    fireEvent.click(a);
    const confirm = vi.spyOn(window, "confirm");
    fireEvent.click(screen.getByRole("link", { name: "Runs" }));
    await waitFor(() => expect(window.location.hash).toBe("#/runs"));
    expect(confirm).not.toHaveBeenCalled();
  });

  it("saves the cases in the dataset's own order, new ones after in the listed order", async () => {
    vi.spyOn(api, "datasetCases").mockResolvedValue(["a", "b", "c", "d"].map(poolCase));
    const edit = vi.spyOn(api, "editDataset").mockResolvedValue({ file: "scans.yaml" } as DatasetInfo);
    render(<DatasetForm initial={editing()} onDone={() => {}} />);
    fireEvent.click(await screen.findByRole("checkbox", { name: "Include d" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Include b" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Include a" })); // untick
    fireEvent.click(screen.getByRole("checkbox", { name: "Include a" })); // and tick again
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(edit).toHaveBeenCalled());
    expect(edit.mock.calls[0]?.[1]).toMatchObject({ cases: ["c", "a", "b", "d"] });
  });
});
