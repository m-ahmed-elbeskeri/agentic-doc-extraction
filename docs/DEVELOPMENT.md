# Where things are

A tour of the code for a developer about to change it. How to install, run and test it is
in the README's [Development](../README.md#development) section, and how to extend it in
[Change it](../README.md#6-change-it).

## The Python package

```
src/agentic_extractor/
  pipeline.py        the orchestrator: plan (which agents a strategy runs, in order), the
                     review loop, and stopping a run between agents (RunStopped)
  core/              the data model:
    review_ledger.py the review lifecycle: what is in doubt, what the models said, what settles
    state.py         the blackboard every agent reads and writes (DocumentState)
    records.py       its records: candidates, issues and the generic IssueCodes, messages
    shapes.py        the JSON records typed (model usage, run metrics, the run report)
    document.py      assembling the output document from the candidates (schema-shaped)
    template.py      the form template: sections, labels, answer zones, each field's kind
    paths.py  schema.py
  reading/           reading a document:
    derived_rules.py fields computed from other evidence (rule: in the template); a registry
    marks.py         pixel readings: tick-box ink, strike-through, signatures
    pdf.py           every PyMuPDF call, behind one process-wide lock (it is not thread-safe)
    normalize.py
  forms/             contract.py: FormContract (template, schema, model, rules, codes,
                     settings, BAML function names) and register_form. Every package here is
                     found on its own (forms/__init__.py); one per form:
    aj_bell_bare_trust/  __init__.py registers it; template.yaml (the layout), model.py
                     (Pydantic), output.schema.json, rules.py (business rules in registries),
                     field_rules.py (NI prefixes), codes.py (its issue codes), settings.py
  agents/            one module per agent: ocr, layout, rules_extractor (with rules_marks.py,
                     the tick-box, title and signature readers it holds), normalizer,
                     reconciler, cross_check (with regions.py, crop-level OCR), validator,
                     vlm_extractor, synthesizer
    model_io.py      what every model agent shares: prompts, a field's format, usage
    review/          the review agents: answers.py (what an answer does to a field: decide),
                     reader.py (one request of crops, applying answers), agents.py (the
                     reviewer and the escalation agent, each composing a reader)
  ocr_engines/       the engine registry, rapidocr (default), tesseract; budget.py (one
                     process-wide OCR budget); cache keys from each engine's identity
  vlm/               the provider registry; anthropic, litellm, baml and handoff adapters;
                     prices.py (each model's list price); handoff.py (answers kept by the
                     question asked: VlmRequest.replay); the response cache, tracing and lazy
                     wrappers (+ generated baml_client)
  evaluation/        compare (scoring by field kind), suite (datasets, gates, edits), runner,
                     history (past runs), report
  server/            app.py builds the FastAPI app from routes/ (extract, evals, datasets, meta,
                     env); context.py the shared state; jobs.py the job queue (cancelling,
                     progress) and queued.py waiting on a job from a route; auth.py the
                     optional API token; pages.py page images; static/ the built web app
  metrics.py         run metrics and review quality (what counts as flagged: is_flagged)
  plugins.py         loads other packages' providers, engines and forms (entry points)
  tracing.py  files.py (atomic writes)  config.py  mistakes.py  cli.py
  resources/         the prompts
tests/
  unit/              one file per module or agent (test_review.py: what an answer does and
                     what a round leaves flagged; test_review_agents.py: the agents themselves);
                     test_docs.py keeps the README's names and the docstrings' references true
  integration/       the pipeline on both PDFs, the CLI, the server, tracing, the API contract
evals/               suite.yaml, smoke.yaml (datasets and their gates), golden/, baselines/,
                     handoff/ (the model answers behind the published figures)
configs/             pipeline profiles
scripts/             benchmarks and the OCR agreement study (linted and type-checked too)
baml_src/            BAML types and functions
```

## The web app

`web/src/` is React 19 + TypeScript, built with Vite, with no UI library, no router and no data
library. It needs Node 22, as CI uses (`web/.nvmrc`, `engines` in `package.json`). `npm run dev`
serves it on :5173 with the API proxied to `agx serve`, which must be running (`uv run agx
serve` in another terminal). `npm run dev:mock` needs no server: the dev server answers the API
itself from the server's recorded responses (`src/contract/`, through `mock/mockApi.ts`); every
run and dataset is the recorded one, a job finishes at once, and nothing is saved. `npm run
check` runs `typecheck`, `lint` (ESLint and Stylelint), `format:check` and `test` in turn;
`npm run format` fixes the formatting it finds; `npm run build` writes into the Python package.

### Layout

```
web/src/
  App.tsx          the shell: sidebar, the page for the address, a skip link, the API token
                   dialog; holds the jobs and the Playground's store for every page
  pages.tsx        what each page of lib/routes' ROUTES draws
  lib/             pure helpers, no React code (React's types only, which ESLint enforces):
                   routes (ROUTES), address (reading and writing the URL), format, labels,
                   fields, folders, a11y (row picks, roving focus), metrics/ (run and case
                   figures, the run list's columns), pickerRules, queueLabel, lookups
                   (defaultDataset, profileOf), storageKeys (every key the app keeps in the
                   browser's storage) ...
  api/             the server's API: client.ts (every call), http.ts (JSON requests,
                   ApiError), auth.ts (the optional API token: kept once the server accepts it),
                   pollJob.ts (following a queued job), types.ts (the API's JSON in the
                   server's own names, typed by hand to mirror server/models.py), cache.ts,
                   queries.ts, useApi.ts
  hooks/           React hooks and contexts several pages share: useAddress (the address as
                   state), useKeys (shortcuts, as callback refs), useAction (a save or delete:
                   under way, and what it failed with), useLabels, useFolders, useElapsed ...
  session/         what App holds for the whole visit, across pages: task.ts (one run: start,
                   cancel, resume; it keeps its last result and the job that made it), jobs.ts
                   (the extraction and the evaluation, and the jobs a reload resumes),
                   playgroundStore.ts (the Playground's setup and the result last opened, kept
                   while the page is not shown)
  components/      UI several pages share: PageHead, PageTitle, Alert, SafeButton, SetupFoot,
                   Sidebar, RunsTable, PageViewer, PipelinePicker, Tabs, Segmented, Tip, Tag,
                   FieldMarks, RunMarks, TokenDialog ...; a component with styles of its own
                   has them beside it (Name.module.css)
  views/           one folder per page, index.tsx its entry, <page>.module.css its own styles
                   and those several of its components share; a component's own are beside it
    playground/    extract one PDF: Setup and its Dropzone, the result panels, SaveCase, the
                   pipeline diagram (pipeline/: its geometry, and the order and roles from the
                   profile's plan in meta)
    evaluate/      run a pipeline over every case of a dataset (its DatasetPicker, useDataset)
    runs/          the list (with its dataset filter)
      run/         one run: RunDetail and its tabs (Summary, Case by case, Fields,
                   Configuration), caseColumns (the case-by-case table's columns); on Fields,
                   the cases and the case's views and sections sit in a sidebar on the right
      case/        one case of a run: CaseReport and its views (field map, tables, the pages)
      gates/       a case's gate as its run recorded it (its limits and the server's reasons),
                   which both run/ and case/ show; nothing is worked out from the dataset
    datasets/      the datasets, one dataset and its cases, the dataset form
    settings/      environment settings, folders and profiles
  styles/          the global CSS, in one cascade layer, so a CSS Module (unlayered) wins over
                   it whatever order the bundle loads them in: tokens, base, shell (the frame
                   and page heads), controls, tables, status (the classes code builds at run
                   time: tag-, status-, sev-, band-, conf-, tone-) and viewer (a page's boxes)
  contract/        the server's recorded answers and request schemas, and the tests on them
  test/            typed fixtures from the recordings (fixtures.ts), and checks on the code
                   itself: the layers rule, every CSS Module class used exists, no global rule
                   aims at a module's class, no global class only one page or component uses
web/eslint/        layers.js, the rule that keeps the layers apart
web/e2e/           the browser smoke test (Playwright)
```

The layers, bottom up, are `lib`, `api`, `hooks`, `session`, `components`, then one folder
per page in `views/`. `lib` uses only itself (and the API's types); `api` uses `lib`;
`hooks` and `session` each use `lib` and `api`, not each other; `components` use all four; a page uses
everything shared, never another page's folder. `eslint/layers.js` resolves every relative
import, however it is spelled, and checks it; `src/test/layers.test.ts` proves it refuses each
bypass. Imports are sorted (`simple-import-sort`, fixed by `npx eslint --fix`), one import per
module but for a separate `import type` (`no-duplicate-imports`).

### Data flow

```mermaid
flowchart LR
  Q["queries: a key and its request"] --> C["cache: one answer per key"]
  C --> U["useApi"] --> V["view"]
  V -- "save, delete" --> A["api/client"]
  V -. "invalidate after it" .-> C
  J["jobs and tasks, held in App"] -. "an evaluation done: invalidate the runs" .-> C
  H["the address (lib/address, hooks/useAddress)"] <-- "useHashParams, writeParams" --> V
```

* **Reading.** A view names what it needs with a `queries` builder and reads it with `useApi`,
  which subscribes to the cache: every view asking for one key shares one request and one
  answer, kept until it is invalidated. `refetchOnMount` loads again on each visit, for what
  changes outside the app (runs made from the command line). A request still on its way when
  the last view leaves its key is aborted. A failed load says so in an `Alert` with "Try
  again" (`reload`); App also retries meta by itself, after 1, 2, 4 ... seconds (at most 30),
  the wait growing until meta loads.
* **Changing.** A view calls `api/client` itself, then invalidates what it changed:
  `invalidateDatasets()` after a dataset or case is saved or deleted; `writeQuery` and
  `invalidateAll()` after a setting. A view on screen with an invalidated key loads it again,
  showing the old answer meanwhile.
* **The API token.** With `AGX_API_TOKEN` set on the server, every API request needs it,
  `/api/meta` included (only `/api/session` and `/api/health` are open). `api/auth.ts` sends it as a bearer header once known; on a 401 it asks once (a
  native modal dialog) for every request refused meanwhile, calls `POST /api/session` with it
  (the cookie lets page images load), keeps it for the tab, and sends each refused request
  again, once.
* **Long work.** An extraction and an evaluation are jobs on the server's queue (`POST
  /api/jobs`, `POST /api/eval`), each followed by `pollJob` (its place in the queue, its
  progress, then its result) inside a task in `session/`, made once in App: a page follows one with
  `useTask` and may leave mid-run. A poll the server cannot answer (no connection, 502 to 504)
  is tried again with backoff until the job's deadline; then the task says it lost track of
  the job, which may still be running, and still offers to cancel it. The job being followed
  is kept in sessionStorage, so a reload picks it up again. Cancel sends `DELETE
  /api/jobs/{id}`; the task stays running (`stopping`) until the server says the job ended, so
  no new run can start beside one still going, and then it is `cancelled` (or, if the job
  finished first, its result arrives). The extraction task keeps its last result and the id of
  the job that made it; a finished evaluation invalidates the runs.
* **The address.** State a link should restore lives in the address, read through
  `useHashParams` only (the route itself is just the page and its argument) and changed with
  `writeParams`: a run's tab, case, view, field and the run compared with (`vs=`); the runs'
  dataset filter; the case open in a dataset and whether it is being edited (`edit=1`); and
  the job behind the Playground's result (`job=`), the source of truth for what it shows: a
  link, a reload or Back to another job fetches that one's result while the server holds it.
  The Playground's setup is kept in its store (and, but for an uploaded PDF, across a reload).
* **Focus.** Each page's head is a `PageHead` (the error page's too), but for a run's, which
  is `RunHeader`: the way back, the title and the verdict, the same on every tab. Every page's
  `h1` is a `PageTitle`, which takes focus when
  its page has just opened (a loading page's title hands it on to the loaded page's). A button
  turned off while it may have focus is a `SafeButton` (`aria-disabled`), so whoever pressed it
  keeps focus. A tooltip's text is always on the page, visually hidden, as its trigger's
  description; only the popup people see is drawn on the body while shown.

**Why not TanStack Query or a router.** The app has five pages and a handful of queries; the
cache (`api/cache`) and the hash routes (`lib/routes`, `lib/address`) are small, have no
dependencies and are tested on their own. What they lack, and a library would bring: retries
for ordinary loads, garbage collection by time rather than by count, refetching on window
focus and on reconnect, devtools, and nested routes or route loaders. Reach for TanStack Query or a router
when the app needs those, not before.

### How to add ...

* **A page or view.** Add `{ id, label }` to `ROUTES` in `lib/routes.ts` (the sidebar and
  `readRoute` follow from it) and what it draws to `PAGES` in `pages.tsx` (a `Record` over the
  views, so a page without one fails to compile). Make a folder `views/<name>/` with an
  `index.tsx` that opens with a `PageHead`, and its styles in `<name>.module.css` beside it.
  What two pages share goes in `components/`, `hooks/` or `lib/`.
* **An API call.** Add the request to `api/client.ts` (`get` or `send` from `http.ts`; a
  queued job goes through `pollJob`), its types to `api/types.ts` in the server's own names
  (a key optional only if older saved runs lack it), and, for something views read, a builder
  in `api/queries.ts` whose key covers every argument. Test the request and its error in
  `client.test.ts`. Once `tests/integration/test_api_contract.py` has recorded its answer
  into `contract/`: assign it its type in `contract/contract.test.ts` (tsc checks every
  required key) and list it in `contract/keys.test.ts` (every key sent must be known, every
  optional key seen); build its test data in `test/fixtures.ts` and give it a route in
  `web/mock/mockApi.ts`. A request body's schema is in `contract/requests.json`: add a full
  sample to `REQUEST_SAMPLES` (fixtures) and to `contract/requests.test.ts`.
* **A run or case metric column.** A run-list column is one entry in `RUN_METRICS`
  (`lib/metrics/runColumns.ts`); a case-by-case column one in `CASE_METRICS`
  (`views/runs/run/caseColumns.ts`). Each says how to read, format, sort and tone its value; the
  figures themselves are worked out in `lib/metrics/figures.ts`, null when a run predates them
  (shown as "not recorded"). Test the column in the file's own test, and the figure in
  `figures.test.ts`.
* **State in the address.** Read it with `useHashParams().get(key)` and write it with
  `writeParams({ key: value })`: a replace by default, or `push` when Back should step back
  through it. A null or empty value removes the key. Keep the key's name in one constant, and
  test the round trip (a link opening on it, Back and Forward) in the view's test. A dataset
  is named by its file (`dataset_file`, as `#/datasets/<file>` does) or by its name
  (`dataset_name`, the runs' filter), as the server names them, never a bare `dataset`. A form with unsaved changes
  asks before the app leaves it (`guardLeaving` in `lib/address.ts`: its links and `go()`
  before they go; Back and Forward once they have moved, putting the form's URL back on a "stay";
  closing the tab gets the browser's question).
* **Styling in 5 rules.** (1) A class one component uses goes in its own `Name.module.css`,
  taken as `styles["x"]`. (2) What several components of one page use goes in the page's
  `<page>.module.css`, taken as `shared["x"]`. (3) What several pages use goes in a global
  sheet in `styles/` (controls, tables, viewer), as a plain class name. (4) A class code builds
  at run time (`status-${s}`, `tag-${tone}`) and the class it modifies go in `styles/status.css`.
  (5) A parent that restyles a child component sets a plain hook class (`run-summary`) and the
  child's own module styles itself under it: `:global(.run-summary) .delta`. The CSS tests
  (`src/test/cssModules.test.ts`, `globalCss.test.ts`) say which rule a class breaks and where
  to move it. The details:
* **A style.** A class one component uses goes in that component's own module beside it
  (`Name.module.css`, taken as `styles["x"]`). A page's folder module (`<page>.module.css`,
  taken as `shared["x"]` by its components) holds its entry's (index.tsx) classes, those several
  of its components use, and what a rule ties to them (a module cannot name another's class).
  A parent that styles a child component in its context does it through a global hook class
  (`has-side`, `run-summary`): the child's module says `:global(.has-side) .x`.
  `src/test/cssModules.test.ts` fails on a class a module does not define, one nothing uses,
  and one in a folder module that only one component uses. A class several pages use goes in
  the global sheet for what it draws
  (`controls.css`, `tables.css`, `viewer.css`); one code builds at run time (`status-${s}`),
  and the class beside it that it modifies, in `status.css`. A global rule never names a
  module's class: the app renames it, so the rule would match only in the tests, which keep the
  names as written. `src/test/globalCss.test.ts` fails on such a rule, and on a global class
  only one page or component uses.

### Testing

* `npm test` runs Vitest once; `npx vitest` watches and runs again on each change, and `npx
  vitest run src/views/runs` (or a file, or `-t "part of a test's name"`) runs only those. The
  shared setup (`src/testSetup.ts`) clears the API cache, unmounts
  what a test drew and restores mocks after each test. Keyboard and focus tests use
  `@testing-library/user-event`; `src/App.axe.test.tsx` runs axe on each page.
* `npm run coverage` writes a coverage report (`coverage/index.html`); it is for reading, not
  a gate.
* `npm run e2e` runs the Playwright smoke test in `e2e/`: offline, it extracts the bundled
  small sample in the Playground, evaluates the smoke dataset, opens the run and the new-dataset
  form (as the browser lays it out, where a CSS Module's classes are renamed), checking each
  page with axe (serious and critical violations fail) and walking one path by keyboard alone.
  It does not start a server: start one first (`make web && uv run agx serve`, which serves the
  app as built), then run it, against `AGX_URL` if that is not `http://127.0.0.1:8000`. It adds
  a run labelled "e2e smoke" to that server's reports folder. The first time, `npx playwright
  install chromium` fetches the browser. `npm run e2e:mock` runs the same test against `npm run
  dev:mock`, which it starts itself, and the mock-only specs (`e2e/*.mock.spec.ts`: the token
  dialog, with the mock wanting a token, and a missing run): a quick check of the UI with no
  Python; CI runs the real one.
* A page's test support (rendering it with App's stores, say) sits beside it as
  `<name>.test-utils.tsx`, out of coverage; `src/test/` holds what any test may use.
