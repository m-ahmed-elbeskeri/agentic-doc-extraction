import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { makeExtract } from "@/test/fixtures";

import { JsonPanel } from "./JsonPanel";

const result = makeExtract({ filename: "a.pdf", document: { name: "Ann" } });
const withClipboard = (clipboard: unknown) =>
  Object.defineProperty(navigator, "clipboard", { value: clipboard, configurable: true });

// jsdom has no object URLs: the download test sets them, and they are put back after each test.
const objectUrls = { createObjectURL: URL.createObjectURL.bind(URL), revokeObjectURL: URL.revokeObjectURL.bind(URL) };
afterEach(() => {
  withClipboard(undefined);
  vi.useRealTimers();
  Object.assign(URL, objectUrls);
});

describe("JsonPanel", () => {
  it("copies the document and says so", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    withClipboard({ writeText });
    render(<JsonPanel result={result} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    expect(await screen.findByText("Copied")).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith(JSON.stringify(result.document, null, 2));
  });

  it("downloads through a link on the page, revoking its address only after the click", () => {
    vi.useFakeTimers();
    const revoke = vi.fn();
    Object.assign(URL, { createObjectURL: vi.fn(() => "blob:doc"), revokeObjectURL: revoke });
    let attached = false;
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      attached = this.isConnected;
      expect(this.download).toBe("a.json");
    });
    render(<JsonPanel result={result} />);
    fireEvent.click(screen.getByRole("button", { name: "Download JSON" }));
    expect(attached).toBe(true);
    expect(revoke).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(revoke).toHaveBeenCalledWith("blob:doc");
    expect(document.querySelector("a[download]")).toBeNull(); // the link is gone again
  });

  it("says why a copy failed, the clipboard refused or missing", async () => {
    withClipboard({ writeText: vi.fn().mockRejectedValue(new Error("permission denied")) });
    render(<JsonPanel result={result} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    expect((await screen.findByRole("status")).textContent).toBe("Could not copy: permission denied");
    withClipboard(undefined);
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    expect(await screen.findByText(/^Could not copy: the browser allows no clipboard/)).toBeTruthy();
  });
});
