/** `npm run dev:mock`: the API answered from src/contract/ (recorded by tests/integration/test_api_contract.py),
 *  so the UI runs without Python. Each route of src/contract/endpoints.ts gets its recording; on top of that, any name
 *  gets the recorded run, dataset or case, jobs finish at once, and writes change nothing, except that an evaluation's
 *  run is listed under its label (SPECIAL). Placeholder page images. Not for unit tests. */
import type { IncomingMessage, ServerResponse } from "node:http";

import type { Plugin } from "vite";

import type { EndpointName, Route as Recorded } from "../src/contract/endpoints.ts";
import { ENDPOINTS } from "../src/contract/endpoints.ts";

type Json = Record<string, unknown>;

const evalRun: Json = ENDPOINTS["eval-run"].recording;
const evalRuns: Json[] = ENDPOINTS["eval-runs"].recording;
const extract: Json = ENDPOINTS.extract.recording;
const job: Json = ENDPOINTS.job.recording;
const jobCancelled: Json = ENDPOINTS["job-cancelled"].recording;

type Answer = { status?: number; body: unknown; type?: string; cookie?: string };
/** A path's `:name` parts (or a pattern's groups), decoded, and the request's JSON body. */
type Respond = (params: string[], body: Json) => Answer;
type Route = [method: string, path: RegExp, answer: Respond];

/** Runs evaluated here (name -> requested label): listed first, opened as the recorded run under that name. */
const made = new Map<string, string | null>();
const runNamed = (name: string): Json => {
  const config = evalRun.config as Json;
  return { ...evalRun, name, config: { ...config, label: made.has(name) ? made.get(name) : config.label } };
};
const summaryOf = (name: string): Json => ({
  ...evalRuns[0],
  name,
  baseline: false,
  created: new Date().toISOString().slice(0, 19),
  config: { ...(evalRuns[0]?.config as Json), label: made.get(name) },
});

/** A job as GET /api/jobs/{id} answers it once done: the extraction's or the evaluation's. */
const doneJob = (id: string): Answer => {
  if (!/^(eval|extract)-\d+$/.test(id)) return { status: 404, body: { detail: `unknown job ${id}` } };
  const kind = id.startsWith("eval-") ? "eval" : "extract";
  const result = kind === "eval" ? runNamed(`mock-run-${id}`) : { ...extract, run_id: `mock-${id}` };
  return { body: { ...job, id, kind, status: "done", position: null, result } };
};
let jobs = 0;
const queued = (kind: "eval" | "extract", label?: unknown): Answer => {
  const id = `${kind}-${++jobs}`;
  if (kind === "eval") made.set(`mock-run-${id}`, typeof label === "string" ? label : null);
  return { status: 202, body: { ...(doneJob(id).body as Json), status: "queued", status_url: `/api/jobs/${id}` } };
};

const page = (n: string): Answer => ({
  type: "image/svg+xml",
  body: `<svg xmlns="http://www.w3.org/2000/svg" width="850" height="1100" viewBox="0 0 850 1100"><rect width="850" height="1100" fill="#f4f2ec"/><text x="425" y="550" font-size="48" text-anchor="middle" fill="#9a958a">page ${n} (mock)</text></svg>`,
});

/** The API token for e2e/*.mock.spec.ts, as AGX_API_TOKEN sets it (default none); POST /api/__mock/token sets it. */
let token: string | null = null;
const authorised = (req: IncomingMessage) =>
  !token ||
  req.headers.authorization === `Bearer ${token}` ||
  (req.headers.cookie ?? "").split(/;\s*/).includes(`agx_session=${token}`);
const refused: Answer = {
  status: 401,
  body: { detail: "this server needs its API token: send Authorization: Bearer <token>" },
};

/** Recordings answered otherwise than as they are, by entry; `route` is which of the entry's routes was asked. */
const SPECIAL: { [N in EndpointName]?: (params: string[], body: Json, route: Recorded) => Answer } = {
  "eval-runs": () => ({ body: [...[...made.keys()].reverse().map(summaryOf), ...evalRuns] }),
  "eval-run": ([name]) => ({ body: runNamed(name!) }),
  "job-accepted": (_params, body, [, path]) => (path === "/api/eval" ? queued("eval", body.label) : queued("extract")),
  job: ([id]) => doneJob(id!),
  "job-cancelled": ([id]) => ({ body: { ...jobCancelled, id } }),
};

/** A table path as a pattern: each `:name` part one path segment, captured; the rest as written. */
const pattern = (path: string): RegExp =>
  new RegExp(
    `^${path
      .split("/")
      .map((part) => (part.startsWith(":") ? "([^/]+)" : part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))
      .join("/")}$`,
  );

const RECORDED: Route[] = Object.entries(ENDPOINTS).flatMap(([name, entry]) =>
  entry.routes.map((route): Route => {
    const special = SPECIAL[name as EndpointName];
    return [route[0], pattern(route[1]), (params, body) => special?.(params, body, route) ?? { body: entry.recording }];
  }),
);

/** Tried before the recorded routes: what no recording answers. */
const MOCK_ONLY: Route[] = [
  [
    "POST",
    /^\/api\/session$/,
    () => ({
      body: { token_required: Boolean(token) },
      cookie: token ? `agx_session=${token}; Path=/api; HttpOnly; SameSite=Strict` : undefined,
    }),
  ],
  // A run named "missing-…" is one the server does not have, for the error pages.
  [
    "GET",
    /^\/api\/eval\/runs\/(missing-[^/]+)$/,
    ([name]) => ({ status: 404, body: { detail: `unknown run ${name}` } }),
  ],
  ["GET", /^\/api\/(?:runs|documents)\/[^/]+\/pages\/(\d+)$/, ([n]) => page(n!)],
  // The sidebar's "API docs" link: the real server serves its OpenAPI page; the mock says what it is.
  [
    "GET",
    /^\/api\/docs$/,
    () => ({
      type: "text/html",
      body: '<!doctype html><meta charset="utf-8"><title>API docs (mock)</title><p>This is <code>npm run dev:mock</code>: the API is answered from recordings, so there are no API docs here. Run <code>uv run agx serve</code> and open <code>/api/docs</code> there.</p>',
    }),
  ],
];

const ROUTES: Route[] = [...MOCK_ONLY, ...RECORDED];

/** A JSON request body, or nothing (a form, or none). */
async function bodyOf(req: IncomingMessage): Promise<Json> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as Json;
  } catch {
    return {};
  }
}

async function handle(req: IncomingMessage, res: ServerResponse, next: () => void): Promise<void> {
  const url = new URL(req.url ?? "/", "http://mock");
  const path = url.pathname;
  if (!path.startsWith("/api/")) return next();
  const body = req.method === "GET" ? {} : await bodyOf(req);
  if (path === "/api/__mock/token" && req.method === "POST") {
    token = typeof body.token === "string" ? body.token : null;
    return send(res, { body: {} });
  }
  // Every route wants the token once one is set; a session, only the right one.
  const session = path === "/api/session" && req.method === "POST";
  if (session ? token && req.headers.authorization !== `Bearer ${token}` : !authorised(req)) return send(res, refused);
  // One run of a case evaluated several times: the same path as the shown run's report, with ?repeat=.
  if (req.method === "GET" && url.searchParams.has("repeat") && /^\/api\/eval\/runs\/[^/]+\/cases\/[^/]+$/.test(path))
    return send(res, { body: ENDPOINTS["eval-run-case-repeat"].recording });
  const route = ROUTES.find(([method, re]) => method === req.method && re.test(path));
  const answer = route
    ? route[2](path.match(route[1])!.slice(1).map(decodeURIComponent), body)
    : { status: 404, body: { detail: `no mock for ${req.method} ${path}` } };
  send(res, answer);
}

function send(res: ServerResponse, answer: Answer): void {
  res.statusCode = answer.status ?? 200;
  res.setHeader("Content-Type", answer.type ?? "application/json");
  if (answer.cookie) res.setHeader("Set-Cookie", answer.cookie);
  res.end(typeof answer.body === "string" ? answer.body : JSON.stringify(answer.body));
}

export function mockApi(): Plugin {
  return {
    name: "agx-mock-api",
    configureServer(server) {
      // A bug in the mock answers 500 with its message, rather than leaving the request hanging.
      server.middlewares.use((req, res, next) => {
        handle(req, res, next).catch((e: unknown) => {
          if (res.headersSent) return res.end();
          send(res, { status: 500, body: { detail: `mock error: ${e instanceof Error ? e.message : String(e)}` } });
        });
      });
    },
  };
}
