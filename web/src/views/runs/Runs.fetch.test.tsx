/** The Runs page through the app's real request stack (api/client, http, auth, cache), with only
 *  fetch stubbed: what the server answers, how a failure reads, and the retry. */
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { READ_TIMEOUT_MS } from "@/api/timeout";
import { TokenDialog } from "@/components/TokenDialog";
import { makeRunSummary } from "@/test/fixtures";

import { RunsPage } from ".";

const RUNS = [makeRunSummary({ name: "r1", dataset_name: "smoke", config: { label: "first" } })];

/** A server answering GET /api/eval/runs: `answers` in turn, the last one for good. */
function server(...answers: (() => Response)[]) {
  const fetchMock = vi.fn((url: string) => {
    if (url !== "/api/eval/runs") return Promise.resolve(new Response("not found", { status: 404 }));
    const answer = answers.length > 1 ? answers.shift()! : answers[0]!;
    return Promise.resolve(answer());
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
const json = (body: unknown) => () =>
  new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
const down = () => new Response("Bad Gateway", { status: 502, statusText: "Bad Gateway" });

beforeEach(() => history.replaceState(null, "", "/#/runs"));

describe("Runs, through fetch", () => {
  it("lists the runs the server sends", async () => {
    const fetchMock = server(json(RUNS));
    render(<RunsPage name={null} />);
    expect(await screen.findByRole("link", { name: /first/ })).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("says why the list failed, and loads it on Try again", async () => {
    const user = userEvent.setup();
    server(down, json(RUNS));
    render(<RunsPage name={null} />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/Could not load the runs: 502 Bad Gateway/);
    await user.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("link", { name: /first/ })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("Runs, through fetch: the API token and a server that does not answer", () => {
  it("asks for the token on a 401, starts the session with it, and loads the runs with it", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (new Headers(init?.headers).get("Authorization") !== "Bearer s3cret")
        return Promise.resolve(
          new Response(JSON.stringify({ detail: "this server needs its API token" }), { status: 401 }),
        );
      return Promise.resolve(url === "/api/session" ? json({ session: true })() : json(RUNS)());
    });
    vi.stubGlobal("fetch", fetchMock);
    render(
      <>
        <TokenDialog />
        <RunsPage name={null} />
      </>,
    );
    const dialog = await screen.findByRole("dialog", { name: "This server needs its API token" });
    await user.type(within(dialog).getByLabelText("API token"), "s3cret");
    await user.click(within(dialog).getByRole("button", { name: "Send again with the token" }));
    expect(await screen.findByRole("link", { name: /first/ })).toBeTruthy();
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["/api/eval/runs", "/api/session", "/api/eval/runs"]);
  });

  it("says the server did not answer when a read times out", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      // fetch never answers, but gives up when the request is aborted, as the browser's does.
      vi.stubGlobal(
        "fetch",
        vi.fn(
          (_url: string, init?: RequestInit) =>
            new Promise<Response>((_resolve, reject) =>
              init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))),
            ),
        ),
      );
      render(<RunsPage name={null} />);
      await act(() => vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS + 100));
      expect(screen.getByRole("alert").textContent).toMatch(
        /Could not load the runs: the server did not answer within 30 s/,
      );
    } finally {
      vi.useRealTimers();
    }
  });
});
