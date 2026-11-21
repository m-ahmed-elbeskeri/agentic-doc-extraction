/**
 * `npm run dev:mock`: the API answered from the server's own recorded responses (src/contract/,
 * which tests/integration/test_api_contract.py writes), so the UI runs without Python. Every run,
 * dataset and case is the recorded one, whatever its name; a job finishes at once with the
 * recorded result; changes (a saved setting, a new dataset) answer as recorded and change
 * nothing, but for an evaluation, whose run is listed under its label. Page images are
 * placeholders. Not for unit tests: those use test/fixtures.ts.
 */
import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";

import type { Plugin } from "vite";

type Json = Record<string, unknown>;

/** A recording, read when the dev server starts. */
const recorded = <T = Json>(name: string): T =>
  JSON.parse(readFileSync(new URL(`../src/contract/${name}.json`, import.meta.url), "utf8")) as T;
const caseAdded = recorded("case-added");
const dataset = recorded("dataset");
const datasetCase = recorded("dataset-case");
const datasetCases = recorded<Json[]>("dataset-cases");
const datasetDeleted = recorded("dataset-deleted");
const datasetSaved = recorded("dataset-saved");
const datasets = recorded<Json[]>("datasets");
const env = recorded("env");
const evalRun = recorded("eval-run");
const evalRunCase = recorded("eval-run-case");
const evalRuns = recorded<Json[]>("eval-runs");
const extract = recorded("extract");
const job = recorded("job");
const jobCancelled = recorded("job-cancelled");
const meta = recorded("meta");

type Answer = { status?: number; body: unknown; type?: string; cookie?: string };
type Route = [method: string, path: RegExp, answer: (m: RegExpMatchArray, body: Json) => Answer];

/** The runs evaluated here, by name, with the label each was asked for: listed first, and opened
 *  as the recorded run under that name and label. */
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

/** A page image: a grey sheet with its number, where the server would send the scan. */
const page = (n: string): Answer => ({
  type: "image/svg+xml",
  body: `<svg xmlns="http://www.w3.org/2000/svg" width="850" height="1100" viewBox="0 0 850 1100"><rect width="850" height="1100" fill="#f4f2ec"/><text x="425" y="550" font-size="48" text-anchor="middle" fill="#9a958a">page ${n} (mock)</text></svg>`,
});

/** For the browser tests (e2e/*.mock.spec.ts): the token the API wants, as AGX_API_TOKEN would
 *  set it; none by default. `POST /api/__mock/token` sets it ({ token: null } to clear it). */
let token: string | null = null;
const authorised = (req: IncomingMessage) =>
  !token ||
  req.headers.authorization === `Bearer ${token}` ||
  (req.headers.cookie ?? "").split(/;\s*/).includes(`agx_session=${token}`);
const refused: Answer = {
  status: 401,
  body: { detail: "this server needs its API token: send Authorization: Bearer <token>" },
};

const ROUTES: Route[] = [
  ["GET", /^\/api\/meta$/, () => ({ body: meta })],
  [
    "POST",
    /^\/api\/session$/,
    () => ({
      body: { token_required: Boolean(token) },
      cookie: token ? `agx_session=${token}; Path=/api; HttpOnly; SameSite=Strict` : undefined,
    }),
  ],
  ["GET", /^\/api\/env$/, () => ({ body: env })],
  ["PUT", /^\/api\/env\/[^/]+$/, () => ({ body: env })],
  ["GET", /^\/api\/eval\/runs$/, () => ({ body: [...[...made.keys()].reverse().map(summaryOf), ...evalRuns] })],
  // A run named "missing-…" is one the server does not have, for the error pages.
  [
    "GET",
    /^\/api\/eval\/runs\/(missing-[^/]+)$/,
    (m) => ({ status: 404, body: { detail: `unknown run ${decodeURIComponent(m[1]!)}` } }),
  ],
  ["GET", /^\/api\/eval\/runs\/([^/]+)$/, (m) => ({ body: runNamed(decodeURIComponent(m[1]!)) })],
  ["GET", /^\/api\/eval\/runs\/[^/]+\/cases\/[^/]+$/, () => ({ body: evalRunCase })],
  ["GET", /^\/api\/datasets$/, () => ({ body: datasets })],
  ["GET", /^\/api\/datasets\/cases$/, () => ({ body: datasetCases })],
  ["POST", /^\/api\/datasets$/, () => ({ body: datasetSaved })],
  ["PUT", /^\/api\/datasets\/[^/]+$/, () => ({ body: datasetSaved })],
  ["DELETE", /^\/api\/datasets\/[^/]+$/, () => ({ body: datasetDeleted })],
  ["GET", /^\/api\/dataset$/, () => ({ body: dataset })],
  ["GET", /^\/api\/dataset\/[^/]+$/, () => ({ body: datasetCase })],
  ["POST", /^\/api\/dataset$/, () => ({ body: caseAdded })],
  ["POST", /^\/api\/jobs$/, () => queued("extract")],
  ["POST", /^\/api\/eval$/, (_m, body) => queued("eval", body.label)],
  ["GET", /^\/api\/jobs\/([^/]+)$/, (m) => doneJob(decodeURIComponent(m[1]!))],
  ["DELETE", /^\/api\/jobs\/([^/]+)$/, (m) => ({ body: { ...jobCancelled, id: decodeURIComponent(m[1]!) } })],
  ["GET", /^\/api\/(?:runs|documents)\/[^/]+\/pages\/(\d+)$/, (m) => page(m[1]!)],
];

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
  const path = new URL(req.url ?? "/", "http://mock").pathname;
  if (!path.startsWith("/api/")) return next();
  const body = req.method === "GET" ? {} : await bodyOf(req);
  if (path === "/api/__mock/token" && req.method === "POST") {
    token = typeof body.token === "string" ? body.token : null;
    return send(res, { body: {} });
  }
  // Every route wants the token once one is set; a session, only the right one.
  const session = path === "/api/session" && req.method === "POST";
  if (session ? token && req.headers.authorization !== `Bearer ${token}` : !authorised(req)) return send(res, refused);
  const route = ROUTES.find(([method, re]) => method === req.method && re.test(path));
  const answer = route
    ? route[2](path.match(route[1])!, body)
    : { status: 404, body: { detail: `no mock for ${req.method} ${path}` } };
  send(res, answer);
}

function send(res: ServerResponse, answer: Answer): void {
  res.statusCode = answer.status ?? 200;
  res.setHeader("Content-Type", answer.type ?? "application/json");
  if (answer.cookie) res.setHeader("Set-Cookie", answer.cookie);
  res.end(typeof answer.body === "string" ? answer.body : JSON.stringify(answer.body));
}

/** The Vite plugin: the API's routes, answered in the dev server itself. */
export function mockApi(): Plugin {
  return {
    name: "agx-mock-api",
    configureServer(server) {
      server.middlewares.use((req, res, next) => void handle(req, res, next));
    },
  };
}
