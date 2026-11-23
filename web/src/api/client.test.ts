// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

import { makeJob, makeJobAccepted, makeJobCancelled } from "@/test/fixtures";

import { api, ApiError, CASE_REPORTS_NOT_KEPT, predatesCaseReports, urls } from "./client";
import { JOB_CANCELLED, JOB_LOST, lostJob, wasCancelled } from "./pollJob";
import type { JobStatus } from "./types";

/** Stub fetch with a sequence of JSON answers, one per call. */
function answers(...bodies: Partial<JobStatus>[]) {
  const fetchMock = vi.fn();
  for (const body of bodies) fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => vi.unstubAllGlobals());

describe("api.extractJob", () => {
  const opts = { sample: "form.pdf" };

  it("returns the result once the job is done, reporting progress on the way", async () => {
    const seen: string[] = [];
    answers({ id: "j", status: "queued" }, { id: "j", status: "done", result: { run_id: "r" } });
    const result = await api.extractJob(opts, (job) => seen.push(job.status));
    expect(result).toEqual({ run_id: "r" });
    expect(seen).toEqual(["queued", "done"]);
  });

  it("fails with the job's error, as an ApiError with a code", async () => {
    answers({ id: "j", status: "failed", error: "bad page" });
    const failure: unknown = await api.extractJob(opts).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(ApiError);
    expect(failure).toMatchObject({ message: "bad page", status: 200, detail: "bad page", code: "job_failed" });
  });

  it("encodes the job id in the address it polls", async () => {
    const fetchMock = answers({ id: "a/b", status: "queued" }, { id: "a/b", status: "done", result: {} });
    await api.extractJob(opts);
    expect(fetchMock.mock.calls[1]?.[0]).toBe("/api/jobs/a%2Fb");
  });

  it("fails clearly when a finished job has no result", async () => {
    answers({ id: "j", status: "done" });
    await expect(api.extractJob(opts)).rejects.toThrow("without a result");
  });

  it("stops following a running job instead of polling forever", async () => {
    answers({ id: "j", status: "running", elapsed_s: 1 });
    await expect(api.extractJob(opts, undefined, { timeoutMs: -1 })).rejects.toMatchObject({ code: JOB_LOST });
  });

  it("stops polling once aborted", async () => {
    const fetchMock = answers({ id: "j", status: "queued" }, { id: "j", status: "queued" });
    const stop = new AbortController();
    const job = api.extractJob(opts, () => stop.abort(), { signal: stop.signal });
    await expect(job).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1); // the submit, and no poll after it
  });

  it("removes each wait's abort listener once the wait is over", async () => {
    answers({ id: "j", status: "queued" }, { id: "j", status: "queued" }, { id: "j", status: "done", result: {} });
    const signal = new AbortController().signal;
    const added = vi.spyOn(signal, "addEventListener");
    const removed = vi.spyOn(signal, "removeEventListener");
    await api.extractJob(opts, undefined, { signal });
    // One per wait between polls, and one per timed poll: every one taken off again.
    expect(added.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(removed.mock.calls.map((call) => call[1])).toEqual(added.mock.calls.map((call) => call[1]));
  });
});

describe("pollJob", () => {
  it("follows a job to the end it says, an evaluation's run included, in the app's words", async () => {
    // As the server sends it: dataset_name, and the file as config dataset_file.
    const sent = {
      name: "app-run",
      dataset_name: "Smoke",
      strategy: "rules",
      passed: true,
      cases: [],
      config: { dataset_file: "smoke.yaml" },
    };
    const run = {
      name: "app-run",
      dataset_name: "Smoke",
      strategy: "rules",
      passed: true,
      cases: [],
      config: { dataset_file: "smoke.yaml" },
    };
    const fetchMock = answers(
      makeJobAccepted({ id: "e", kind: "eval", status: "queued", position: 1 }),
      makeJob({ id: "e", kind: "eval", status: "running", progress: "case 1 of 2: small-digital-form" }),
      makeJob({ id: "e", kind: "eval", status: "done", result: sent }),
    );
    const seen: (string | null)[] = [];
    await expect(api.evaluateJob({ dataset_file: "suite.yaml" }, (job) => seen.push(job.progress))).resolves.toEqual(
      run,
    );
    expect(seen).toEqual([null, "case 1 of 2: small-digital-form", null]);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect([url, init.method, JSON.parse(init.body as string)]).toEqual([
      "/api/eval",
      "POST",
      { dataset_file: "suite.yaml" },
    ]);
    expect(fetchMock.mock.calls[1]?.[0]).toBe("/api/jobs/e");
  });

  it("ends a cancelled job as an ApiError that says so, told apart from a failure", async () => {
    answers(
      makeJobAccepted({ id: "j", status: "running" }),
      makeJobCancelled({ id: "j", error: "cancelled while it ran" }),
    );
    const failure: unknown = await api.extractJob({ sample: "a.pdf" }).catch((e: unknown) => e);
    expect(failure).toMatchObject({ code: JOB_CANCELLED, message: "cancelled while it ran" });
    expect(wasCancelled(failure)).toBe(true);
    expect(wasCancelled(new ApiError(200, "bad page", "job_failed"))).toBe(false);
  });

  it("passes on the server's refusal to queue: an unknown case, or a full queue", async () => {
    const full = new Response(JSON.stringify({ detail: "queue full" }), { status: 429 });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(full));
    await expect(api.evaluateJob({})).rejects.toMatchObject({ status: 429, message: "queue full" });
  });

  it("never cancels a job it stops following: the work paid for may still finish", async () => {
    const fetchMock = answers(makeJobAccepted({ id: "slow", status: "running" }));
    const failure: unknown = await api
      .extractJob({ sample: "a.pdf" }, undefined, { timeoutMs: -1 })
      .catch((e: unknown) => e);
    expect(lostJob(failure)).toBe("slow");
    await new Promise((r) => setTimeout(r, 0));
    expect(fetchMock).toHaveBeenCalledTimes(1); // the submit only, no DELETE
  });
});

describe("api.cancelJob", () => {
  it("deletes the job, encoding its id, and returns its summary", async () => {
    const stopping = makeJob({ id: "a/b", status: "running", stopping: true });
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(stopping), { status: 202 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(api.cancelJob("a/b")).resolves.toMatchObject({ stopping: true });
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/jobs/a%2Fb");
    expect((fetchMock.mock.calls[0]?.[1] as RequestInit).method).toBe("DELETE");
    // No body, so no Content-Type saying there is one.
    expect(new Headers((fetchMock.mock.calls[0]?.[1] as RequestInit).headers).get("Content-Type")).toBeNull();
  });
});

describe("page image addresses", () => {
  it("encodes the run id like every other address part", () => {
    expect(urls.runPage("a/b c", 2)).toBe("/api/runs/a%2Fb%20c/pages/2");
    expect(urls.documentPage("x y.pdf", 1)).toBe("/api/documents/x%20y.pdf/pages/1");
  });
});

/** Stub fetch with one failed answer. */
const failWith = (status: number, body: unknown) =>
  vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(body), { status })));

describe("ApiError", () => {
  it("carries the status and FastAPI's detail when it is a string", async () => {
    failWith(404, { detail: "unknown run 'x'" });
    const failure: unknown = await api.run("x").catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(ApiError);
    expect(failure).toMatchObject({
      status: 404,
      detail: "unknown run 'x'",
      code: undefined,
      message: "unknown run 'x'",
    });
  });

  it("reads the code and message of a detail that is an object, and words any other object as JSON", async () => {
    failWith(404, { detail: { code: CASE_REPORTS_NOT_KEPT, message: "this run did not keep per-case reports" } });
    await expect(api.runCase({ run: "r", caseId: "a" })).rejects.toMatchObject({
      status: 404,
      code: CASE_REPORTS_NOT_KEPT,
      message: "this run did not keep per-case reports",
    });
    failWith(422, { detail: { valid: false } });
    await expect(api.runCase({ run: "r", caseId: "a" })).rejects.toMatchObject({
      status: 422,
      message: '{"valid":false}',
    });
  });

  it("falls back to the status line when the answer is not JSON", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockResolvedValue(new Response("<html>", { status: 502, statusText: "Bad Gateway" })),
    );
    await expect(api.runs()).rejects.toMatchObject({ status: 502, detail: null, message: "502 Bad Gateway" });
  });
});

describe("predatesCaseReports", () => {
  it("tells a run that kept no per-case reports from any other failure, by status and code", () => {
    expect(predatesCaseReports(new ApiError(404, {}, CASE_REPORTS_NOT_KEPT))).toBe(true);
    expect(predatesCaseReports(new ApiError(404, "unknown case 'x'"))).toBe(false);
    expect(predatesCaseReports(new ApiError(500, {}, CASE_REPORTS_NOT_KEPT))).toBe(false);
    expect(predatesCaseReports(new Error("this run did not keep per-case reports"))).toBe(false);
    expect(predatesCaseReports(null)).toBe(false);
  });
});

describe("api.addCase", () => {
  const body = { document: { a: 1 }, dataset_file: "scans.yaml", case_id: "new-case", description: "d", run_id: "r1" };

  it("posts the run's document as a new case and returns what was written", async () => {
    const written = {
      case_id: "new-case",
      golden: "golden/new-case.golden.json",
      input: "x.pdf",
      dataset_file: "scans.yaml",
    };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(written), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(api.addCase(body)).resolves.toEqual(written);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/dataset");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual(body); // as given: the server's names
  });

  it("fails with the server's objection: its status and detail", async () => {
    const detail = "case id 'new-case' already exists in scans.yaml";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ detail }), { status: 409 })));
    const failure: unknown = await api.addCase(body).catch((e: unknown) => e);
    expect(failure).toMatchObject({ status: 409, detail, message: detail });
  });
});

describe("api.updateCase", () => {
  it("puts the new golden document for the case, in its dataset, and returns the file written", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ saved: "a b.golden.json" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const document = { donor_details: { surname: "Doe" } };
    await expect(api.updateCase({ datasetFile: "scans.yaml", caseId: "a b" }, document)).resolves.toEqual({
      saved: "a b.golden.json",
    });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/dataset/a%20b");
    expect(init.method).toBe("PUT");
    expect(new Headers(init.headers).get("Content-Type")).toBe("application/json");
    expect(JSON.parse(init.body as string)).toEqual({ document, dataset_file: "scans.yaml" });
  });

  it("fails with the schema's report as the detail when the server refuses the document (422)", async () => {
    const detail = { valid: false, errors: [{ path: "a", message: "bad", source: "pydantic" }] };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ detail }), { status: 422 })));
    const failure: unknown = await api
      .updateCase({ datasetFile: "scans.yaml", caseId: "c" }, {})
      .catch((e: unknown) => e);
    expect(failure).toMatchObject({ status: 422, detail });
  });
});

describe("runs, jobs and datasets", () => {
  const ok = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
  const run = {
    name: "r",
    dataset_name: "Smoke",
    strategy: "rules",
    passed: true,
    cases: [],
    config: { label: "x", dataset_file: "smoke.yaml" },
  };

  it("reads a run and the list of runs as the server sends them", async () => {
    const summary = {
      name: "r",
      baseline: false,
      dataset_name: "Smoke",
      strategy: "rules",
      config: {},
      passed: true,
      created: "c",
      elapsed_s: 1,
      usd: 0,
      cases: [],
    };
    const fetchMock = vi
      .fn()
      .mockReturnValueOnce(ok(run))
      .mockReturnValueOnce(ok([summary]));
    vi.stubGlobal("fetch", fetchMock);
    await expect(api.run("a b")).resolves.toEqual(run);
    await expect(api.runs()).resolves.toEqual([summary]);
    expect(fetchMock.mock.calls.map((c) => (c as unknown[])[0])).toEqual(["/api/eval/runs/a%20b", "/api/eval/runs"]);
  });

  it("follows a resumed evaluation to its run, and an extraction to its result", async () => {
    const extract = makeJob({ id: "x", status: "done", result: { run_id: "x-run" } });
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockReturnValueOnce(ok(makeJob({ id: "e", kind: "eval", status: "done", result: run })))
        .mockReturnValueOnce(ok(extract)),
    );
    await expect(api.followEvalJob("e")).resolves.toMatchObject({ name: "r", dataset_name: "Smoke" });
    await expect(api.followExtractJob("x")).resolves.toEqual({ run_id: "x-run" });
  });

  it("asks for a dataset and its cases by file, or the default with none", async () => {
    const fetchMock = vi.fn(() => ok({}));
    vi.stubGlobal("fetch", fetchMock);
    await api.dataset("a b.yaml");
    await api.dataset(null);
    await api.datasetCase({ datasetFile: "a.yaml", caseId: "c/1" });
    expect(fetchMock.mock.calls.map((c) => (c as unknown[])[0])).toEqual([
      "/api/dataset?dataset_file=a%20b.yaml",
      "/api/dataset",
      "/api/dataset/c%2F1?dataset_file=a.yaml",
    ]);
  });
});

describe("the requests each call sends", () => {
  /** Answer every request with `{}`, and read back what each one asked: method, address and body. */
  function sent() {
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(() =>
      Promise.resolve(new Response("{}", { status: 200 })),
    );
    vi.stubGlobal("fetch", fetchMock);
    return () =>
      fetchMock.mock.calls.map(([url, init]) => ({
        method: init?.method ?? "GET",
        url,
        body: typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : init?.body,
        type: new Headers(init?.headers).get("Content-Type"),
      }));
  }
  const edit = { file: "a b.yaml", name: "A", description: "", critical_fields: ["*.surname"], cases: ["c1"] };

  it("reads the meta, the settings, the datasets and the labelled cases with a plain GET, passing the signal", async () => {
    const requests = sent();
    const controller = new AbortController();
    await api.meta({ signal: controller.signal });
    await api.env();
    await api.datasets();
    await api.datasetCases();
    expect(requests().map(({ method, url, body }) => [method, url, body])).toEqual([
      ["GET", "/api/meta", undefined],
      ["GET", "/api/env", undefined],
      ["GET", "/api/datasets", undefined],
      ["GET", "/api/datasets/cases", undefined],
    ]);
    // The request's signal follows the caller's (it also carries the read timeout).
    const passed = (vi.mocked(fetch).mock.calls[0]?.[1] as RequestInit).signal!;
    expect(passed.aborted).toBe(false);
  });

  it("asks for a case's shown run plainly, and for another run of it with ?repeat=", async () => {
    const requests = sent();
    await api.runCase({ run: "r 1", caseId: "a/b" });
    await api.runCase({ run: "r 1", caseId: "a/b", repeat: 3 });
    expect(requests().map(({ url }) => url)).toEqual([
      "/api/eval/runs/r%201/cases/a%2Fb",
      "/api/eval/runs/r%201/cases/a%2Fb?repeat=3",
    ]);
  });

  it("creates a dataset with a POST, and edits one by its file with a PUT, both as JSON", async () => {
    const requests = sent();
    await api.createDataset(edit);
    await api.editDataset("a b.yaml", edit);
    expect(requests()).toEqual([
      { method: "POST", url: "/api/datasets", body: edit, type: "application/json" },
      { method: "PUT", url: "/api/datasets/a%20b.yaml", body: edit, type: "application/json" },
    ]);
  });

  it("queues an extraction as a form: the file or sample, the profile, the pipeline and any overrides", async () => {
    const fetchMock = answers({ id: "j", status: "done", result: {} }, { id: "k", status: "done", result: {} });
    const file = new File(["%PDF"], "scan.pdf", { type: "application/pdf" });
    await api.extractJob({ file, profile: "p.yaml", strategy: "hybrid", overrides: { "ocr.dpi": 300 } });
    await api.extractJob({ sample: "form.pdf", overrides: {} });
    const forms = fetchMock.mock.calls.map((call: unknown[]) => {
      const init = call[1] as RequestInit;
      expect([call[0], init.method]).toEqual(["/api/jobs", "POST"]);
      return [...(init.body as FormData).entries()].map(([key, value]) =>
        value instanceof File ? [key, value.name] : [key, value],
      );
    });
    expect(forms).toEqual([
      [
        ["file", "scan.pdf"],
        ["profile", "p.yaml"],
        ["strategy", "hybrid"],
        ["overrides", '{"ocr.dpi":300}'],
      ],
      [["sample", "form.pdf"]], // no empty overrides
    ]);
  });

  it("deletes a dataset by its file, with no body", async () => {
    const requests = sent();
    await api.deleteDataset("a/b.yaml");
    expect(requests()).toEqual([{ method: "DELETE", url: "/api/datasets/a%2Fb.yaml", body: undefined, type: null }]);
  });

  it("sets a setting by its name, sending only its value and whether to keep it; null clears it", async () => {
    const requests = sent();
    await api.setEnv({ name: "OPENAI API/KEY", value: "sk-1", persist: true });
    await api.setEnv({ name: "X", value: null, persist: false });
    expect(requests()).toEqual([
      {
        method: "PUT",
        url: "/api/env/OPENAI%20API%2FKEY",
        body: { value: "sk-1", persist: true },
        type: "application/json",
      },
      { method: "PUT", url: "/api/env/X", body: { value: null, persist: false }, type: "application/json" },
    ]);
  });
});
