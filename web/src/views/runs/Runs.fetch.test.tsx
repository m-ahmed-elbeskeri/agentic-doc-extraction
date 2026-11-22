/** The Runs page through the app's real request stack (api/client, http, auth, cache), with only
 *  fetch stubbed: what the server answers, how a failure reads, and the retry. */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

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
