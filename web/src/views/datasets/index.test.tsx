import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "@/api/client";
import { makeDataset, makeDatasetInfo } from "@/test/fixtures";

import { DatasetsPage } from ".";

beforeEach(() => {
  history.replaceState(null, "", "/#/datasets");
  vi.spyOn(api, "datasets").mockResolvedValue([
    makeDatasetInfo({ file: "suite.yaml", name: "Golden set", default: true }),
    makeDatasetInfo({ file: "scans.yaml", name: "Scans", default: false }),
  ]);
  vi.spyOn(api, "dataset").mockImplementation((file) =>
    Promise.resolve(makeDataset({ file: file ?? "suite.yaml", name: file === "scans.yaml" ? "Scans" : "Golden set" })),
  );
  vi.spyOn(api, "datasetCases").mockResolvedValue([]);
});

const heading = () => screen.getByRole("heading", { level: 1 });

describe("DatasetsPage", () => {
  it("lists the datasets when no dataset is named", async () => {
    render(<DatasetsPage name={null} />);
    expect(heading().textContent).toBe("Datasets");
    expect(await screen.findByRole("link", { name: "Scans" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Golden set" })).toBeTruthy();
    expect(api.dataset).not.toHaveBeenCalled();
  });

  it("shows the one dataset named, asked for by its file", async () => {
    render(<DatasetsPage name="scans.yaml" />);
    await waitFor(() => expect(heading().textContent).toBe("Scans"));
    expect(api.dataset).toHaveBeenCalledWith("scans.yaml", expect.anything());
  });

  it("starts afresh on another dataset's page, rather than keep the last one's", async () => {
    const { rerender } = render(<DatasetsPage name="scans.yaml" />);
    await waitFor(() => expect(heading().textContent).toBe("Scans"));
    rerender(<DatasetsPage name="suite.yaml" />);
    await waitFor(() => expect(heading().textContent).toBe("Golden set"));
    expect(api.dataset).toHaveBeenLastCalledWith("suite.yaml", expect.anything());
  });

  it("opens the form for a new dataset on 'new', not a dataset of that name", async () => {
    history.replaceState(null, "", "/#/datasets/new");
    render(<DatasetsPage name="new" />);
    expect(heading().textContent).toBe("New dataset");
    await waitFor(() => expect(api.datasetCases).toHaveBeenCalled());
    expect(api.dataset).not.toHaveBeenCalledWith("new", expect.anything());
  });
});
