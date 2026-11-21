import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setApiToken, setTokenPrompt } from "../api/auth";
import { api } from "../api/client";
import { TokenDialog } from "./TokenDialog";

beforeEach(() => {
  sessionStorage.clear();
  setApiToken(null);
});
afterEach(() => {
  setTokenPrompt(null);
});

const json = (body: unknown, status = 200) =>
  Promise.resolve(
    new Response(JSON.stringify(body), { status, headers: status === 401 ? { "WWW-Authenticate": "Bearer" } : {} }),
  );

/** A server that wants token "abc"; the session call answers too. */
function server() {
  const fetchMock = vi.fn((url: string, init?: RequestInit) => {
    if (new Headers(init?.headers).get("Authorization") !== "Bearer abc")
      return json({ detail: "the API token is wrong" }, 401);
    return url === "/api/session" ? json({ session: true }) : json({ deleted: "x.yaml" });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function page() {
  render(
    <>
      <button type="button">Delete</button>
      <TokenDialog />
    </>,
  );
  const start = screen.getByRole("button", { name: "Delete" });
  start.focus();
  return start;
}

describe("TokenDialog", () => {
  it("asks once, in a modal dialog that takes focus and gives it back, for every request refused meanwhile", async () => {
    const fetchMock = server();
    const user = userEvent.setup();
    const start = page();
    let both!: Promise<unknown>;
    act(() => {
      both = Promise.all([api.deleteDataset("x.yaml"), api.deleteDataset("y.yaml")]);
    });
    const dialog = await screen.findByRole("dialog", { name: "This server needs its API token" });
    expect(dialog.tagName).toBe("DIALOG"); // a native modal: the page behind is inert
    expect(dialog.hasAttribute("open")).toBe(true);
    expect(dialog.textContent).toContain("the API token is wrong");
    expect(document.activeElement).toBe(screen.getByLabelText("API token"));
    await user.type(screen.getByLabelText("API token"), "abc");
    await user.click(screen.getByRole("button", { name: "Send again with the token" }));
    await expect(both).resolves.toEqual([{ deleted: "x.yaml" }, { deleted: "x.yaml" }]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(start);
    expect(fetchMock.mock.calls.filter(([url]) => url === "/api/session")).toHaveLength(1);
  });

  it("declines them all when cancelled", async () => {
    server();
    const user = userEvent.setup();
    page();
    let both!: Promise<PromiseSettledResult<unknown>[]>;
    act(() => {
      both = Promise.allSettled([api.deleteDataset("x.yaml"), api.deleteDataset("y.yaml")]);
    });
    await screen.findByRole("dialog");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    const results = await both;
    expect(results.map((r) => r.status)).toEqual(["rejected", "rejected"]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
