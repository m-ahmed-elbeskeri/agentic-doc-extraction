# Agentic Document Extraction

A team of agents that turns a scanned, handwritten **AJ Bell bare-trust application form**
(`data/DataExtraction.pdf`) into JSON that fits the supplied schema. Every value comes with
its page, its box and its history. An eval suite scores it; a web app runs both.

It runs **offline** by default (OCR, layout rules, pixel checks). It can also call a
**vision-language model**, to read every section or only to check the fields in doubt.
Offline it gets 40 of the scan's 47 fields exactly right and flags every one it gets wrong
(with the cross-check). With models checking only the doubtful fields, the best setup got
every field right in each of ten live runs against the Anthropic API, at about 5.6 cents a
form. [Results](#results) has the numbers, what they can and cannot tell you, and
[screenshots of the evaluation tool](#see-the-results-in-the-app);
[How it was built](#how-it-was-built-one-measured-step-at-a-time) tells how we got there.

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
mkdir -p out && uv run agx extract data/DataExtraction.pdf -o out/scan.json -r out/scan.report.json
uv run agx eval --strategy rules                              # scorecard + quality gates
uv sync --extra server && make web && uv run agx serve        # web app on http://127.0.0.1:8000
docker compose up --build                                     # or all of it in Docker, on :8000
```

Offline by default. A new scan takes about 90 s of OCR the first time and about a second
after (cached); the bundled scans take a few seconds, as their OCR results are kept in
`evals/ocr/`. Every run stays on the machine unless you choose a model: put
`ANTHROPIC_API_KEY=...` in `.env` (copy `.env.example`; git ignores it) or the environment,
and pick a model profile ([How to use it](#how-to-use-it)). `uv sync --all-extras` installs
every optional extra.

**Optional extras**, none needed for the core path (extract, eval, the Claude providers):

* `server`: the web app and REST API (`agx serve`).
* `litellm`, `baml` (experimental): other model providers (OpenAI, Gemini, Ollama, ...),
  tested against fake clients only.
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
| JSON output from the live API (`hybrid-cascade-opus.yaml`, Haiku then Opus, run 1 of 10 on 2026-11-23; recorded, not produced again) and its run report | [`output/DataExtraction.live.json`](output/DataExtraction.live.json), [`output/DataExtraction.live.report.json`](output/DataExtraction.live.report.json) |
| The live API comparison (8 setups, 10 runs each) and the offline and held-out runs | [`evals/reports/`](evals/reports/) |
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
uv run agx extract scan.pdf -c configs/hybrid-cascade-opus.yaml -o scan.json  # best accuracy, needs a key
uv run agx extract scan.pdf --set ocr.cross_check=true                   # one setting, any profile
```

`-o` is the JSON, valid against the schema and the form's typed model (`agx validate`).
`-r` is the run report: each field's value, confidence, box and history, the issues and the
agent trace. What a person should check is the report's `issues`.
A field is flagged by any warning or error on it (`Issue.needs_person`, as the eval counts it).
The document needs a person (`needs_human_review`) while a blocking issue is left; advisory
ones, such as names that look swapped as written, are only noted.
Exit codes: 0 done, 2 a usage or settings mistake (a file that is not a PDF too), 3 when the
pages do not look like the form (`TEMPLATE_MISMATCH`), or with `--fail-on-error` when an error
remains. `agx validate file.json` checks a JSON file against the schema and the form's typed
model; `agx config` prints the effective settings, and names the profile when `AGX_CONFIG`
chose it.

### 2. Choose a pipeline

Profiles in [`configs/`](configs/) are complete pipelines; `--set key=value` overrides any
setting ([CONFIGURATION](docs/CONFIGURATION.md)).

| If you need | Use | Measured on the scan |
|---|---|---|
| No API key, nothing leaves the machine | `offline.yaml` | F1 0.879, 1 silent error, $0 |
| No API key, and every misread answer flagged | `offline-crosscheck.yaml` | F1 0.879, all 7 mistakes flagged, $0 |
| Every critical field right without a person | `hybrid-cascade-opus.yaml` (Haiku then Opus) | F1 1.000 and no silent errors in 10 of 10 live runs, $56 per 1,000 forms |
| Cheaper, when a person checks flagged fields anyway | `hybrid-cascade.yaml` (Haiku then Sonnet) | F1 0.998 on average, no silent errors in 10 live runs, $24 per 1,000 forms |
| One model checking the flagged fields | `hybrid-claude.yaml` (Opus) | F1 1.000 in 10 of 10 live runs, $80 per 1,000 forms |
| A model reads every page | `vlm-claude.yaml` (Opus; `--set vlm.model=...` for others) | F1 0.983 (Haiku, $7) to 1.000 (Sonnet $123, Opus $249) per 1,000 forms |
| Another provider or a local model | `litellm-*.yaml`, `baml-*.yaml`, `*-ollama.yaml` | not run live (fake clients only) |
| To try a pipeline's model steps without an API key | `handoff-*.yaml` (see 4.) | accuracy only, no real cost or time |

### 3. Run the eval suite

```sh
uv run agx eval                                         # default dataset, profile's strategy
uv run agx eval -c configs/offline-crosscheck.yaml      # score any profile against its gate
uv run agx eval --suite evals/heldout.yaml              # the held-out re-fills
uv run agx eval --case full-scanned-form --show-correct # one case, every field
uv run agx eval --baseline evals/baselines/rules.json   # fail on any field that regressed
uv run agx eval -c configs/hybrid-cascade.yaml --repeat 3  # each case 3 times: mean, min, max
```

It prints a scorecard (F1, precision, recall, critical-field accuracy, time, cost, fields not
flagged, errors flagged, silent errors) and every wrong field, writes `eval_results.json` and
`eval_report.md` to `--out-dir` (default `evals/reports/latest`), and exits 1 when a gate
fails. Read silent errors first: a flagged wrong value costs a glance, an unflagged one ships.
With `--repeat N` (1 to 20; `repeats` in `POST /api/eval`) each case runs N times, each a
fresh model call (the response cache is off), and every repeat is held to the gate: the
scorecard adds each case's mean (min-max) and how many repeats got every critical field right,
and says when all repeats were identical (offline runs and hand-off replays always are).

Gates are set per case in the suite file (`thresholds`): minimum F1 and critical-field
accuracy, schema validity, the most silent errors allowed (and in critical fields, none for
the offline gate) and the least share of fields not flagged, per strategy or per profile
(`profile.gate`). A case without the gate a run asks for is NOT GATED, and that fails too.
The critical fields are the form's (`FormContract.critical_fields`); a suite's
`critical_fields:` overrides them. To add a
golden case, put the PDF in `data/`, its golden JSON in `evals/golden/` and an entry in a
suite file, or save a Playground result as a case (into the dataset you pick, else
`evals/app-cases.yaml`, made on the first save and not gated); it has no gates until
someone checks the label and sets them. [EVALUATION](docs/EVALUATION.md) has the scoring rules.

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
case and by field, any two compared), **Datasets** (cases and their hand-made labels: a
label can be corrected in the app, checked against the form's schema before it is saved;
gates, descriptions and tags are edited in the dataset's YAML file) and
**Settings** (keys, folders, profiles; editable only from the server's machine, and under
`docker compose up` from the host, which sets `AGX_ENV_EDIT=1` because requests reach the
container through Docker's bridge). Screenshots of the Runs page are in
[See the results in the app](#see-the-results-in-the-app).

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
* **What the numbers can tell you**: see [How far to trust these figures](#how-far-to-trust-these-figures).
  They show the pipelines work and how the trade-offs fall, not production accuracy.
* **Identity data is never rewritten silently.** A repaired name, email, address, NI
  number, sort code, account number, postcode or date, or any repaired critical field, loses
  confidence and is flagged for a person (`VALUE_REPAIRED`). Only misreads that cannot be
  what was written are repaired: a well-formed email domain or a real street word is left as
  written, a postcode only when one or two look-alike characters are swapped, and a value
  from a PDF's text layer is never repaired.
* **Speed**: about 90 s of OCR per cold scan on an 8-core laptop (45 more with the
  cross-check); OCR throughput sets capacity ([DEPLOYMENT](docs/DEPLOYMENT.md)).
* **Tuned on the test form.** The test form's own email domain, `example.com`, is not a
  default: only the hand-off profiles add it (`normalization.extra_email_domains`), because
  their kept answers' questions show the scan's misread `examle.(om` repaired to it. Offline,
  that address is now invalid, so it is left out of the output and kept in the report. The fixed confidences
  (`core/confidence.py`) and thresholds were picked on this one scan.
* **Determinism**: the offline agents always agree with themselves; the response cache pins
  model answers. Review thresholds (`pipeline.review_confidence_threshold`,
  `vlm.escalate_below`) are a policy choice between model cost and risk.

## Results

All figures are measured on the scanned form (`data/DataExtraction.pdf`), whose 47 fields were
labelled by hand. A small digital form, also labelled by hand, scores 1.000 on every pipeline.

What the columns mean:

* **F1** is one score from 0 to 1 for how many fields came out right (it balances fields that
  were wrong or missing against fields that were made up). 1.000 means every field matched.
* **Critical fields** is the share right among the fields that matter most on a KYC form
  (see below).
* **Silent errors** are wrong values the system did not flag, so nobody would check them. For
  a form like this they are the worst kind of mistake, so this is the number to keep at zero.
* **Fields not flagged** is the share of fields the system was confident enough about to leave
  unmarked. The higher it is, the less a person has to check by hand. It is a share of fields,
  not of forms: every bundled form still needs a person (an unsigned signature block, NI
  numbers HMRC never issued, a low-confidence reading), so no route yet sends a whole form
  through untouched, and that "straight-through" rate is not shown.
* **Cost** is what the model calls cost, from the token counts the API reported, at list
  prices. The offline pipelines make no model calls.

**Critical fields must be 100% right.** We decided at the start that some fields matter far
more than the rest: the names, dates of birth and NI numbers of the donor, the beneficiary and
each trustee; the trust's HMRC reference; every field of the nominated bank account; and the
consent answers. A wrong value in one of these can open an account for the wrong person, send
money to the wrong account or record a consent that was never given. So a pipeline is only
good enough if it gets every critical field right, or at least flags it for a person; a high
F1 does not make up for one wrong critical field. The form declares this list once
(`FormContract.critical_fields`), the eval scores it separately, and the
[model comparison](#models-and-routes-compared) has a column for whether every critical field
came out right.


### Models and routes compared

Every route below was run **ten times, live, against the Anthropic API** (2026-11-23), as one
combined run per route (`agx eval --repeat 10`), on the same code, with each model at its own
default effort and adaptive thinking. Rows are sorted by average F1, then by cost. Where the
ten runs differ, the lowest and highest are in brackets.

| Route | Models | F1 | Critical fields correct | Every critical field right | Silent errors (runs with one) | Fields not flagged | Cost per 1,000 forms | Seconds per form | Passed its gate |
|---|---|---|---|---|---|---|---|---|---|
| Cross-check, then a **cascade**: Haiku checks the flagged fields, its unsure answers go to Opus (`hybrid-cascade-opus.yaml`) | Haiku 5.5 → Opus 5.5 | **1.000** | **100%** | **10 of 10 runs** | **0 (0 of 10)** | 81% | **$56** ($40-71) | 39 | 10 of 10 |
| Cross-check, then one model checks the flagged fields (`hybrid-claude.yaml`) | Opus 5.5 | **1.000** | **100%** | **10 of 10 runs** | **0 (0 of 10)** | 82% | $80 | 21 | 10 of 10 |
| A model reads every page (`vlm-claude.yaml`) | Sonnet 5.5 | **1.000** | **100%** | **10 of 10 runs** | **0 (0 of 10)** | 63% (47-92%) | $123 | 20 | 10 of 10 |
| A model reads every page | Opus 5.5 | **1.000** | **100%** | **10 of 10 runs** | **0 (0 of 10)** | 41% (6-55%) | $249 | 19 | 10 of 10 |
| Cross-check, then a cascade (`hybrid-cascade.yaml`) | Haiku 5.5 → Sonnet 5.5 | 0.998 (0.979-1.000) | 99.4% | 9 of 10 runs | 0 (0 of 10) | 82% | $24 ($19-32) | 32 | 9 of 10 |
| Cross-check, then one model checks the flagged fields | Sonnet 5.5 | 0.993 (0.989-1.000) | 100% | 10 of 10 runs | 0.7 (7 of 10) | 81% | $38 | 15 | 10 of 10 |
| A model reads every page | Haiku 5.5 | 0.983 (0.957-1.000) | 98.9% | 8 of 10 runs | 1.2 (8 of 10) | 10% | $7 | 21 | 6 of 10 |
| Cross-check, then one model checks the flagged fields | Haiku 5.5 | 0.972 (0.957-1.000) | 92.8% | 3 of 10 runs | 0 (0 of 10) | 57% | $3 | 27 | 3 of 10 |
| Cross-check only (`offline-crosscheck.yaml`) | none | 0.879 | 88.9% | 0 of 10 runs | 0 (0 of 10) | 33% | $0 | 1 (135 on a new scan) | 10 of 10 |
| Offline (`offline.yaml`) | none | 0.879 | 88.9% | 0 of 10 runs | 1 (10 of 10) | 44% | $0 | 1 (90 on a new scan) | 10 of 10 |

How to read the new columns:

* **Critical fields correct** is the average share of the critical fields that came out right
  over the ten runs.
* **Every critical field right** counts the runs in which *all* of them were right. This is
  the number the 100% rule is judged on: a setup that is right on average but wrong in one run
  out of ten would still get a critical value wrong on about one form in ten.
* **Silent errors** is the average over the ten runs, with the number of runs that had any.
* **Passed its gate** counts the runs that met the quality bar set for that route in the
  dataset file (minimum F1 and critical-field accuracy, most silent errors allowed, least share
  of fields not flagged). Each route has its own bar, so compare this column within a route,
  not across routes. The page-reading route is held to F1, critical fields and silent errors
  only, not to a share of fields left unflagged: there the model reports its own confidence
  for each section, and that is not calibrated (the same model left 6% to 55% unflagged on the
  same form). Haiku reading every page missed its gate in four runs of ten, on silent errors.

Seconds are per scanned form. The bundled scans' OCR is read from `evals/ocr/`, so for the
model routes the time is almost all model calls; a new scan adds about 90 seconds of OCR
(about 135 with the cross-check) on an 8-core laptop. Cost is from the API's own token counts
at list prices. The 80 live runs cost $6.60 in all. Each route is one run on the web app's
**Runs** page (`evals/reports/live-<route>-<model>`), where every one of its ten repeats can be
opened on its own.

What the comparison shows:

* **Four setups got every field and every critical field right in all ten runs, with no
  silent error.** The cheapest is the cascade from Haiku to Opus, at about 5.6 cents a form.
  Opus alone checking the flagged fields costs about 8 cents and is the fastest of the four;
  a model reading every page costs 12 cents (Sonnet) or 25 cents (Opus).
* **The cheaper cascade, Haiku to Sonnet** (`hybrid-cascade.yaml`, about 2.4 cents a form),
  never let a mistake through unflagged in ten runs, but in one run got a critical field wrong
  (flagged for a person). It suits a team that checks flagged fields anyway; where critical
  fields must be right without a person, use the Haiku to Opus cascade.
* **Sonnet alone checking the flagged fields** got every critical field right every time, but
  in seven of ten runs let one non-critical mistake through unflagged.
* **Haiku on its own is not enough.** Reading every page, it got a critical field wrong in two
  runs of ten and let mistakes through unflagged in eight; checking the flagged fields, it got
  a critical field wrong in seven runs of ten (though always flagged).
* **A model's own confidence is a weak signal.** When a model reads whole pages it now says
  how sure it is of each section. The same model on the same form left anywhere from 6% to 55%
  of fields unflagged (Opus) across ten runs, so its own confidence swings a lot. The second,
  independent OCR read used by the cross-check routes is far steadier (79-85%).
* **The same setup does not give the same answer every time**, and that includes cost: the
  Haiku to Opus cascade cost between 4 and 7 cents a form depending on how many answers Haiku
  passed on. That is why every route was run ten times (see below).

### See the results in the app

Every run above can be opened in the web app (`make web && uv run agx serve`, then **Runs**).
The Runs page puts them side by side, one row per route with its ten-run figures, and any
two can be ticked and compared field by field:

![The Runs page: every route's ten live runs side by side, with F1, critical fields, silent errors, time, cost and whether it passed its gate](docs/images/runs-page.png)

The app's **Per 1,000 docs** column averages over both labelled documents, the scan and the
small digital form. The digital form needs no model calls, so that column shows about half
the per-scan cost in the table above.

Opening a run and a document shows every value it read, boxed on the page: green where it
matches the hand-made label, red where it does not. Beside the page
is each mistake, what was expected, and whether the system flagged it for a person. Below is
the offline cross-check run on page 5 of the scan: three mistakes, all three flagged, so none
would slip through unseen.

![A case in the Runs page: the scanned page with each read value boxed in green (right) or red (wrong), and the mistakes listed beside it with the expected value and the flag](docs/images/case-on-the-page.png)

### Why each document is run ten times

There are only a handful of labelled forms, so each one counts for a lot, and a single run
cannot tell a setup that is reliable from one that was lucky that time: language models do not
always answer the same way twice, even with the same prompt and the same page. Running each
document several times (`agx eval --repeat N`, or "Runs per document" on the Evaluate page)
shows the average, the lowest and highest result, and how often every critical field came out
right. Every repeat makes fresh model calls (the response cache is off), and each one is held
to the gate on its own, so a document passes only if every run passes. The offline routes read
the same way every time, so their ten runs are identical, and the report says so.

Ten runs are enough to see which setups slip and roughly how often, not to measure a rare
failure: a setup that is wrong on one form in a hundred will usually look perfect over ten
runs of one form. More forms, and more runs of each, are the first item under
[What I would do next](#what-i-would-do-next). More runs cost proportionally more: ten runs of
every route here cost $6.60.

On three **held-out** forms (the scan's answers re-written with new names, dates and addresses
in a handwriting font, `evals/heldout.yaml`, never used to tune anything), the offline pipeline
scores F1 0.901, 0.979 and 0.901 with 2, 0 and 2 silent errors (none in a critical field), and
with the cross-check 0, 0 and 1.

### How far to trust these figures

* **One real scan.** Every figure comes from one hand-labelled form, and the review settings
  (which fields count as doubtful, when to ask the stronger model) were chosen on that same
  form. It shows the approach works and how the trade-offs fall, not how it does across many
  forms.
* **Ten live runs per route, on one form.** Enough to see which setups vary and roughly how
  often, not to measure rare failures.
* **The held-out forms are synthetic.** They test new values on the same layout, typed in a
  handwriting font, not new handwriting.

## How it was built: one measured step at a time

The rule from the start was: **don't build something because it sounds like it should help;
prove it with numbers first.** So the first thing built was the scoring, not the extractor:
hand-labelled answers for the forms, and an eval (`agx eval`) that scores every run against
them. After that, every idea was treated as an experiment:

1. **Hypothesis**: what we expect a change to do, for example "a second OCR read will catch
   misread handwriting".
2. **Measure, decided in advance**: silent errors first, then F1 and the critical fields, then
   how many fields are left for a person, then cost and time.
3. **Control**: the current pipeline, on the same labelled forms, with a per-field baseline,
   so a change cannot fix one field and quietly break another.
4. **Decide by the result**: keep it, remove it, or keep it switched off. Every result,
   including the failures, is written down in the
   [experiment log](docs/EVALUATION.md#experiment-log) (29 entries).

What follows is that log as a story, in the order it happened. The figures in each step are
the ones measured at that step; later changes (such as the stricter review threshold) moved
some of them, and the current ones are in the [Results](#results) tables.

**Step 1: get a working offline baseline.** The first version read each page with OCR and
picked answers out of the boxes the form's template describes. Looking at its output showed
printed instructions leaking into answers (a postcode made of help text, a second trustee
who did not exist). Requiring an answer to sit inside its column and stay short fixed that,
and the scan scored F1 0.860. Values that still broke the schema (an impossible date, for
example) were then held back from the output rather than emitted wrong, which lifted F1 to
**0.870** and made every output valid against the schema.

**Step 2: ideas that sounded right and failed.** Several "obvious" improvements to the OCR made
things worse once measured:

* Re-reading each answer box at a higher resolution dropped F1 to 0.672: the sharper crops
  picked up bits of the printed labels around the box. Only re-reading boxes with pen ink in
  them (0.800), or only the pen strokes (0.716), did not save it.
* Reading the whole page at a higher resolution (300 dpi instead of 200) scored 0.860, took
  almost three times as long, and added a silent error.
* Choosing, per field, between two readings by which one looked more valid fixed nothing and
  scrambled an address.

All of these were removed. The lesson: the remaining mistakes were not something more OCR
could fix by itself.

**Step 3: if we can't fix the mistakes, make them visible.** The same second OCR read that
failed as a way to *pick* values turned out to be very good at *doubting* them. The
cross-check reads each handwritten answer again, separately, and flags the field when the two
readings disagree. It disagreed on all 7 wrong fields, including three the first read was 88
to 96% confident about. Silent errors went from **3 to 0**. The cost: the second read also
disagrees on some right answers, so more fields are left for a person (48% unflagged instead
of 67%), and OCR takes about 45 seconds longer.

**Step 4: let a model look, but only at the doubtful fields.** Sending whole pages to a strong
model also gets every field right, but it pays for every page of every form. Instead, the
pipeline sends a vision model only small image crops of the flagged fields. Before spending on
the API, the model steps were tried with a free stand-in: the pipeline writes each question
(the prompt and the crops) to a folder, a Claude Code subagent running the named model answers
it, and the answer is kept in `evals/handoff/` so the run can be repeated exactly. These
stand-in runs were used to compare designs; the figures in the table above are from the API.
What they showed:

* Which fields count as doubtful mattered most. With "below 75% confidence" two misreads the
  OCR was 87 to 89% sure of were never shown to the model; raising the line to 90% fixed them
  (F1 0.936 to 0.979).
* A cheap model alone (Haiku) got some dates of birth wrong, and every one of those answers was
  one it was itself unsure of (85% or less). So the **cascade**: Haiku answers first, and only
  the answers it is unsure of go to a stronger model (Sonnet). That fixed the dates for a
  fraction of what sending everything to the stronger model costs.
* Cascade plus cross-check got all 47 fields right with no silent errors.

**Step 5: don't lead the model.** One version added a note to a doubtful date saying which
other date it could be. Haiku then answered with exactly that other date, which was wrong, and
was confident enough that it was not passed on: the score dropped and the gate failed. Since
then a flag never suggests a value: the model is told what kind of doubt there is ("the two
OCR readings disagree"), never what the other reading was, and a field whose only doubt is the
second read is shown with no reading at all. The answers given to the leading questions were
thrown away and asked again.

**Step 6: never rewrite identity data silently.** The clean-up step fixes obvious OCR slips (a
`0` in a name, a look-alike letter in an email domain). Code reviews of the project found
cases where such a "fix" could change a correct value (a real email domain swapped for a
better-known one, a real street name for a similar one) without anyone being told. Now only
values that cannot be what was written are repaired, and every repair to a name, email,
address, NI number, sort code, account number, postcode or date is flagged for a person.

**Step 7: check it for real.** The cascade with the cross-check was first run once against
the Anthropic API. It got the same answers as the stand-in runs, and showed what the stand-ins
could not: the real cost, about three times what their token counts suggested, because live
models also spend tokens thinking before they answer. Three held-out forms with new values
then checked that the offline steps carry over to answers they were never tuned on.

**Step 8: compare every route and model, live, ten times each.** Eight setups (three
routes, three models) were first run three times each through the API, then ten times each
as one combined run per setup, once the eval could repeat a run and average it: the
[table above](#models-and-routes-compared). The first attempt found a bug no test had: when a
model reads whole pages, the API refused three of the four section requests, because the
schema we send it broke two of its rules (a "pick one of these titles, or nothing" field
written in a form it does not accept, and more "may be empty" fields than it allows in one
request). Every earlier test had used fake clients, which accept anything. The schema now
writes a blank as an empty string, a test checks every section against both rules, and the
page-reading runs were done again. The repeats also showed that the same setup can give a
different answer on a different run, which one run could never have shown; that is why the
eval can now repeat each document (`--repeat`) and the final comparison uses ten runs each.

### Run your own experiment

```sh
uv run agx eval -c configs/offline-crosscheck.yaml --out-dir evals/reports/before   # the control
uv run agx eval -c configs/offline-crosscheck.yaml --set ocr.dpi=240 \
    --baseline evals/reports/before/eval_results.json                               # the change
```

1. Run the pipeline you have now to get the control.
2. Make one change: a profile in `configs/`, or a single setting with `--set`.
3. Run it again with `--baseline` pointing at the control: the run fails if any field that was
   right is now wrong, even if the overall score went up.
4. Compare the two runs side by side on the web app's **Runs** page.
5. Write the result in the [experiment log](docs/EVALUATION.md#experiment-log), whether it
   helped or not.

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
    VX -.-> VNorm[Normalizer] -.-> Val
    Norm --> Rec[Reconciler] --> Val[Validator] --> Syn[Synthesizer] --> JSON([JSON + report])
    Rec -. cross-check .-> XC[Cross-check agent<br/>second OCR read] -.-> Val
    Val -. hybrid: flagged fields only .-> Rev[VLM reviewer] -.-> Norm
    Rev -. cascade: unsure answers only .-> Esc[Escalation agent<br/>stronger model] -.-> Norm
```

What each agent does and how, why only two call a language model, and how the review loop
settles a field are in [docs/DESIGN.md](docs/DESIGN.md#agents-and-the-blackboard).

## Evaluation

The golden dataset ([`evals/golden/`](evals/golden/)) has 66 fields across two forms,
labelled by hand, with written evidence for the ones a labeller could read either way. The
three held-out re-fills of the scan have golden files that are exact by construction
(`scripts/make_heldout.py`). Each field is compared in the way its kind needs (NI numbers,
postcodes and sort codes in a standard form, dates as dates, countries by name, text ignoring
case), and every run also reports time, cost, the share of fields left for a person and
**silent errors**.
The method, the experiment log and the full model results are in
[docs/EVALUATION.md](docs/EVALUATION.md).

**About the VLM paths.** The Anthropic, LiteLLM and BAML providers, and the `vlm` and `hybrid`
strategies, are implemented and covered by tests against fake clients that check the exact
request shape and response handling. The Claude (Anthropic) path has been run live: once on
2026-11-21 for the `hybrid-cascade` profile, three times per setup on 2026-11-22, then ten
times per setup on 2026-11-23 (three routes, three models; [the
comparison](#models-and-routes-compared), every run kept in [`evals/reports/`](evals/reports/)). The LiteLLM and BAML paths were only tested against fake
clients here. `.github/workflows/llm-eval.yml` runs the live
eval on demand once an `ANTHROPIC_API_KEY` secret is set. The stand-in runs used to compare
designs (step 4 of [How it was built](#how-it-was-built-one-measured-step-at-a-time)) are
described, with their limits, in
[docs/EVALUATION.md](docs/EVALUATION.md#model-results-with-hand-off-answers).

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

The biggest gap is evidence: one real form is enough to show the approach works, not to
trust it in production. So the first steps are about data and about how it would be used,
before more engineering.

1. **Evaluate on a much larger set of real forms.** Collect a few hundred real, anonymised
   scans with different handwriting, pens and scan quality, and label them. Choose the
   settings (which fields count as doubtful, when to ask the stronger model) on one part of
   the set and report the results on another part that was never used for tuning, so the
   figures say how the system does on forms it has not seen.
2. **Label properly, and affordably.** Labels made or checked by hand are the standard to aim
   for. At a larger scale, a strong frontier model can make first-pass labels to save time, but
   a person should check them: a model's labels can share a model's mistakes, and an eval
   scored against them would not notice.
3. **Test models properly for accuracy, speed and cost.** Run Haiku, Sonnet and Opus, other
   providers through LiteLLM (only tested against fake clients so far), and different
   thinking and effort settings, live through the API, many times over the larger set. Record
   for each: F1, silent errors, seconds per form and real cost per 1,000 forms, and pick the
   cheapest, fastest setup that keeps silent errors at zero. Today each setup has ten live
   runs on one form: enough to see which setups slip, not to measure rare failures.
4. **Find out how it fits the current workflow.** Where do these forms arrive today (post,
   email, an upload portal), who checks them, and what system do the results go into? Decide
   how the JSON and the list of fields a person must check reach that team, for example as a
   review queue or in the case system they already use, and what "done" means for one form.
5. **Decide where it runs and what it needs.** Forms hold personal and financial data, so
   decide whether it runs on the firm's own machines or in a cloud account, and whether
   sending crops to a model provider is allowed (the offline pipeline sends nothing). Size the
   machines: OCR is the heavy part, about 90 seconds of CPU per new 8-page scan on an 8-core
   laptop.
6. **Plan for the volume.** Find out how many forms arrive and when (a steady trickle or
   month-end batches) and how fast results are needed. That decides how many OCR workers and
   machines to run, how the job queue is sized and what the model bill comes to each month.
   One laptop handles about 0.7 new scans a minute today ([DEPLOYMENT](docs/DEPLOYMENT.md)).
7. **Then improve the reading itself:** combine several OCR engines and let them vote per
   field, and calibrate the confidence scores on the larger set so the "doubtful" line is
   measured rather than chosen.
