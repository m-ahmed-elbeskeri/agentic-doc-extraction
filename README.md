# Agentic Document Extraction

A team of agents that turns a scanned, handwritten **AJ Bell bare-trust application form**
(`data/DataExtraction.pdf`) into JSON that fits the supplied schema. Every value comes with
its page, its box and its history. An eval suite scores it; a web app runs both.

It runs **offline** by default (OCR, layout rules, pixel checks). It can also call a
**vision-language model**, to read every section or only to check the fields in doubt.
Offline, the scan scores F1 0.870 and three held-out re-fills 0.891-0.979. With the full
agent team the scan scores 1.000 with no silent errors, in one live run and with recorded
stand-in answers. That is one scan, with thresholds picked on it: [Results](#results) says
what that can and cannot tell you.

## How a run works

1. **Read the pages.** A digital page gives its text layer; a scanned one is rendered and read
   by OCR (RapidOCR, cached by file, page and engine).
2. **Find the sections.** The form's template names each section's printed heading; the layout
   agent finds them, page by page.
3. **Read each answer.** For every field the template says where its answer sits relative to a
   printed label (below it, beside it, in tick boxes); the rules extractor reads it from there.
4. **Clean and check.** The normaliser puts each value in its format (dates, NI numbers,
   postcodes), logging every repair; the reconciler mends a name one misread letter from
   agreeing fields; the validator checks the schema and the form's own rules.
5. **Doubt out loud.** Every doubtful field gets an issue: low confidence, a repair, a failed
   check, or (with the cross-check) a second OCR read that disagrees.
6. **Optionally, ask a model.** In `hybrid`, only the flagged fields go to a vision model as
   image crops; its unsure answers can go to a stronger one.
7. **Write the output.** Schema-valid JSON, and a run report with each value's page, box,
   history and issues: what a person must check is listed there.

## Quick start

```sh
uv sync                                                       # Python 3.11-3.12, uv: the offline core
uv run agx extract data/DataExtraction.pdf -o out.json -r out.report.json
uv run agx eval --strategy rules                              # scorecard + quality gates
uv sync --extra server && make web && uv run agx serve        # web app on http://127.0.0.1:8000
docker compose up --build                                     # or all of it in Docker, on :8000
```

Offline by default. A new scan takes about 90 s of OCR the first time and about a second
after (cached); the bundled scans take a few seconds, as their OCR results are kept in
`evals/ocr/`. Every
run stays on the machine unless you choose a model: put `ANTHROPIC_API_KEY=...` in `.env`
(copy `.env.example`; git ignores it) or the environment, and pick a model profile
([How to use it](#how-to-use-it)). `uv sync --all-extras` installs every optional extra.

**Optional extras**, none needed for the core path (extract, eval, the Claude providers):

* `server`: the web app and REST API (`agx serve`).
* `litellm`, `baml`: other model providers (OpenAI, Gemini, Ollama, ...), tested against fake
  clients only.
* `tracing`: exporting traces to Phoenix, Langfuse or LangSmith.
* `tesseract`: a second OCR engine.
* The Settings page's `.env` editor and plug-ins from other packages (entry points) are
  optional features of the server and the registries.

| Deliverable | Where |
|---|---|
| JSON output for `DataExtraction.pdf`, offline (`rules`, the default) | [`output/DataExtraction.json`](output/DataExtraction.json) |
| Its run report: provenance per field, issues, agent trace | [`output/DataExtraction.report.json`](output/DataExtraction.report.json) |
| JSON output from the full agent team (`configs/handoff-cascade.yaml`, the kept stand-in answers) | [`output/DataExtraction.cascade.json`](output/DataExtraction.cascade.json) |
| Its run report | [`output/DataExtraction.cascade.report.json`](output/DataExtraction.cascade.report.json) |
| The live cascade run (one run, 2026-11-21) | [`evals/live/`](evals/live/) |
| Golden dataset, labelling evidence, held-out re-fills | [`evals/golden/`](evals/golden/), [`evals/heldout.yaml`](evals/heldout.yaml) |
| Design, agents and assumptions | [`docs/DESIGN.md`](docs/DESIGN.md) |
| Evaluation method, experiment log, model results | [`docs/EVALUATION.md`](docs/EVALUATION.md) |
| Settings, profiles, providers, tracing | [`docs/CONFIGURATION.md`](docs/CONFIGURATION.md) |
| Capacity, deployment and authentication | [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) |
| A tour of the code, and how to extend it | [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md) |


The offline output is the default deliverable: anyone can reproduce it with no key and nothing
leaving the machine, and it flags its doubts. The cascade output is the better answer, but its
model answers are the kept stand-in answers in `evals/handoff/`, so it is labelled as such.
`make eval-gates` checks that both files are what the code produces (`scripts/check_output.py`).
The bundled PDFs' OCR results are kept in `evals/ocr/` and read before OCR runs, so every
platform reads the same text from them, and the outputs, the gates and the hand-off answers'
replay keys do not depend on ONNX Runtime's floating point (`make keep-ocr` refreshes them).

## How to use it

A Claude profile without a key stops before it starts (exit 2); a LiteLLM or BAML profile is
checked by its first model request. `--strategy auto` uses a model only when a key is found.
Under Docker, `docker compose run --rm extract` and `docker compose run --rm eval` do the same.

### 1. Extract a document

```sh
uv run agx extract scan.pdf -o scan.json -r scan.report.json             # offline, free
uv run agx extract scan.pdf -c configs/hybrid-cascade.yaml -o scan.json  # best accuracy, needs a key
uv run agx extract scan.pdf --set ocr.cross_check=true                   # one setting, any profile
```

`-o` is the schema-valid JSON. `-r` is the run report: each field's value, confidence, box and
history, the issues and the agent trace. What a person should check is the report's `issues`.
A field is flagged by any warning or error on it (`Issue.needs_person`, as the eval counts it).
The document needs a person (`needs_human_review`) while a blocking issue is left; advisory
ones, such as names that look swapped as written, are only noted.
Exit codes: 0 done, 2 a usage or settings mistake, 3 with `--fail-on-error` when an error
remains. `agx validate file.json` checks a JSON file against the schema; `agx config`
prints the effective settings, and names the profile when `AGX_CONFIG` chose it.

### 2. Choose a pipeline

Profiles in [`configs/`](configs/) are complete pipelines; `--set key=value` overrides any
setting ([CONFIGURATION](docs/CONFIGURATION.md)).

| If you need | Use | Per 1,000 forms | Scanned-form result |
|---|---|---|---|
| No API key, nothing leaves the machine | `offline.yaml` | $0 | F1 0.870, 3 silent errors |
| No API key, and every misread answer flagged | `offline-crosscheck.yaml` | $0 | F1 0.870, all 7 mistakes flagged |
| The best accuracy for the money | `hybrid-cascade.yaml` (`ANTHROPIC_API_KEY`) | $26.50 in one live run | F1 1.000, no silent errors (one run, one scan) |
| One model, simpler to reason about | `hybrid-claude.yaml` | ≈ $17-37 est. | F1 0.979 (stand-ins) |
| A model reads every page | `vlm-claude.yaml` | ≈ $184 est. | F1 1.000 (Opus stand-in) |
| Another provider or a local model | `litellm-*.yaml`, `baml-*.yaml`, `*-ollama.yaml` | varies | not measured |
| To try a model without an API | `handoff-*.yaml` (see 4.) | estimated | as above |

### 3. Run the eval suite

```sh
uv run agx eval                                         # default dataset, profile's strategy
uv run agx eval -c configs/offline-crosscheck.yaml      # score any profile against its gate
uv run agx eval --suite evals/heldout.yaml              # the held-out re-fills
uv run agx eval --case full-scanned-form --show-correct # one case, every field
uv run agx eval --baseline evals/baselines/rules.json   # fail on any field that regressed
```

It prints a scorecard (F1, precision, recall, critical-field accuracy, time, cost, fields not
flagged, errors flagged, silent errors) and every wrong field, writes `eval_results.json` and
`eval_report.md` to `--out-dir` (default `evals/reports/latest`), and exits 1 when a gate
fails. Read silent errors first: a flagged wrong value costs a glance, an unflagged one ships.

Gates are set per case in the suite file (`thresholds`): minimum F1 and critical-field
accuracy, schema validity and the most silent errors allowed, per strategy or per profile
(`profile.gate`). A case without the gate a run asks for is NOT GATED, and that fails too.
To add a golden case, put the PDF in `data/`, its golden JSON in `evals/golden/` and an entry
in a suite file, or save a Playground result as a case; it has no gates until someone checks
the label and sets them. [EVALUATION](docs/EVALUATION.md) has the scoring rules.

### 4. Try a model without an API key (hand-off)

The `handoff` provider writes each model request (prompt, schema, image crops) to
`.agx_handoff/<id>/` and reads back an `answer.json` that a person or another agent writes.
The stand-in answers behind the published figures are kept in [`evals/handoff/`](evals/handoff/),
so every stand-in row reproduces on a fresh clone without a model.

```sh
uv run agx eval -c configs/handoff-cascade.yaml   # replays the kept answers (gate `cascade`)
uv run agx handoff -c configs/handoff-cascade.yaml --check   # exit 1 if a request is waiting
```

To ask something new, answer each request `agx handoff` lists, re-run until nothing waits,
then keep the answers with `agx handoff -c configs/handoff-cascade.yaml --keep`.

### 5. Web app and API

`make web && uv run agx serve` (or `docker compose up`) serves both on port 8000: a
**Playground** (one PDF through any profile, every value as a box on the page, save it as a
case), **Evaluate** (a profile over a dataset, as a cancellable job), **Runs** (every run, by
case and by field, any two compared), **Datasets** (cases, gates and labels, editable) and
**Settings** (keys, folders, profiles; editable only from the server's machine).

The API is documented at `/api/docs`. Slow work goes through a bounded job queue (`POST
/api/jobs`, `POST /api/eval`, then `GET /api/jobs/{id}`). With `AGX_API_TOKEN` set, every `/api`
route needs it except `/api/session` and `/api/health`
([DEPLOYMENT](docs/DEPLOYMENT.md#authentication)).

### 6. Change it

The recipes are in [DEVELOPMENT](docs/DEVELOPMENT.md#extending-the-python-package): **support
another form** (one package under `forms/`, registered with `register_form`; a test drives a
made-up form end to end), **add an agent** (`ExtractionPipeline.plan`), a **model provider**
(`register_provider`), an **OCR engine** (`ocr_engines.register`), a **plug-in** from another
package, an **issue code or business rule**, a **prompt**, or a page of the web app.

### Considerations

* **Personal data.** Offline profiles keep everything on the machine; model profiles send crops
  of the flagged fields (or whole pages, for `vlm`) to the provider. The caches and hand-off
  folders hold extracted text and crops: clear them to forget a document. Tracing exports
  prompts and answers only with `tracing.capture_content`. The API is open on this machine
  only unless `AGX_API_TOKEN` is set ([DEPLOYMENT](docs/DEPLOYMENT.md#authentication)): on a
  machine other people use, set it, since "this machine" means every user on it. The Settings
  page keeps the folders it sets inside the project unless the server starts with
  `AGX_ALLOW_EXTERNAL_PATHS=1`.
* **What the numbers can tell you**: see [How far to trust these figures](#results). They
  show the pipelines work and how the trade-offs fall, not production accuracy.
* **Identity data is never rewritten silently.** A repaired name, email or address loses
  confidence and is flagged for a person (`VALUE_REPAIRED`). Only misreads that cannot be
  what was written are repaired: a well-formed email domain or a real street word is left as
  written, and a value from a PDF's text layer is never repaired.
* **Speed**: about 90 s of OCR per cold scan on an 8-core laptop (45 more with the
  cross-check); OCR throughput sets capacity ([DEPLOYMENT](docs/DEPLOYMENT.md)).
* **Determinism**: the offline agents always agree with themselves; the response cache pins
  model answers. Review thresholds (`pipeline.review_confidence_threshold`,
  `vlm.escalate_below`) are a policy choice between model cost and risk.

## Results

Each step adds one agent or one model to the one before, measured on the scanned form (47
labelled fields; the digital form scores 1.000 at every step). The goal for a KYC form is **no
silent errors** (no wrong value that nobody is asked to check), then as few fields as possible
needing a person, then cost. "Stand-in" rows: the model's answers were written by a Claude Code
subagent running that model, through the `handoff` provider, not by the API.

| Step | Pipeline | F1 | Critical fields | Silent errors | Fields not flagged | Per 1,000 forms |
|---|---|---|---|---|---|---|
| 0 | Offline: OCR, layout, template rules, normaliser, reconciler, validator | 0.870 | 0.889 | 3 | 70% | $0 |
| 1 | + **cross-check agent**: a second, independent OCR read; disagreements are flagged | 0.870 | 0.889 | **0** | 48% | $0 |
| 2 | Step 0 + **reviewer** on the flagged crops (Haiku stand-in) | 0.936 | 0.889 | 1 | 68% | ≈ $1.00 est. |
| 3 | + **escalation agent** re-reads only the reviewer's unsure answers (Sonnet stand-in) | 0.979 | 1.000 | 1 | 87% | ≈ $9.90 est. |
| **4** | **Step 3 + cross-check** (Haiku and Sonnet stand-ins, `configs/handoff-cascade.yaml`) | **1.000** | **1.000** | **0** | 85% | **≈ $9.10 est.** |
| **live** | **Step 4 against the Anthropic API** (`configs/hybrid-cascade.yaml`): one run, one scan | **1.000** | **1.000** | **0** | 77% | **$26.50 measured** |
| ref | Every flagged crop reviewed by a Sonnet stand-in | 0.979 | 1.000 | 1 | 85% | ≈ $17.30 est. |
| ref | Every flagged crop reviewed by an Opus stand-in | 0.979 | 1.000 | 1 | 85% | ≈ $36.80 est. |
| ref | An Opus stand-in reads every page (`vlm` strategy) | 1.000 | 1.000 | 0 | 92%* | ≈ $184.20 est. |

\* Not measured: a value a model reads from whole pages is given a fixed confidence of 0.9
(`VLM_DEFAULT_CONFIDENCE`), so whether it is flagged depends on that constant, not the model.

How far to trust these figures:

* **One scan, labelled by Claude.** Every row is one form. Its golden labels were transcribed
  by Claude from the scan (with written evidence for the non-obvious ones), not by a person,
  so a model's agreement with them is partly Claude agreeing with itself. The review
  thresholds (review below 0.9, escalate below 0.9) were picked on it.
* **Stand-in rows are not model scores.** They show the pipeline turning answers into output.
  The `cascade` gate replays the kept stand-in answers: it is a regression snapshot (the same
  answers still give the same output), not an accuracy measurement.
* **The live row is one run.** It agrees with step 4 on accuracy (2 requests to Haiku, 1 to
  Sonnet, as in the stand-in run), but one run is not a distribution.
* **Estimated costs count no thinking tokens.** The live run cost 2.9 times step 4's
  estimate: its output tokens include the models' adaptive thinking. Read every "est." as a
  lower bound.

On the three held-out re-fills of the scan (`evals/heldout.yaml`, unseen values in a
handwriting font) the offline pipeline scores F1 0.891-0.979 with 1-3 silent errors, and 0-1
with the cross-check; what they test and where they fail is in
[docs/EVALUATION.md](docs/EVALUATION.md#golden-dataset).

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

The golden dataset ([`evals/golden/`](evals/golden/)) has 66 labelled fields across two
cases, transcribed by Claude with written evidence for the non-obvious ones, and three held-out re-fills of the scan
whose golden files are exact by construction (`scripts/make_heldout.py`). Each field is scored
by its kind
(canonical NINO, postcode and sort code, dates, countries, case-insensitive text), and every
case also reports latency, cost, the share of fields needing no person and **silent errors**.
The method, the experiment log and the full model results are in
[docs/EVALUATION.md](docs/EVALUATION.md).

**About the VLM paths.** The Anthropic, LiteLLM and BAML providers, and the `vlm` and `hybrid`
strategies, are implemented and covered by tests against fake clients that check the exact
request shape and response handling. The Claude (Anthropic) path was run live once, on
2026-11-21, for the `hybrid-cascade` profile: F1 1.000 on the scan with no silent errors,
$26.50 per 1,000 forms (record in [`evals/live/`](evals/live/)). The LiteLLM and BAML paths
were only tested against fake clients here. `.github/workflows/llm-eval.yml` runs the live
eval on demand once an `ANTHROPIC_API_KEY` secret is set. The stand-in results above come from
Claude Code subagents answering the recorded requests
([how](docs/EVALUATION.md#model-results-with-hand-off-answers)).

## Development

The Makefile needs a POSIX shell: on Windows run `make` from Git Bash (or WSL).

```sh
make install     # uv sync --all-extras && npm ci
make check       # lint, format checks, mypy, tsc, pytest + Vitest, the gated evals
make check-py    # the Python half only (no Node needed)
make test-all    # including the 8-page OCR end-to-end test
make baml        # regenerate the BAML client after editing baml_src/
cd web && npm run dev     # the web app with hot reload on :5173, proxying /api to agx serve
cd web && npm run dev:mock   # the web app on recorded API answers, no Python needed
cd web && npm run e2e     # browser smoke test with axe, against a running agx serve
```

Tests are in `tests/unit` (one file per module or agent) and `tests/integration` (both PDFs,
the CLI, the API and its contract with the web app: `AGX_UPDATE_CONTRACT=1` re-records it).
CI, CD and the live LLM eval are configured in [`.github/workflows/`](.github/workflows/)
(not yet run: this copy has no remote); the code is walked through in
[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## What I would do next

1. **Run the cascade live repeatedly**, on more forms, and gate it in CI, recording the
   responses for replay: one run is not a distribution.
2. **Grow the golden set** with more varied scans; Playground cases start a labelling loop.
3. **Ensemble OCR**: per-field voting across engines, the validator as tie-breaker.
4. **Calibrate confidence** on the golden set, so the review threshold is measured.
