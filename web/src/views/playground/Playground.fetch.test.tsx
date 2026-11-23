/** The Playground through the app's real request stack (jobs, pollJob, api/client, http, auth, cache),
 *  with only fetch stubbed: an extraction kept for a reload is followed to its end and shown. */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { createJobs } from "@/session/jobs";
import { createPlaygroundStore } from "@/session/playgroundStore";
import { makeExtract, makeMeta } from "@/test/fixtures";

import { jobAnswer, playgroundPage } from "./playground.test-utils";

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });

describe("Playground, through fetch", () => {
  it("follows a job a reload interrupted until it ends, then shows its result and names it in the URL", async () => {
    history.replaceState(null, "", "/#/playground");
    // The tab was reloaded while job-y ran: the app kept it to follow again.
    sessionStorage.setItem(
      "agx.jobs",
      JSON.stringify({
        version: 1,
        value: { extraction: { id: "job-y", args: { opts: {}, strategy: "rules", from: null } } },
      }),
    );
    let polls = 0;
    const fetchMock = vi.fn((url: string) => {
      if (url === "/api/jobs/job-y")
        return Promise.resolve(
          json(
            ++polls < 2 ? jobAnswer("job-y", undefined, "running") : jobAnswer("job-y", makeExtract({ run_id: "Y" })),
          ),
        );
      if (url === "/api/datasets") return Promise.resolve(json([]));
      return Promise.resolve(new Response("not found", { status: 404 }));
    });
    vi.stubGlobal("fetch", fetchMock);

    const jobs = createJobs();
    jobs.resumeFollowed(); // as App does before the page mounts
    render(playgroundPage(makeMeta(), jobs, createPlaygroundStore()));
    await screen.findByRole("button", { name: /Cancel/ }); // followed, so it can be stopped
    await waitFor(() => expect(window.location.hash).toBe("#/playground?job=job-y"));
    await waitFor(() => expect(document.querySelector("img")?.getAttribute("src")).toContain("/api/runs/Y/"));
    expect(screen.queryByRole("button", { name: /Cancel/ })).toBeNull();
    expect(polls).toBe(2);
    expect(sessionStorage.getItem("agx.jobs")).not.toContain("job-y"); // ended: nothing left to resume
  });
});

describe("Playground, through fetch: Cancel during the upload", () => {
  it("stops an extraction whose upload has not been answered, rather than stopping for good", async () => {
    history.replaceState(null, "", "/#/playground");
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init?: RequestInit) => {
        if (url === "/api/jobs" && init?.method === "POST")
          // A slow upload: no answer, until the request is aborted.
          return new Promise<Response>((_resolve, reject) =>
            init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))),
          );
        if (url === "/api/datasets") return Promise.resolve(json([]));
        return Promise.resolve(new Response("not found", { status: 404 }));
      }),
    );
    const jobs = createJobs();
    render(playgroundPage(makeMeta(), jobs, createPlaygroundStore()));
    fireEvent.click(screen.getByRole("button", { name: "Extract" }));
    fireEvent.click(await screen.findByRole("button", { name: /Cancel/ }));
    await screen.findByText("Cancelled: the extraction stopped before it finished.");
    expect(jobs.extraction.getState()).toMatchObject({ running: false, stopping: false, cancelled: true });
  });
});
