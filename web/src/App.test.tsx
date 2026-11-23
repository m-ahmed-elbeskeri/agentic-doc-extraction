import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { setApiToken } from "@/api/auth";
import { invalidate } from "@/api/cache";
import { api, ApiError } from "@/api/client";
import { queries } from "@/api/queries";
import type { FieldResult } from "@/api/types";
import { makeDataset, makeEvalCase, makeEvalResult, makeExtract, makeMeta } from "@/test/fixtures";

import { App } from "./App";

const meta = makeMeta({
  version: "1.0",
  profiles: [],
  samples: [],
  tunables: [],
  vlm: { provider: "anthropic", model: "m", credentials: false },
  template: { id: "form", name: "A form", sections: [], groups: {}, labels: {}, acronyms: [], fields: 0 },
});

beforeEach(() => {
  history.replaceState(null, "", "/#/runs");
  vi.spyOn(api, "meta").mockResolvedValue(meta);
  vi.spyOn(api, "runs").mockResolvedValue([]);
  vi.spyOn(api, "datasets").mockResolvedValue([]);
});

/** The Runs page itself, not the title shown while meta loads. */
const runsPage = () => screen.findByText(/Every evaluation, newest first/);

/** Change the URL as a link would, and let the app follow it. */
const visit = (hash: string) =>
  act(() => {
    window.location.hash = hash;
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });

describe("App shell", () => {
  it("closes the sidebar down to a rail and opens it again, remembering the choice", async () => {
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Close sidebar" }));
    expect(screen.queryByRole("complementary", { name: "Sidebar" })).toBeNull();
    expect(localStorage.getItem("agx.sidebar")).toBe("closed");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Open sidebar" })); // focus kept
    // The pages stay reachable from the rail, named in full.
    const pages = screen.getByRole("navigation", { name: "Pages" });
    expect(within(pages).getByRole("link", { name: "Runs" }).getAttribute("href")).toBe("#/runs");
    fireEvent.click(screen.getByRole("button", { name: "Open sidebar" }));
    expect(screen.getByRole("complementary", { name: "Sidebar" })).toBeTruthy();
    expect(localStorage.getItem("agx.sidebar")).toBe("open");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Close sidebar" }));
  });

  it("marks the Playground and Evaluate links while their jobs run, open and closed, until they end", async () => {
    // Jobs a reload left running, which App resumes.
    sessionStorage.setItem(
      "agx.jobs",
      JSON.stringify({
        version: 1,
        value: {
          extraction: { id: "job-e", args: { opts: {}, strategy: "rules" } },
          evaluation: { id: "job-v", args: { dataset_file: "d.json" } },
        },
      }),
    );
    let endExtraction!: () => void;
    let endEvaluation!: () => void;
    vi.spyOn(api, "followExtractJob").mockImplementation(
      () => new Promise((resolve) => (endExtraction = () => resolve(makeExtract()))),
    );
    vi.spyOn(api, "followEvalJob").mockImplementation(
      () => new Promise((resolve) => (endEvaluation = () => resolve(makeEvalResult()))),
    );
    render(<App />);
    await runsPage();
    const link = (name: string) =>
      within(screen.getByRole("navigation", { name: "Pages" })).getByRole("link", { name });
    const marked = () => document.querySelectorAll("nav[aria-label=Pages] a span[aria-hidden=true]:empty"); // the rail's dots
    expect(link("Playground, running")).toBeTruthy();
    expect(link("Evaluate, running")).toBeTruthy();
    expect(link("Runs")).toBeTruthy();
    expect(within(link("Playground, running")).getByText("running")).toBeTruthy(); // seen, not only heard
    fireEvent.click(screen.getByRole("button", { name: "Close sidebar" }));
    expect(link("Playground, running").getAttribute("title")).toBe("Playground, running");
    expect(link("Evaluate, running")).toBeTruthy();
    expect(marked()).toHaveLength(2); // a dot on each rail link
    await act(async () => endExtraction());
    expect(link("Playground")).toBeTruthy();
    expect(link("Evaluate, running")).toBeTruthy();
    expect(marked()).toHaveLength(1);
    await act(async () => endEvaluation());
    expect(link("Evaluate")).toBeTruthy();
    expect(marked()).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Open sidebar" }));
    expect(link("Playground")).toBeTruthy();
    expect(screen.queryByText("running")).toBeNull();
  });

  it("says an address names no page, with a link to each, and marks no page current in the sidebar", async () => {
    vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    render(<App />);
    await runsPage();
    visit("#/nowhere");
    expect(await screen.findByRole("heading", { level: 1, name: "Page not found" })).toBeTruthy();
    expect(screen.getByText('The app has no page called "nowhere".')).toBeTruthy();
    const main = screen.getByRole("main");
    expect(within(main).getByRole("link", { name: "Runs" }).getAttribute("href")).toBe("#/runs");
    expect(within(main).getAllByRole("link")).toHaveLength(5);
    expect(document.querySelector('[aria-current="page"]')).toBeNull();
    expect(document.title).toBe("Page not found · Agentic Extractor");
  });

  it("opens a new page at the top, but keeps the position when only its params change", async () => {
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    render(<App />);
    await runsPage();
    visit("#/runs?tab=fields");
    expect(scrollTo).not.toHaveBeenCalled();
    visit("#/datasets");
    await screen.findByRole("heading", { name: "Datasets" });
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith(0, 0));
  });

  it("puts focus on a new page's title, as a page load would, but not when only its params change", async () => {
    vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    render(<App />);
    await runsPage();
    const datasets = screen.getByRole("link", { name: "Datasets" });
    datasets.focus();
    visit("#/runs?tab=fields");
    expect(document.activeElement).toBe(datasets);
    visit("#/datasets");
    const title = await screen.findByRole("heading", { level: 1, name: "Datasets" });
    await waitFor(() => expect(document.activeElement).toBe(title));
    expect(title.getAttribute("tabindex")).toBe("-1"); // focusable by script, not in the tab order
  });

  it("offers a skip link first, past the sidebar to the page's title, leaving the address alone", async () => {
    render(<App />);
    await runsPage();
    const skip = screen.getByRole("link", { name: "Skip to content" });
    expect(document.querySelector("a[href], button")).toBe(skip); // the first to take focus
    fireEvent.click(skip);
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1, name: "Runs" }));
    expect(window.location.hash).toBe("#/runs");
  });

  it("tries a page that failed again on another ?case=, not only on another page", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {}); // React reports the caught error too
    const evalCase = (id: string, fields: FieldResult[]) =>
      makeEvalCase({ id, input: `${id}.pdf`, passed: true, failures: [], regressions: [], fields });
    // The first case's report cannot be drawn (no fields, which the type does not allow: hence
    // the cast); the second's can.
    const broken = evalCase("broken", null as unknown as FieldResult[]);
    const run = makeEvalResult({ name: "r", strategy: "rules", config: {}, cases: [broken, evalCase("fine", [])] });
    vi.spyOn(api, "run").mockResolvedValue(run);
    vi.spyOn(api, "dataset").mockResolvedValue(makeDataset({ cases: [] }));
    history.replaceState(null, "", "/#/runs/r?tab=fields&case=broken");
    render(<App />);
    expect(await screen.findByRole("heading", { name: "This page failed" })).toBeTruthy();
    visit("#/runs/r?tab=fields&case=fine");
    expect(await screen.findByRole("heading", { name: "Fine" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "This page failed" })).toBeNull();
  });

  it("says an address named like an object's own property is no page, without breaking", async () => {
    for (const hash of ["#/constructor", "#/__proto__", "#/toString"]) {
      history.replaceState(null, "", `/${hash}`);
      const { unmount } = render(<App />);
      expect(await screen.findByRole("heading", { level: 1, name: "Page not found" })).toBeTruthy();
      unmount();
    }
  });

  it("keeps the page when meta fails to load again, and says the API cannot be reached", async () => {
    render(<App />);
    await runsPage();
    vi.spyOn(api, "meta").mockRejectedValue(new TypeError("connection refused"));
    act(() => invalidate(queries.meta().key));
    expect(await screen.findByText(/Cannot reach the API: connection refused/)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Runs" })).toBeTruthy();
  });

  it("shows the page's title over a skeleton while meta loads", () => {
    vi.spyOn(api, "meta").mockReturnValue(new Promise(() => {})); // never answers
    const { container } = render(<App />);
    expect(screen.getByRole("heading", { name: "Runs" })).toBeTruthy();
    expect(container.querySelector("main [aria-busy=true]")).toBeTruthy();
  });

  it("says the API failed, not that it cannot be reached, when it answers with an error", async () => {
    vi.spyOn(api, "meta").mockRejectedValue(new ApiError(500, "template not found"));
    render(<App />);
    expect(await screen.findByText(/The API failed to answer \(500\): template not found/)).toBeTruthy();
    expect(screen.queryByText(/Cannot reach the API/)).toBeNull();
    expect(screen.getByRole("heading", { level: 1, name: "Runs" })).toBeTruthy(); // its title, for focus
    expect(document.querySelector("[aria-busy]")).toBeNull(); // no skeleton under the error
  });

  it("says the API cannot be reached when the dev server's proxy finds it down", async () => {
    vi.spyOn(api, "meta").mockRejectedValue(new ApiError(502, null));
    render(<App />);
    expect(await screen.findByText(/Cannot reach the API/)).toBeTruthy();
  });
});

describe("App after a reload mid-run, with meta already loaded", () => {
  it("follows the run a reload interrupted, not the previous result the URL names", async () => {
    // Meta in the cache, so the page renders in App's first render (its effects then run
    // alongside the providers').
    const first = render(<App />);
    await runsPage();
    first.unmount();
    history.replaceState(null, "", "/#/playground?job=job-x");
    sessionStorage.setItem(
      "agx.jobs",
      JSON.stringify({ version: 1, value: { extraction: { id: "job-y", args: { opts: {}, strategy: "rules" } } } }),
    );
    const follow = vi.spyOn(api, "followExtractJob").mockImplementation(() => new Promise(() => {}));
    render(<App />);
    await waitFor(() => expect(follow).toHaveBeenCalled());
    expect(follow.mock.calls.map((c) => c[0])).toEqual(["job-y"]); // not job-x first
  });
});

describe("App on a server that wants its API token", () => {
  it("asks for the token when meta is refused, and loads meta once the server accepts it", async () => {
    setApiToken(null);
    vi.mocked(api.meta).mockRestore(); // the real request, refused until the token comes
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      const auth = new Headers(init?.headers).get("Authorization");
      const ok = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
      if (auth !== "Bearer s3cret")
        return Promise.resolve(new Response(JSON.stringify({ detail: "the API token is wrong" }), { status: 401 }));
      return ok(url === "/api/meta" ? meta : { token_required: true });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<App />);
    const dialog = await screen.findByRole("dialog", { name: "This server needs its API token" });
    fireEvent.change(within(dialog).getByLabelText("API token"), { target: { value: "s3cret" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send again with the token" }));
    expect(await runsPage()).toBeTruthy();
    expect(fetchMock.mock.calls.filter(([url]) => url === "/api/meta").length).toBe(2); // refused, then sent again
    setApiToken(null);
  });
});
