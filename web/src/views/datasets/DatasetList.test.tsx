import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { api } from "@/api/client";
import { makeDatasetInfo } from "@/test/fixtures";

import { DatasetList } from "./DatasetList";

describe("DatasetList", () => {
  it("lists the datasets once loaded", async () => {
    const info = makeDatasetInfo({
      file: "scans.yaml",
      name: "Scans",
      description: "",
      cases: 2,
      pages: 3,
      fields: 9,
      default: true,
      modified: "2026-01-01T10:00:00",
    });
    vi.spyOn(api, "datasets").mockResolvedValue([info]);
    render(<DatasetList />);
    expect(document.querySelector("[aria-busy]")).toBeTruthy();
    expect(await screen.findByRole("link", { name: "Scans" })).toBeTruthy();
    expect(document.querySelector("[aria-busy]")).toBeNull();
  });

  it("says why the list failed, and stops loading", async () => {
    vi.spyOn(api, "datasets").mockRejectedValue(new Error("server down"));
    render(<DatasetList />);
    expect((await screen.findByRole("alert")).textContent).toContain("server down");
    expect(document.querySelector("[aria-busy]")).toBeNull();
    expect(screen.queryByText("No datasets")).toBeNull(); // the list is unread, not empty
  });
});

describe("DatasetList rows", () => {
  const long = "A long description of what this dataset is for, which would wrap into a tall narrow column.";

  it("keeps a long description to one line until it is clicked, without opening the dataset", async () => {
    history.replaceState(null, "", "/#/datasets");
    vi.spyOn(api, "datasets").mockResolvedValue([
      makeDatasetInfo({ file: "scans.yaml", name: "Scans", description: long }),
    ]);
    const user = userEvent.setup();
    render(<DatasetList />);
    const text = await screen.findByRole("button", { name: long });
    expect(text.getAttribute("aria-expanded")).toBe("false");
    await user.click(text);
    expect(text.getAttribute("aria-expanded")).toBe("true");
    expect(window.location.hash).toBe("#/datasets"); // the row did not open
    await user.keyboard("{Enter}");
    expect(text.getAttribute("aria-expanded")).toBe("false");
    await user.click(screen.getByRole("cell", { name: "2" })); // elsewhere on the row: it opens
    expect(window.location.hash).toBe("#/datasets/scans.yaml");
  });
});
