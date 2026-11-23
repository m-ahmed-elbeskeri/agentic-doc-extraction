# Where things are

A tour of the code for a developer about to change it, and how to extend it
([below](#extending-the-python-package)). How to install, run and test it is in the README's
[Development](../README.md#development) section.

## The Python package

**Python 3.11 or 3.12 only.** The OCR engine, `rapidocr-onnxruntime` (pinned at 1.4.4), ships
no wheels for Python 3.13, so `pyproject.toml` caps `requires-python` at `<3.13`. Lift the cap
once a release of it (or its replacement, `rapidocr` with `onnxruntime`) installs on 3.13 and
`make eval-gates` gives the same figures, since the OCR results are what the gates hold.

```
src/agentic_extractor/
  pipeline.py        the orchestrator: plan (which agents a strategy runs, in order), the
                     review loop, and stopping a run between agents (RunStopped)
  core/              the data model:
    review_ledger.py the review lifecycle: what is in doubt, what the models said, what settles
    state.py         the blackboard every agent reads and writes (DocumentState)
    records.py       its records: candidates, issues and the generic IssueCodes, messages
    confidence.py    every fixed confidence an agent gives or applies, named, in one place
    shapes.py        the JSON records typed (model usage, run metrics, the run report)
    document.py      assembling the output document from the candidates (schema-shaped)
    template.py      the form template: sections, labels, answer zones, each field's kind
    paths.py  schema.py
  reading/           reading a document:
    derived_rules.py fields computed from other evidence (rule: in the template); a registry
    marks.py         pixel readings: tick-box ink, strike-through, signatures
    pdf.py           every PyMuPDF call, behind one process-wide lock (it is not thread-safe)
    normalize.py     each field kind's normaliser (NORMALIZERS); dates.py the dates; glyphs.py
                     what they all return (Normalized) and OCR's look-alike glyphs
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
  evaluation/        compare (scoring by field kind), suite (a dataset: cases, gates),
                     suite_edit (changing suite files from the web app), runner, history (past
                     runs), report
  server/            app.py builds the FastAPI app from routes/ (extract, evals, datasets, meta,
                     env); datasets.py the datasets on disk for those routes; context.py the
                     shared state; dataset_index.py every dataset in the suite folder and the
                     ground truth of a PDF; uploads.py the uploaded PDFs (named, kept, pruned
                     at most hourly); env.py the server's variables (EnvStore); jobs.py the job
                     queue and queued.py waiting on a job from a route; auth.py the optional API
                     token; pages.py page images; static/ the built web app
  run_report.py      the run report (what `agx extract -r` writes, what the API returns)
  resources/         the prompts
```

The small modules at the top of the package, each one job (they are not one `settings/`
package: `registries` needs the provider and engine registries above it, the others nothing):

| Module | What it is for |
|---|---|
| `config.py` | the settings, typed: one model per profile section, every default |
| `loading.py` | loading them: profile, `AGX__` variables, `--set` |
| `registries.py` | checking a profile's names (provider, engine, form) against what is registered |
| `environment.py` | the project root, `.env`, the API token's variable, which hosts are local |
| `folders.py` | a run's folders made absolute for the run and relative again in a report |
| `files.py` | atomic writes, tolerant reads of the caches, `file_version` (a file as a cache key) |
| `plugins.py` | loading other packages' providers, engines and forms (entry points) |
| `errors.py` | every error the package raises on purpose, at the bottom layer: which are the user's (one line, exit 2 or 4xx) and the server's lookups (404, 410, 409); anything else is a bug |
| `metrics.py` | a run's latency, cost and review load; what counts as flagged |
| `tracing.py` | OpenTelemetry: one trace per run, one span per agent and model call |
| `cli.py` | `agx` |

The package is layered, bottom up: these settings and utilities, `core`, `reading`, `forms`,
`ocr_engines`/`vlm`/`registries`, `agents`, the pipeline, `evaluation`, then the server and
the CLI. A module imports only from its own layer or below, and inside `server`, `vlm`,
`evaluation`, `agents`, `core` and `reading` the same holds one level down (in `server`: the
stores, then `context`, then `queued` and `datasets`, then the routes, which never import each
other, then `app`); no module imports its own package's `__init__`.
`tests/unit/test_layers.py` checks every module.

Three tiers of tests: `make test-unit` runs `tests/unit` only (about 20 s: every module and
agent on small inputs, no PDF read end to end), for a quick check while editing; `make test`
adds `tests/integration` and the web app's unit tests (about 90 s), what to run before a
commit; `make test-all` adds the slow 8-page OCR run.

```
tests/
  unit/              one file per module or agent (test_review.py: what an answer does and
                     what a round leaves flagged; test_review_agents.py: the agents themselves);
                     test_docs.py keeps the README's names and the docstrings' references true
  integration/       the pipeline on both PDFs, the CLI, the server, tracing, the API contract
evals/               suite.yaml, smoke.yaml (datasets and their gates), golden/, baselines/,
                     handoff/ (the model answers behind the published figures)
configs/             pipeline profiles
scripts/             benchmarks, the OCR agreement study, check_output.py (the committed output
                     is what the code produces), make_heldout.py (the held-out re-fills) and
                     rescore_run.py (a kept run scored again with the current scoring, from its
                     saved outputs: no model called); linted and type-checked too
baml_src/            BAML types and functions
```

## Extending the Python package

Each recipe names the file to edit; `make check` (or `make check-py` without Node) then runs
lint, types, tests and the gated evals.

**Support another form.** A form's own code and data are one package under `forms/`:

1. Copy `src/agentic_extractor/forms/aj_bell_bare_trust/` beside it, with its own package
   name and **template id** (`id:` in `template.yaml`, `template_id` in its `FormContract`):
   a taken id is refused.
2. Edit its `template.yaml`: sections, printed labels, answer zones, tick boxes, and the
   measurements of its boxes (`defaults:`).
3. Replace its JSON Schema, Pydantic model, business rules and issue codes, each code with
   what it means (`MEANINGS` in `codes.py`; a code without one is refused).
4. Register it with `forms.register_form(forms.FormContract(...))` in its `__init__.py`; a
   package under `forms/` is found on its own.
5. For the BAML provider only, add its typed functions to `baml_src/`.

`tests/integration/test_another_form.py` does all of this for a made-up one-page form (its PDF
drawn by the test), extracted by the unchanged pipeline and scored by a one-case suite. A
suite of another form says so with `template:` (an id or a YAML path), and the server checks
its labels against that form (`tests/integration/test_server_datasets.py`).

A new **kind of value** (a template's `normalize:`) is registered, not added to the core:
`register_kind(name, normalize, canonical)` (`reading/kinds.py`), from the form's package when it
is imported. `normalize` turns a reading into a `Normalized` (the value, whether it is valid,
the repairs made); `canonical`, optional, is what the eval compares (without it, the text
ignoring case and spacing). A template naming a kind no one registered is refused when it
loads. The built-in kinds are registered the same way (`reading/normalize.py`);
`tests/integration/test_another_form.py` adds a club's membership number. Only a new way of
reading the page (a template `kind:`, such as a tick box) needs a branch in the rules extractor.

Still AJ Bell's outside its package: `pipeline.template` defaults to `aj_bell_bare_trust`
(set it in a profile); the bundled suites, golden files, profiles, sample PDFs and the BAML
functions are this form's; the normaliser's defaults are British (postcodes, NI numbers, the
known email domains, which are real providers only; a form's own go in
`normalization.extra_email_domains`). A domain that could be real is never changed
(`jose@example.org` stays as written); one that cannot be is repaired to the closest known
one, logged and flagged (`j.doe@gmai1.com` becomes `j.doe@gmail.com`). The Playground starts on the suite's first
case found in the data folder.

**Add an agent.**

1. Subclass `agents.base.Agent`, set `name` and `role`, and write `run(state)`.
2. Read and write `DocumentState`; raise a doubt with `self.issue(...)` (`reviewable=True`
   sends the field to review) and leave the next agent a note with `self.tell(...)`.
3. Add it to `ExtractionPipeline.plan`: an `if`/`else` per strategy, the one place that
   decides what runs. Put it behind a setting, so existing profiles (and the kept hand-off
   answers, keyed by what a model is shown) do not change.
4. Test it on a state built without a PDF (`tests/conftest.py:make_state`).

**Add a model provider.** Implement `vlm.VlmClient.complete_json` (raise `VlmError` when a
call fails), register it with `vlm.register_provider("name", vlm.Provider(build,
has_credentials))`, and add its models to `vlm/prices.py`. `vlm.provider: name` selects it.
A taken name (a built-in's included) is refused unless `replace=True`.

**Add an OCR engine.** Implement `ocr_engines.OcrEngine.recognize` (and `cache_identity` if a
setting changes what it reads) and decorate its factory with `@ocr_engines.register("name")`
(`replace=True` to replace a registered one).

**From another package.** Name the module that registers a provider, engine or form under
`[project.entry-points."agentic_extractor.plugins"]` in your `pyproject.toml`
(`my_plugin = "my_package.agx_plugin"`); it is loaded before the first registry lookup.

**An issue code or a business rule.** A generic code goes in `IssueCode` (`core/records.py`),
a form's own in its `codes.py`. If a confident model reading settles it, add it to
`SETTLED_BY_REVIEW`; issues are withdrawn only through `DocumentState.retract` and
`settle_reviewed`. A business rule is a function in the form's `rules.py` returning
`Finding`s, in one of its rule tuples (`PERSON_RULES`, `TRUSTEE_RULES`,
`BENEFICIARY_RULES`, `DOCUMENT_RULES`).

**A prompt** is a file in `resources/prompts/*.md`. Changing one changes the question, so
every kept hand-off answer it is part of must be asked again.

## The web app

`web/src/` is React 19 + TypeScript, built with Vite, with no UI library, no router and no data
library. It needs Node 22, as CI uses (`web/.nvmrc`, `engines` in `package.json`). Every command
below runs in `web/`.

### The mental model

The browser holds three kinds of state, and every page is built from them:

1. **What the server said** lives in one cache, by key (`api/cache.ts`). A view asks with
   `useApi(queries.something())`; every view asking the same key shares one request and one
   answer. After a change, the view marks the keys it changed out of date and they load again.
2. **Long work** (an extraction, an evaluation) is a job on the server's queue, followed by a
   task that App holds (`session/`). Pages read the task; it goes on while they are away, and a
   reload picks the job up again.
3. **What a link should restore** (the run's tab, the case shown, the Playground's result) is in
   the URL (`#/runs/<name>?case=…`). Pages read it with `useHashParams` and change it with
   `writeParams`; Back and Forward then just work.

Anything else is ordinary React state inside a component, or a small per-tab store (`session/`)
for what must outlive a page being left (a form half filled, the Playground's setup).

### At a glance

- **Five pages**, one folder each in `src/views/`: the **Playground** extracts one PDF and shows
  what it read; **Evaluate** runs a pipeline over a dataset; **Runs** lists the evaluations and
  opens one, down to a case on its pages; **Datasets** holds the hand-labelled cases; **Settings**
  shows the pipelines and the server's settings.
- **Five primitives** carry the rest (each has its section below): the cache and `useApi` for
  reading the API, tasks and jobs for long work, the address (state in the URL), leave guards
  for unsaved changes, and state adjusted while rendering.
- **Where to start**: run `npm run dev:mock` and click through the pages (First hour, step 2),
  then open the page's folder in `src/views/` and its `index.tsx`. The Glossary has the app's
  own words; "How to add ..." has the recipes for the common changes.

### First hour

A path through the app for a newcomer, in order: run it, test it, then make the two most common changes.

1. **Install.** `cd web && npm ci`, then `npx playwright install chromium` for the browser
   tests. Both are needed once per machine.
2. **Run it without Python.** `npm run dev:mock`, then open http://localhost:5173. The dev
   server answers the API itself from recorded answers (`src/contract/`, through
   `mock/mockApi.ts`): every run and dataset is the recorded one, a job finishes at once, and
   nothing is saved. Click through the five pages in the sidebar.
3. **Run it against the real server.** `uv run agx serve` in one terminal, `npm run dev` in
   another. The dev server (on :5173) passes `/api` on to `agx serve`.
4. **Test it.** `npm run check` runs the type-check, ESLint and Stylelint, the format check
   and the unit tests with the coverage floor; it must pass before a change is done. `npm run
   e2e:mock` runs the browser tests against the mock (it starts the dev server itself).
   `npm run format` fixes formatting; `npx eslint --fix .` sorts imports.
5. **Find your way.** A page is a folder in `src/views/` (the Runs page is `views/runs/`). Code
   shared by pages sits in `components/`, `hooks/`, `session/`, `api/` and `lib/`; Layout,
   below, says which may use which. The five primitives, below, are the ideas the rest is
   built on.
6. **Add a page.** Add `{ id, label }` to `ROUTES` in `lib/routes.ts` and the page to `PAGES`
   in `pages.tsx`, then make `views/<name>/index.tsx` exporting `<Name>Page`, opening with a
   `PageHead`. The full recipe is under "How to add ...".
7. **Add an API call.** The request in `api/client.ts` and its types in `api/types.ts`; once
   the server's contract test has recorded its answer, an entry in `contract/endpoints.ts`; if a
   view reads it, a query in `api/queries.ts`. The full recipe is under "How to add ...".
8. **Build.** `npm run build` writes the app into the Python package
   (`src/agentic_extractor/server/static/`), which `agx serve` serves.

### Glossary

The app's own words, as the code and this guide use them.

- **Run.** One evaluation: a pipeline scored over a dataset, saved by the server. **Case**: one
  document in a dataset, with its hand-made **golden label** (the values it should read).
- **Pipeline** (or **profile**). A config file in the configs folder saying how a document is
  read (offline rules, or a vision model). **Dataset**: a suite file listing cases and the
  **critical fields**, the patterns of field paths that matter most.
- **Gate.** The bar a case must clear to pass: a minimum F1, a minimum share of critical fields
  right, and a schema-valid output.
- **Flagged** (or **sent for review**). A field a check marked for a person to look at. A
  **silent error** is a wrong field no check flagged: the worst kind, as nobody would look.
  **Quarantined**: kept out of the output.
- **Repeats.** An evaluation can run each document several times ("Runs per document"), as a
  model can answer differently each time. The **shown run** is the worst of a case's runs: the
  one the case report scores field by field (`shown_repeat`, numbered from 1).
- **B, or `vs`.** The other run in a comparison; the run page shows how a case changed from B.
- **Baseline.** The run marked as the reference; regressions are fields right there but wrong now.
- **Lens** (`CaseLens`). What a case report's tables, field map and page view share, so they
  never disagree: the silent and flagged fields, the field in focus, and B's results.
- **Job** and **task.** A job is long work on the server's queue (an extraction, an
  evaluation). A task, in the app, follows one job: running, progress, result, how it ended.
- **Query** and **key.** A query names data a view needs: a key (`run:x:case:y`) and the
  request that loads it. Views asking for one key share one request and one answer.
- **Leave guard.** A question ("discard your changes?") a page with unsaved changes registers,
  asked before the app leaves it.
- **Own result, linked job** (the Playground's `?job=`). The own result is the one the
  extraction task made, in this tab. A **linked job** is another job the URL names (a link
  pasted, or Back): the page reads it from the server and shows its result, running nothing.
  One still running is **followed** by the task (or **waits** while the user's own run goes on);
  one that **ended** without a result (failed, cancelled, gone from a restarted server, or lost
  track of) is named with the reason.

### The five primitives

Most of the app is plain components; five small ideas carry the rest. Each is one or two files,
and Data flow (below) says how they work together.

1. **The cache and `useApi`** (`api/cache.ts`, `api/useApi.ts`, `api/queries.ts`): one request
   and one answer per key, shared by every view that asks. See Reading and Changing.
2. **Tasks and jobs** (`session/task.ts`, `session/jobs.ts`): long work followed outside any
   page, so it survives leaving the page and a reload. See Long work.
3. **The address** (`lib/address.ts`, `hooks/useAddress.ts`, `hooks/useUrlBackedReducer.ts`):
   what a link should restore lives in the URL. See The address.
4. **Leave guards** (`lib/leaveGuards.ts`): a page with unsaved changes asks before the app
   leaves it. See "State in the address" under How to add.
5. **Adjusting state during render**: a prop change that must reset state the user changed
   does so while rendering, so no frame shows the old state. See State adjusted while rendering.

### Layout

Where things live, by layer, bottom up. Each folder may use only the ones above it in this
list (`eslint/layers.js` checks it).

- `lib/`: pure helpers with no React code. The URL (`routes`, `address`), the leave guards,
  formatting and display names (`format`, `labels`, `errors`), fields and their confidence
  bands, keyboard helpers (`a11y`), run and case figures (`metrics/`), `storageKeys`, the
  one list of everything the app keeps in browser storage, `dropGuard` (a file dropped outside a
  drop zone does nothing), and `moduleState`, where each module
  that keeps state for the whole page registers how to clear it (for the tests).
- `api/`: the server's API. `client.ts` has every call, `http.ts` the JSON requests and
  `ApiError`, `timeout.ts` the read and write timeouts, `auth.ts` the optional API token,
  `pollJob.ts` following a queued job, `types.ts` the API's JSON (typed by hand, see Data flow),
  and the cache (`cache.ts`, `queries.ts`, `useApi.ts`).
- `hooks/`: React hooks and contexts several pages share: the address as state
  (`useAddress`), `useUrlBackedReducer`, keyboard shortcuts (`useKeys`), a save in progress
  (`useAction`), focus after a disclosure opens or closes (`useFocusOnToggle`), title focus
  (`titleFocus`), labels and folders.
- `session/`: what App holds for the whole visit: the tasks and jobs, and the Playground's and
  Evaluate's kept state (`playgroundStore`, `evaluateStore`, built with `sessionStore`).
- `components/`: UI several pages share, such as `AppProviders` (the stores every page uses),
  `PageHead`, `PageTitle`, `Crumb` (the way back above a title), `Alert`, `LiveNote` (a status
  note always in the page, so it is announced), `SafeButton`, `Sidebar`, `RunsTable`,
  `PageViewer`, `Tip` and `ColumnGuide`, `ModalDialog` and `TokenDialog`.
- `views/<page>/`: one folder per page; `index.tsx` is its entry (exporting `<Name>Page`).
  The pages are `playground/` (extract one PDF), `evaluate/` (run a pipeline over a dataset),
  `runs/` (the list, one run in `run/`, one case in `case/`, the recorded gates in `gates/`),
  `datasets/` (the datasets, one dataset, its cases and the label editor) and `settings/`.
- Beside them: `App.tsx` (the shell: sidebar, skip link, the page for the address, the token
  dialog), `pages.tsx` (which page each route draws), `styles/` (the global CSS, one cascade
  layer), `contract/` (the server's recorded answers and the tests on them) and `test/`
  (fixtures and the checks on the code itself). Outside `src/`: `eslint/layers.js` and `e2e/`
  (the Playwright tests).

The layers, bottom up, are `lib`, `api`, `hooks`, `session`, `components`, then one folder
per page in `views/`. `lib` uses only itself (and the API's types), and `api` uses `lib`.
`hooks` and `session` each use `lib` and `api`, not each other. `components` use all four. A
page uses everything shared, never another page's folder.

The app's own code is imported as `@/<path under src>` (`@/lib/format`), but for a file in the
same folder (`./Setup`), and, inside a page, its own folders (`../runs.module.css`: a page never
names `views/`). The alias is set in
`tsconfig.json` and `vite.config.ts`, which `vitest.config.ts` reuses. `eslint/layers.js`
resolves both spellings and checks the layer each lands in, and it refuses a bare path that is
not a package (`lib/format`), which only a misconfigured resolver would find.
`src/test/meta/layers.test.ts` proves it refuses each bypass. Imports are sorted
(`simple-import-sort`, fixed by `npx eslint --fix`), one import per module but for a separate
`import type` (`no-duplicate-imports`). A `.tsx` file exports components only
(`react-refresh/only-export-components`, so hot reload can swap it in place). Pure code lives in
`.ts` files beside the components that use it, one file per topic (`evaluate/estimate.ts`,
`run/caseColumns.ts`, `runs/runFilter.ts`). Small helpers with no topic of their own go in the
folder's `helpers.ts` (`LabelEditor.tsx` takes `readLabel` from `datasets/helpers.ts`). A
context goes in a `.ts` file of its topic (`run/deltaOptions.ts`), or in `hooks/` when several
pages use it.

### Data flow

How data is read, changed and followed, and what lives in the URL.

```mermaid
flowchart LR
Q["queries: a key and its request"] --> C["cache: one answer per key"]
C --> U["useApi"] --> V["view"]
V -- "save, delete" --> A["api/client"]
V -. "invalidate after it" .-> C
J["jobs and tasks, held in App"] -. "an evaluation done: invalidate the runs" .-> C
H["the address (lib/address, hooks/useAddress)"] <-- "useHashParams, writeParams" --> V
```

#### Reading

A view names what it needs with a `queries` builder and reads it with `useApi`,
which subscribes to the cache: every view asking for one key shares one request and one
answer, kept until it is invalidated. `refetchOnMount` loads again on each visit, for what
changes outside the app (runs made from the command line). A request still on its way when
the last view leaves its key is aborted, and a read with no answer in 30 s fails as a timeout
("the server did not answer within 30 s"), which counts as unreachable. A JSON write (a save,
a delete, a cancel) gets 60 s. Uploads and long jobs are not timed: a job is queued at once
and followed by polling, each poll a timed read. A
failed load says so in an `Alert` with "Try again" (`reload`); App also retries meta by
itself, after 1, 2, 4 ... seconds (at most 30), the wait growing until meta loads. A failed
load is tried again when a view next shows its key, but for a 404: that is the server's
answer, kept until invalidated or tried again by hand. While a key reloads, `useApi` still
returns the old data (so the page does not blank out) and sets `stale`: show such data, but
decide nothing on it (start no job, take no branch) until `stale` is false.

#### Changing

A view calls `api/client` itself, then invalidates what it changed:
`invalidateDatasets()` after a dataset is saved or a case added, and `writeQuery` and
`invalidateAll()` after a setting. A deleted dataset is `forgetDataset(file)`: its own
answer is dropped rather than loaded again (it would 404), and the lists load again. A view
on screen with an invalidated key loads it again, showing the old answer meanwhile.

#### The API token

With `AGX_API_TOKEN` set on the server, every API request needs it,
`/api/meta` included; only `/api/session` and `/api/health` are open. `api/auth.ts` sends
it as a bearer header once known. On a 401 it asks once, in a modal dialog, for every
request refused meanwhile. It then calls `POST /api/session` with the token (the cookie lets
page images load). Accepted, the token is kept for the tab and each refused request is sent
again, once. Refused, or with the server out of reach (a network failure or a timeout), the
token is not kept and the dialog asks again, saying which.

#### Long work

An extraction and an evaluation are jobs on the server's queue (`POST
/api/jobs`, `POST /api/eval`). `pollJob` follows each one (its place in the queue, its
progress, then its result) inside a task in `session/`, made once in App. A page reads a
task with `useTask` and may leave mid-run.
- A poll the server cannot answer is tried again with backoff. "Cannot answer" means
  fetch itself failed (a `NetworkError`), the read timed out, or a proxy said 502 to 504;
  any other error, a bug in the app's own code included, surfaces at once.
- Past the client's deadline (counted from when the job started running, not queueing),
  the app stops following and says it lost track of the job, which may still be running,
  with an offer to cancel it. It never cancels the job by itself: an evaluation's paid model
  calls are not thrown away.
- Page images are authorised by the session cookie, which expires after 12 h. An image that
  fails to load starts the session again once and retries (`hooks/useImageStatus`).
- The job being followed is kept in sessionStorage, so a reload picks it up again: App
  resumes it in a layout effect, before any page's own effects run. What the
  app keeps there carries a version and is checked when read back: a value of another shape
  is dropped, not used.
- Cancel sends `DELETE /api/jobs/{id}`. The task stays running (`stopping`) until the server
  says the job ended, so no new run can start beside it. Then it is `cancelled`, or, if the
  job finished first, its result arrives.
- The extraction task keeps its last result, the id of the job that made it and what that run
  was started with. When it stops following a job, it writes the job's final status into the
  cache (the Playground may have read that job as running from a link). A finished evaluation
  invalidates the runs.

#### Runs per document (repeats)

What a run made with repeats reports (each figure's average,
lowest and highest, every run's figures, the worst run shown, the per-pass and total time and
cost) is in [EVALUATION.md, Repeats](EVALUATION.md#repeats). For the web app, two facts matter:
a case's own fields are its worst run (`shown_repeat`, numbered from 1), the only one scored
field by field; and `GET /api/eval/runs/{name}/cases/{case}?repeat=k` gives what run k read,
unscored.

On the pages, Evaluate sets the count ("Runs per document"). The Runs page
and the case-by-case table show "Critical fields correct" (the worst case's share, and "all
right in k of N runs"), and a run made with repeats is marked "×N". Time and cost, there and on
the run page, are one pass, with every run together on a second line ("$0.56 for 10 runs");
Evaluate's estimate is an earlier run's pass, per case, times the cases and the runs asked for
(`views/evaluate/estimate.ts`). A case report opens on the
shown run. Its "Runs of this document" table links each run to `?repeat=k` on the run page
(`views/runs/case/repeats.ts`, `viewedRepeat`), which draws what run k read on its pages,
unscored: no right or wrong marks, field map or tables, as those belong to the shown run. A box
says "Viewing run k of N" and links back to the shown run; Back works too. A `repeat` the
case lacks (or the shown run's own) opens the shown run, and switching case drops it.

#### The address

State a link should restore lives in the address, read through
`useHashParams` only (the route itself is just the page and its argument) and changed with
`writeParams`: a run's tab (a click adds a history entry, arrowing along the tabs replaces it,
so Back skips the tabs passed), case, view, field and the run compared with (`vs=`); the runs'
dataset filter; the case open in a dataset and whether the dataset is being edited
(`edit=1`; closing the form replaces that entry rather than stepping Back); and the job
behind the Playground's result (`job=`), the one record of which result is shown. Its rules
(which result shows, and the one time the page writes the URL) are at the top of
`views/playground/resultAddress.ts`, one state machine (own, reading, linked, following,
waiting, ended) with a transition-table test. In short, a job the URL names that the
extraction task did not make is read from the server and shown, running nothing; a job still
running is handed to the task once per page view, so its progress and Cancel show, and a job
that ends without a result says why. The Playground's setup is kept in its store (and, but
for an uploaded PDF, across a reload).

#### The Playground's result, step by step

The parts: the extraction task (`session/task.ts`, made in `session/jobs.ts`) runs or follows one
job and keeps its last result with what that run was started with (`from`: the URL's job then);
`views/playground/resultAddress.ts` decides what is shown and when the URL is written;
`useResultAddress` holds its state in a `useReducer` whose reducer is that same `step`, gives it
each render's facts and carries out what it asks; the playground store
keeps `seenResult` so a page shown again knows which result it has already dealt with.

```mermaid
sequenceDiagram
  participant U as User
  participant P as Playground (resultAddress)
  participant T as Extraction task
  participant S as Server
  U->>P: Extract (URL names job A)
  P->>T: start, from = A
  T->>S: POST /api/jobs, then poll job B
  U->>P: opens a link to job X mid-run
  P->>S: GET /api/jobs/X (read, shown; nothing runs)
  S-->>T: job B done
  T->>P: result B, from A
  Note over P: the URL names X, not A: the link stays, B is marked seen
  U->>P: Back to #/playground?job=A
  P->>S: GET /api/jobs/A (shown as a linked job)
```

To change it, change `step` in `resultAddress.ts` and its transition table in
`resultAddress.test.ts` first; the hook should stay a thin carrier. The behaviour a user sees
is pinned by `views/playground/PlaygroundState.test.tsx` (links, Back, reloads, a run going on,
every way a linked job ends) and `Playground.fetch.test.tsx` (a reload mid-run, through fetch).
A rewrite that reads the task's own result through the job's cached query too (so `?job=` alone
decides what is shown) was weighed twice: it would drop the own/linked split, but the URL write, a
link opened mid-run and Back after a write still need `from` and `seenResult`, and the task's
running state (progress, Cancel) is not in the cache, so it would not be smaller.

#### State adjusted while rendering

Where a prop change must reset state the user changed, the
component sets it during render, not in an effect, so no frame shows the stale state. React
calls this "adjusting some state when a prop changes"
(https://react.dev/learn/you-might-not-need-an-effect#adjusting-some-state-when-a-prop-changes).
It is used in `RunsTable` (a tick on a run the filter
hides is dropped for good), `PlaygroundPage` (a new result reopens the panels on its first
page), `useRetry` (the backoff restarts after a success) and `useUrlBackedReducer` (a URL
change is read in). Anything that can be derived instead is derived (`PageViewer`'s tooltip
belongs to the page it was shown on).

#### Focus

Each page's head is a `PageHead` (the error page's too), but for a run's, which
is `RunHeader`: the way back, the title and the verdict, the same on every tab. Every page's
`h1` is a `PageTitle`, which takes focus when
its page has just opened (a loading page's title hands it on to the loaded page's). A button
that can be turned off is a `SafeButton` (`aria-disabled`), so whoever pressed it keeps
focus. A tooltip's text is always on the page, visually hidden, as its trigger's
description; only the popup people see is drawn on the body while shown. A single-key
shortcut works only while focus is inside its own region (`useKeysWithin`), never from
anywhere on the page (WCAG 2.1.4): J and K step through a case's mistakes from inside the page
view. While a job runs, the sidebar marks its page's link ("Playground, running").

### How to add ...

The recipes for the common changes, in the order to do them.

* **A page or view.** Add `{ id, label }` to `ROUTES` in `lib/routes.ts` (the sidebar and
  `readRoute` follow from it) and what it draws to `PAGES` in `pages.tsx` (a `Record` over the
  views, so a page without one fails to compile). Make a folder `views/<name>/` with an
  `index.tsx` exporting `<Name>Page` (as every page does), which opens with a `PageHead`, and
  its styles in `<name>.module.css` beside it.
  What two pages share goes in `components/`, `hooks/` or `lib/`.
* **An API call.** Five steps, the last two only when they apply:
  1. The request in `api/client.ts` (`get` or `send` from `http.ts`; a queued job goes through
     `pollJob`). A call with two or more strings takes them as one named object
     (`api.runCase({ run, caseId }, { signal })`), so none can be swapped for another; a URL the
     app links to rather than fetches (a page image) goes in `urls`. Test the request and its
     error in `client.test.ts`.
  2. Its types in `api/types.ts`, in the server's own names (a key optional only if older saved
     runs lack it).
  3. Once `tests/integration/test_api_contract.py` has recorded the answer into `contract/`, one
     entry in `ENDPOINTS` (`contract/endpoints.ts`): the recording, its type and its route(s).
     `contract.test.ts`, `keys.test.ts` and the mock server (`web/mock/mockApi.ts`) all read it.
     A recording of a route already listed, but with a query (`eval-run-case-repeat`, the case
     report with `?repeat=k`), gets no route of its own, as the mock matches the path alone: the
     mock answers it by hand before the routes.
  4. If views read it: a builder in `api/queries.ts` whose key covers every argument.
  5. If it takes a body: a full sample in `REQUEST_SAMPLES` (`test/fixtures.ts`), checked by
     `contract/requests.test.ts` against `contract/requests.json`.

  Why the types are not generated is under "Why it is built this way".
* **A run or case metric column.** A run-list column is one entry in `RUN_METRICS`
  (`lib/metrics/runColumns.ts`); a case-by-case column one in `CASE_METRICS`
  (`views/runs/run/caseColumns.ts`). Each says how to read, format, sort and tone its value; the
  figures themselves are worked out in `lib/metrics/figures.ts`, null when a run predates them
  (shown as "not recorded"). A second line under the figure (as "all right in 2 of 3 runs")
  is the column's `sub`. Test the column in the file's own test, and the figure in
  `figures.test.ts`.
* **State in the address.** Read it with `useHashParams().get(key)` and write it with
  `writeParams({ key: value })`: a replace by default, or `push` when Back should step back
  through it. A null or empty value removes the key. Keep the key's name in one constant, and
  test the round trip (a link opening on it, Back and Forward) in the view's test. A dataset
  is named by its file (`dataset_file`, as `#/datasets/<file>` does) or by its name
  (`dataset_name`, the runs' filter), as the server names them, never a bare `dataset`. A form
  with unsaved changes registers its question with `leaveGuards.add(stay)`
  (`lib/leaveGuards.ts`, whose header has the table of what asks when), and calls
  `leaveGuards.allowNext()` before leaving on purpose (saved, or its own Cancel asked).
  `main.tsx` installs the guards when it loads, before `createRoot`, and `testSetup.ts` for the
  tests. `e2e/leave.mock.spec.ts` checks Back, stay and leave in a real browser, which matters:
  there React renders between two listeners of one event, which jsdom never shows.
* **A style.** The app is for a laptop: there are no layouts for phone or tablet widths, and no
  media query below 900px. Three rules. The CSS tests (`src/test/meta/cssModules.test.ts`, `globalCss.test.ts`)
  name the rule a class breaks and the file to move it to.
  1. **Beside its user.** A class one component uses goes in its own `Name.module.css`
     (`styles["x"]`). One that several components of a folder use goes in that folder's module,
     `<folder>.module.css` (`pageStyles["x"]`), with the page entry's own classes and any class
     a rule ties to them.
  2. **Global when shared or built.** A class several pages use, or one code builds at run time
     (`status-${s}`, `tag-${tone}`, with the class it modifies), goes in the global sheet in
     `styles/` for what it draws (`controls.css`, `tables.css`, `viewer.css`, `status.css`), as
     a plain class name.
  3. **Hooks across modules.** A parent restyles a child component only through a plain hook
     class it sets (`has-side`, `run-summary`), styled in the child's module:
     `:global(.run-summary) .delta`. A global rule never names a module's class: the build
     renames it, so the rule would match only in the tests, which keep the names as written.

  The sheets stay split by what they draw rather than merged into one utilities sheet: they are
  one cascade layer, so merging would change nothing at run time but the file to look in.

### Testing

How to run the tests, what the shared setup resets, and what the browser tests cover.

* `npm test` runs Vitest once; `npx vitest` watches and runs again on each change, and `npx
  vitest run src/views/runs` (or a file, or `-t "part of a test's name"`) runs only those.
  After each test, the shared setup (`src/testSetup.ts`) calls `resetModuleState()`
  (`lib/moduleState.ts`), which clears what every loaded module keeps for the page (the API
  cache and its timers, the API token, the leave guards, a page image's session renewal), then
  clears sessionStorage and localStorage, unmounts what the test drew, and restores mocks. A test that needs storage sets it itself. Keyboard and focus
  tests use `@testing-library/user-event`; `src/App.axe.test.tsx` runs axe on each page. The
  DOM matchers of `@testing-library/jest-dom` (`toHaveAttribute`, `toBeDisabled` ...) are set up
  for every test; a query that finds the element is check enough (`screen.getByRole(...)` throws
  when it is not there), so it needs no `expect(...).toBeTruthy()` around it. `src/test/meta/`
  holds the tests on the code itself (the layers, the CSS rules); the App's own tests sit beside
  `App.tsx`, as the layers keep `src/test/` from importing the app.
* The `*.fetch.test.tsx` files render a page with only `fetch` stubbed, so the whole request
  stack runs (client, http, auth, cache, jobs): `views/runs/Runs.fetch.test.tsx` covers a failed
  list and Try again, a 401 that asks for the token and sends the request again, and a read
  that times out; `views/playground/Playground.fetch.test.tsx` follows an extraction a reload
  interrupted to its result.
* `npm run coverage` runs the tests and writes a coverage report (`coverage/index.html`). It
  fails below the floor in `vitest.config.ts` (`coverage.thresholds`), set about two points
  under the current figures: raise it when coverage rises, and test new code rather than lower it.
  `npm run check`, `make test` and CI's web job all run it, so the floor holds everywhere.
  On a recent laptop the whole run takes under a minute with coverage (30 to 50 s) and less without,
  more on a slower or busy machine; the first test of each file pays for importing the app
  (vmThreads, the fastest pool here).
* `npm run e2e` runs the Playwright smoke test in `e2e/`: offline, it extracts the bundled
  small sample in the Playground, evaluates the smoke dataset, opens the run and the new-dataset
  form (as the browser lays it out, where a CSS Module's classes are renamed), checking each
  page with axe (serious and critical violations fail). One stretch is by keyboard alone: after a
  reload, Tab to the skip link and Enter, Tab on to the result's tabs, the arrow keys along
  them, and Tab into the selected tab's panel; on the run page, Tab from a case's view tabs (in the
  sidebar, first in the page though drawn on the right) into the case they show.
  It does not start a server: start one first (`make web && uv run agx serve`, which serves the
  app as built), then run it, against `AGX_URL` if that is not `http://127.0.0.1:8000` (and
  `AGX_API_TOKEN` if it needs one). It saves an "e2e smoke" run in the server's reports folder
  (`AGX_REPORTS_DIR`, default `evals/reports`), which the API cannot delete, and says so when it
  starts. To keep it out of your runs, serve a throwaway folder for the test, as CI does:
  `AGX_REPORTS_DIR=/tmp/agx-e2e-reports uv run agx serve`; otherwise delete the "e2e smoke" run
  folder afterwards. The first time, `npx playwright
  install chromium` fetches the browser. `npm run e2e:mock` runs the same test against `npm run
  dev:mock`, which it starts itself, and the mock-only specs (`e2e/*.mock.spec.ts`): the token
  dialog, with the mock wanting a token, and a missing run (`errors.mock.spec.ts`); Back on a
  form with changes (`leave.mock.spec.ts`); and another run of a document evaluated several
  times, opened from its row and left by link and by Back (`repeats.mock.spec.ts`). A quick
  check of the UI with no Python. CI's web job runs it, and the e2e job runs the real one.
* A page's test support (rendering it with App's stores, say) sits beside it as
  `<name>.test-utils.tsx`, out of coverage; `src/test/` holds what any test may use.

### Why it is built this way

**Why not TanStack Query or a router.** The app has five pages and a handful of queries; the
cache (`api/cache`) and the hash routes (`lib/routes`, `lib/address`) are small, have no
dependencies and are tested on their own. What they lack, and a library would bring: retries
for ordinary loads, garbage collection by time rather than by count, refetching on window
focus and on reconnect, devtools, and nested routes or route loaders. Reach for TanStack Query
or a router when the app needs those, not before.

**Why the API's types are written by hand.** `api/types.ts` is not generated from
`/api/openapi.json` (with openapi-typescript, say), because that schema is too loose to type the
app from. Every JSON route declares its response, but the server keeps reports as open
dictionaries (`dict[str, Any]`), so many members are untyped, among them the ones the app reads
most: `RunReport.fields`, `agent_trace` and `issues`, `EvalRunSummary.cases`, `Meta.profiles`
and `CaseReport.report`. Generated types would be `unknown` exactly there. The safety net is
the recorded contract instead, and it checks both ways: `contract/contract.test.ts` fails when
the server stops sending a key the types require, and `contract/keys.test.ts` when it sends a
key the types do not know, or never sends one they call optional.
