import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setApiToken, setTokenPrompt } from "@/api/auth";
import { api } from "@/api/client";

import { TokenDialog } from "./TokenDialog";

beforeEach(() => {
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

  it("says when the server could not be reached to check the token, and keeps asking", async () => {
    let down = true;
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init?: RequestInit) => {
        if (url === "/api/session" && down) {
          down = false;
          return Promise.reject(new TypeError("Failed to fetch"));
        }
        if (new Headers(init?.headers).get("Authorization") !== "Bearer abc")
          return json({ detail: "the API token is wrong" }, 401);
        return url === "/api/session" ? json({ session: true }) : json({ deleted: "x.yaml" });
      }),
    );
    const user = userEvent.setup();
    page();
    let deleted!: Promise<unknown>;
    act(() => {
      deleted = api.deleteDataset("x.yaml");
    });
    await screen.findByRole("dialog", { name: "This server needs its API token" });
    await user.type(screen.getByLabelText("API token"), "abc");
    await user.click(screen.getByRole("button", { name: "Send again with the token" }));
    const why = await screen.findByRole("alert");
    expect(why.textContent).toMatch(/could not be reached to check that token/);
    expect(why.textContent).toMatch(/The token was not kept/);
    expect(sessionStorage.getItem("agx.token")).toBeNull();
    await user.type(screen.getByLabelText("API token"), "abc");
    await user.click(screen.getByRole("button", { name: "Send again with the token" }));
    await expect(deleted).resolves.toEqual({ deleted: "x.yaml" });
    expect(sessionStorage.getItem("agx.token")).toBe("abc");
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

  it("declines the requests waiting on it when it goes while asking", async () => {
    server();
    const view = render(<TokenDialog />);
    let waiting!: Promise<PromiseSettledResult<unknown>>;
    act(() => {
      waiting = Promise.allSettled([api.deleteDataset("x.yaml")]).then(([r]) => r);
    });
    await screen.findByRole("dialog");
    view.unmount();
    expect((await waiting).status).toBe("rejected"); // settled: the 401 stands
  });
});

describe("TokenDialog while the token is checked", () => {
  it("stays open and busy until the server answers, then closes, or asks again on a refusal", async () => {
    let answerSession!: (ok: boolean) => void;
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      const auth = new Headers(init?.headers).get("Authorization");
      if (url === "/api/session")
        return new Promise<Response>((resolve) => {
          answerSession = (ok) => void (ok ? json({ session: true }) : json({ detail: "wrong" }, 401)).then(resolve);
        });
      return auth === "Bearer abc" ? json({ deleted: "x.yaml" }) : json({ detail: "the API token is wrong" }, 401);
    });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    page();
    let deleted!: Promise<unknown>;
    act(() => {
      deleted = api.deleteDataset("x.yaml");
    });
    const dialog = await screen.findByRole("dialog", { name: "This server needs its API token" });
    await user.type(screen.getByLabelText("API token"), "wrong");
    await user.click(screen.getByRole("button", { name: "Send again with the token" }));
    // Checked: the same dialog, busy, its buttons off; it does not close and open again.
    const busy = screen.getByRole("button", { name: "Checking the token" });
    expect(busy).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveAttribute("aria-disabled", "true");
    expect(dialog.hasAttribute("open")).toBe(true);
    // Escape while it is checked does nothing: the question is answered already.
    fireEvent(dialog, new Event("cancel", { cancelable: true }));
    expect(screen.getByRole("dialog")).toBe(dialog);
    screen.getByRole("button", { name: "Checking the token" });
    await act(async () => answerSession(false));
    await screen.findByText(/that token was refused/);
    expect(screen.getByRole("dialog", { name: "This server needs its API token" })).toBe(dialog);
    expect(screen.getByLabelText<HTMLInputElement>("API token").value).toBe(""); // a fresh box
    await user.type(screen.getByLabelText("API token"), "abc");
    await user.click(screen.getByRole("button", { name: "Send again with the token" }));
    expect(screen.getByRole("dialog")).toBe(dialog);
    await act(async () => answerSession(true));
    await expect(deleted).resolves.toEqual({ deleted: "x.yaml" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
