# Agentic Document Extraction

## Quick start

```sh
uv sync --all-extras                                          # Python 3.11-3.12, uv
uv run agx extract data/DataExtraction.pdf -o out.json -r out.report.json
uv run agx eval --strategy rules                              # scorecard + quality gates
make web && uv run agx serve                                  # web app on http://127.0.0.1:8000
docker compose up --build                                     # or all of it in Docker, on :8000
```

Offline by default; the first scan takes about 90 s (OCR), later runs about a second. Every
run stays on the machine unless you choose a model: set `ANTHROPIC_API_KEY` and pick a model
profile ([How to use it](#how-to-use-it)).

A multi-agent system that reads a scanned, handwritten **AJ Bell bare-trust application form**
(`data/DataExtraction.pdf`) and produces JSON that conforms to the supplied schema, with every
value traceable to where it came from: its box on the page, or, when a model reads whole
pages (the `vlm` strategy), the pages it read. It runs **fully offline** by default (OCR,
layout rules and pixel analysis) and can use a **vision-language model** to read every section
or only to re-check the fields the validator flags. Quality is measured against a
**hand-labelled golden dataset**, and CI enforces it on every push. Offline, the scan scores
F1 0.870 (40 of 47 fields; the misses are handwriting misreads) and the digital form 1.000,
both schema-valid. With the full agent team the scan scores **1.000 with no silent errors**:
on that one labelled scan, with the model answers given by Claude subagents through the
hand-off provider (not API calls), and with thresholds tuned on the same scan.

| Deliverable | Where |
|---|---|
| JSON output for `DataExtraction.pdf`, offline (`rules`, the default) | [`output/DataExtraction.json`](output/DataExtraction.json) |
| Its run report: provenance per field, issues, agent trace | [`output/DataExtraction.report.json`](output/DataExtraction.report.json) |
| JSON output from the full agent team (`configs/handoff-cascade.yaml`, the kept hand-off answers) | [`output/DataExtraction.cascade.json`](output/DataExtraction.cascade.json) |
| Its run report | [`output/DataExtraction.cascade.report.json`](output/DataExtraction.cascade.report.json) |
| Golden dataset and labelling evidence | [`evals/golden/`](evals/golden/) |
| Design, agents and assumptions | [`docs/DESIGN.md`](docs/DESIGN.md) |
| Evaluation method, experiment log, model results | [`docs/EVALUATION.md`](docs/EVALUATION.md) |
| Settings, profiles, providers, tracing | [`docs/CONFIGURATION.md`](docs/CONFIGURATION.md) |
| Capacity, deployment and authentication | [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) |
| A tour of the code | [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md) |

The offline output is the default deliverable because anyone can reproduce it, byte for byte,
with no key and nothing leaving the machine; it scores 0.870 and flags its doubts. The cascade
output is the better answer (1.000 on this scan), but its model answers are the ones kept in
`evals/handoff/`, given by Claude subagents standing in for Haiku and Sonnet, so it is labelled
as such. CI checks that both files are what the code produces (`scripts/check_output.py`).

## Results: from free to 100%

Each step adds one agent or one model to the one before, measured on the scanned form (47
labelled fields; the digital form scores 1.000 at every step). The goal for a KYC form is **no
silent errors** (no wrong value that nobody is asked to check), then as few fields as possible
needing a person, then cost.

| Step | Pipeline | F1 | Critical fields | Silent errors | Fields not flagged | Est. per 1,000 forms (lower bound) |
|---|---|---|---|---|---|---|
| 0 | Offline: OCR, layout, template rules, normaliser, reconciler, validator | 0.870 | 0.889 | 3 | 72% | $0 |
| 1 | + **cross-check agent**: a second, independent OCR read; disagreements are flagged | 0.870 | 0.889 | **0** | 48% | $0 |
| 2 | Step 0 + **Haiku reviewer** on the flagged crops | 0.936 | 0.889 | 1 | 68% | ≈ $1.00 |
| 3 | + **escalation agent**: Sonnet re-reads only Haiku's unsure answers | 0.979 | 1.000 | 1 | 87% | ≈ $9.90 |
| **4** | **Step 3 + cross-check** (`configs/hybrid-cascade.yaml`) | **1.000** | **1.000** | **0** | 85% | **≈ $9.10** |
| ref | Sonnet reviews every flagged crop | 0.979 | 1.000 | 1 | 85% | ≈ $17.30 |
| ref | Opus reviews every flagged crop | 0.979 | 1.000 | 1 | 85% | ≈ $36.80 |
| ref | Opus reads every page (`vlm` strategy) | 1.000 | 1.000 | 0 | 92%* | ≈ $184.20 |

\* Not measured: a value a model reads from whole pages is given a fixed confidence of 0.9
(`VLM_DEFAULT_CONFIDENCE`; the extraction schema asks for values, not how sure the model is),
so whether it is flagged depends on that constant, not on the model.

The model answers come from Claude Code subagents standing in for each model through the
`handoff` provider, not from API calls; costs leave out thinking tokens, so they are lower
bounds; two cases, labels transcribed by Claude, thresholds chosen on the same form. Each step,
the caveats and the full model table are in
[docs/EVALUATION.md](docs/EVALUATION.md#the-results-ladder-step-by-step). CI holds steps 1 and
4 to zero silent errors on every push, from the answers kept in the repository.

## How to use it

A Claude profile without a key stops before it starts (exit 2); a LiteLLM or BAML profile is
only checked by its first model request, after the offline steps (a refused key is exit 2
too). `--strategy auto` uses a model only when a key is found, and says so. Under Docker, `docker compose run --rm extract`
and `docker compose run --rm eval` do the same as below.

### 1. Extract a document

```sh
uv run agx extract scan.pdf -o scan.json -r scan.report.json             # offline, free
uv run agx extract scan.pdf -c configs/hybrid-cascade.yaml -o scan.json  # best accuracy, needs a key
uv run agx extract scan.pdf --set ocr.cross_check=true                   # one setting, any profile
```

`-o` is the schema-valid JSON; `-r` the run report: each field's value, confidence, page and
box, the agent that produced it and every change made to it, the issues and the agent trace
(`-v` shows progress). What a person should check is the report's `issues`;
`needs_human_review` is true while any warning or error remains, and the eval counts a field as
flagged by the same rule (`Issue.needs_person`). Exit codes: 0 done, 3 with `--fail-on-error`
when an error remains, 2 a usage or settings mistake. `agx validate file.json` checks any JSON
against the schema; `agx config -c X.yaml` prints the effective settings.

### 2. Choose a pipeline

Profiles in [`configs/`](configs/) are complete pipelines; `--set key=value` overrides any
setting ([CONFIGURATION](docs/CONFIGURATION.md)).

| If you need | Use | Est. per 1,000 forms | Scanned-form result |
|---|---|---|---|
| No API key, nothing leaves the machine | `offline.yaml` | $0 | F1 0.870, 3 silent errors |
| No API key, and every misread answer flagged | `offline-crosscheck.yaml` | $0 | F1 0.870, all 7 mistakes flagged |
| The best accuracy for the money | `hybrid-cascade.yaml` (`ANTHROPIC_API_KEY`) | ≈ $9.10 | F1 1.000, no silent errors on the labelled scan (hand-off answers) |
| One model, simpler to reason about | `hybrid-claude.yaml` | ≈ $17-37 | F1 0.979 |
| A model reads every page | `vlm-claude.yaml` | ≈ $184 | F1 1.000 |
| Another provider or a local model | `litellm-*.yaml`, `baml-*.yaml`, `*-ollama.yaml` | varies | not measured |
| To try a model without an API | `handoff-*.yaml` (see 4.) | estimated | as above |

### 3. Run the eval suite

```sh
uv run agx eval                                         # default dataset, profile's strategy
uv run agx eval -c configs/offline-crosscheck.yaml      # score any profile against its gate
uv run agx eval --suite evals/smoke.yaml                # the 1-second smoke dataset
uv run agx eval --case full-scanned-form --show-correct # one case, every field
uv run agx eval --baseline evals/baselines/rules.json   # fail on any field that regressed
```

It prints a scorecard (F1, precision, recall, critical-field accuracy, time, cost,
straight-through rate, errors flagged, silent errors) and every wrong field, and writes
`eval_results.json` and `eval_report.md` to `--out-dir` (default `evals/reports/latest` in
the project). It exits 1 when a gate fails, which is what CI relies on.

* **Read silent errors first**: a flagged wrong value costs a glance, an unflagged one ships.
* **Gates** are set per case in the suite file (`thresholds`): minimum F1 and critical-field
  accuracy, schema validity and the most silent errors allowed, per strategy and per profile
  (`profile.gate`). A case without the gate a run asks for is NOT GATED, and the eval exits 1.
* **Add a golden case**: the PDF in `data/`, its golden JSON in `evals/golden/` and an entry in
  the suite file; or save a Playground result as a case. Either way it has no gates until you
  set them, so a gated run fails until someone has checked the label and measured the case.
* **Datasets** are suite files in `evals/`. `--update-baseline PATH` saves a run that passed
  every gate as the baseline `--baseline` checks against.

### 4. Try a model without an API key (hand-off)

The `handoff` provider writes each model request (prompt, schema, image crops) to
`.agx_handoff/<id>/` and reads back an `answer.json` that a person or another agent writes.
The answers behind the published figures are kept in [`evals/handoff/`](evals/handoff/), so
every model row reproduces on a fresh clone without a model.

```sh
uv run agx eval -c configs/handoff-cascade.yaml   # 1.000 on the scan, no silent errors (kept answers)
uv run agx eval -c configs/handoff-hybrid.yaml --set vlm.model=claude-sonnet-5-5   # ≈ $17.30
uv run agx handoff -c configs/handoff-cascade.yaml --check   # exit 1 if a request is waiting
```

To ask something new, answer each request `agx handoff` lists, re-run until nothing waits,
then keep the answers with `agx handoff -c configs/handoff-cascade.yaml --keep`.

### 5. Web app and API

`make web && uv run agx serve` (or `docker compose up`) serves both on port 8000.

| Page | What it is for |
|---|---|
| **Playground** | Run one PDF through any profile: time, cost, the review queue, the agent diagram, every value as a box on the page; save the result as a labelled case |
| **Evaluate** | Run a profile over a dataset as a job, with its progress; Cancel stops it on the server |
| **Runs** | Every run: per-case F1, silent errors, time, cost and gates; each run by case, by field and its configuration; any two runs compared field by field |
| **Datasets** | Each dataset's cases, gates, critical fields and pages; create, edit and delete datasets |
| **Settings** | Which keys and secrets are set (masked), the folders, the profiles; editable only from the server's machine |

The API is documented at `/api/docs`. Slow work goes through a bounded job queue:
`POST /api/jobs` and `POST /api/eval` return a job id, `GET /api/jobs/{id}` its progress and
result, `DELETE /api/jobs/{id}` cancels it. Set `AGX_API_TOKEN` and **every** `/api` route
needs it (`/api/meta` and the docs included; only `/api/session`, `/api/health` and the web
app's own files are open): `Authorization: Bearer <token>`, or the session cookie the web app gets once you
enter the token ([DEPLOYMENT](docs/DEPLOYMENT.md#authentication)).

### 6. Change it

Each recipe names the file to edit; `make check` (or `make check-py` without Node) then runs
lint, types, tests and the gated evals.

**Support another form.** A form's own code and data are one package under `forms/`:

1. Copy `src/agentic_extractor/forms/aj_bell_bare_trust/` to a new folder beside it, and give
   it its own package name and **template id** (`id:` in `template.yaml`, `template_id` in its
   `FormContract`): a taken id is refused.
2. Edit its `template.yaml`: the sections, printed labels, answer zones and tick boxes, plus
   the measurements of its boxes (`defaults:`).
3. Replace its JSON Schema, Pydantic model, business rules and issue codes, with what each
   code means (`MEANINGS` in `codes.py`; a code without one is refused).
4. Register it with `forms.register_form(forms.FormContract(...))` in its `__init__.py`; a
   package under `forms/` is found on its own.
5. For the BAML provider only, add its typed functions to `baml_src/`.

What it cannot add without editing the core: a **new kind of value**. Field kinds are a fixed
list (`Kind` in `core/records.py`); a new one also needs a normaliser in `NORMALIZERS`
(`reading/normalize.py`), a comparison rule in `evaluation/compare.py` if it is an identifier,
and, for a new way of reading the page (a template `kind:`), a branch in the rules extractor.
The normaliser's UK defaults (country aliases, email domains) are generic settings too.

`tests/integration/test_another_form.py` does all of this for a made-up one-page membership
form (its PDF drawn by the test): template, schema, model, a rule with its code and meaning,
registered, extracted by the unchanged pipeline and scored by a one-case suite. What is still
AJ Bell's outside its package: `pipeline.template` defaults to `aj_bell_bare_trust` (set it in
a profile), the bundled suite, golden files and profiles are this form's, the normaliser's
defaults are British (postcodes, NI numbers, the known email domains, to which a near-miss
domain is repaired: `jose@example.org` becomes `example.com`, logged), the BAML functions in
`baml_src/` and the web app's sample PDFs. The Playground starts on the first case of the
suite whose PDF is in the data folder.

**Add an agent.**

1. Subclass `agents.base.Agent`, set `name` and `role`, and write `run(state)`.
2. Read and write `DocumentState`; raise a doubt with `self.issue(...)` (`reviewable=True`
   sends the field to review) and leave the next agent a note with `self.tell(...)`.
3. Add it to `ExtractionPipeline.plan`, the one place that lists what a strategy runs.
4. Test it on a state built without a PDF (`tests/conftest.py:make_state`).

**Add a model provider.** Implement `vlm.VlmClient.complete_json` (raise `VlmError` when a
call fails), register it with `vlm.register_provider("name", vlm.Provider(build,
has_credentials))`, and add its models to `vlm/prices.py`. `vlm.provider: name` selects it.

**Add an OCR engine.** Implement `ocr_engines.OcrEngine.recognize` (and `cache_identity` if a
setting changes what it reads) and decorate its factory with `@ocr_engines.register("name")`.

**Extend it from another package.** Name the module that registers a provider, engine or form
under `[project.entry-points."agentic_extractor.plugins"]` in your `pyproject.toml`
(`my_plugin = "my_package.agx_plugin"`); it is loaded before the first registry lookup.

**Add an issue code or a business rule.** A generic code goes in `IssueCode`
(`core/records.py`), a form's own in its `codes.py`. If a confident model reading settles it,
add it to `SETTLED_BY_REVIEW`; issues are withdrawn only through `DocumentState.retract` and
`settle_reviewed`. A business rule is a function in the form's `rules.py` returning `Finding`s,
in one of its rule tuples (`PERSON_RULES`, `TRUSTEE_RULES`, `BENEFICIARY_RULES`,
`DOCUMENT_RULES`).

**Change a prompt** in `resources/prompts/*.md` (the next run asks the model again), or **the
web app** ([DEVELOPMENT](docs/DEVELOPMENT.md#the-web-app)).

### Considerations

* **Personal data.** Offline profiles keep everything on the machine; model profiles send crops
  of the flagged fields (or whole pages, for `vlm`) to the provider. The caches and hand-off
  folders hold extracted text and crops: clear them to forget a document. Tracing exports
  prompts and answers only with `tracing.capture_content`. The API is open on this machine
  only unless `AGX_API_TOKEN` is set ([DEPLOYMENT](docs/DEPLOYMENT.md#authentication)): on a
  machine other people use, set it, since "this machine" means every user on it. The Settings
  page keeps the folders it sets inside the project unless the server starts with
  `AGX_ALLOW_EXTERNAL_PATHS=1`.
* **What the numbers can tell you.** Two labelled cases, labels transcribed by Claude,
  thresholds tuned on the same form, model results from hand-off answers: they show the
  pipelines work and how the trade-offs fall, not production accuracy.
* **Identity data is never rewritten silently**: a repaired value loses confidence and, for
  names, is flagged for confirmation.
* **Speed**: about 90 s of OCR per cold scan on an 8-core laptop (45 more with the
  cross-check); OCR throughput sets capacity ([DEPLOYMENT](docs/DEPLOYMENT.md)).
* **Determinism**: the offline agents always agree with themselves; the response cache pins
  model answers. Review thresholds (`pipeline.review_confidence_threshold`,
  `vlm.escalate_below`) are a policy choice between model cost and risk.

## Architecture

Agents never call each other. Each reads and writes a shared blackboard (`DocumentState`) and
leaves a message for the agent that acts next; the orchestrator (`ExtractionPipeline`) runs
them in the order its `plan` gives. The messages are the run report's agent trace and the
live diagram in the web app.

```mermaid
flowchart LR
    PDF([PDF]) --> OCR[OCR agent] --> Layout[Layout agent]
    Layout --> Rules[Rules extractor]
    Layout -. vlm .-> VX[VLM extractor<br/>one request per section]
    Rules --> Norm[Normalizer]
    VX -.-> Norm
    Norm --> Rec[Reconciler] --> Val[Validator] --> Syn[Synthesizer] --> JSON([JSON + report])
    Rec -. cross-check .-> XC[Cross-check agent<br/>second OCR read] -.-> Val
    Val -. hybrid: flagged fields only .-> Rev[VLM reviewer] -.-> Norm
    Rev -. cascade: unsure answers only .-> Esc[Escalation agent<br/>stronger model] -.-> Norm
```

What each agent does and how, why only two call a language model, and how the review loop
settles a field are in [docs/DESIGN.md](docs/DESIGN.md#agents-and-the-blackboard).

## Evaluation

The golden dataset ([`evals/golden/`](evals/golden/)) has 66 hand-labelled fields across two
cases, with written evidence for non-obvious labels. Each field is scored by its kind
(canonical NINO, postcode and sort code, dates, countries, case-insensitive text), and every
case also reports latency, cost, the share of fields needing no person and **silent errors**.
The method, the experiment log and the full model results are in
[docs/EVALUATION.md](docs/EVALUATION.md).

**About the VLM paths.** The Anthropic, LiteLLM and BAML providers, and the `vlm` and `hybrid`
strategies, are implemented and covered by tests against fake clients that check the exact
request shape and response handling. They have **not** been run against a live model in this
environment because no API key was available, so there are no live VLM scores here.
`.github/workflows/llm-eval.yml` runs them on demand once an `ANTHROPIC_API_KEY` secret is set.
The hand-off results above come from Claude Code subagents answering the recorded requests
([how](docs/EVALUATION.md#model-results-with-hand-off-answers)).

## Development

```sh
make install     # uv sync --all-extras && npm ci
make check       # lint, format checks, mypy, tsc, pytest + Vitest, the gated evals
make check-py    # the Python half only (no Node needed)
make test-all    # including the 8-page OCR end-to-end test
make baml        # regenerate the BAML client after editing baml_src/
cd web && npm run dev     # the web app with hot reload on :5173, proxying /api to agx serve
cd web && npm run e2e     # browser smoke test with axe, against a running agx serve
```

Tests are in `tests/unit` (one file per module or agent) and `tests/integration` (both PDFs,
the CLI, the API and its contract with the web app: `AGX_UPDATE_CONTRACT=1` re-records it).
CI, CD and the live LLM eval are in [`.github/workflows/`](.github/workflows/); the code is
walked through in [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## What I would do next

1. **Run the hybrid strategy live** and gate it in CI, recording the responses for replay.
2. **Grow the golden set** with more varied scans; Playground cases start a labelling loop.
3. **Ensemble OCR**: per-field voting across engines, the validator as tie-breaker.
4. **Calibrate confidence** on the golden set, so the review threshold is measured.
