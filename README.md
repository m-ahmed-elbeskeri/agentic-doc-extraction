# Agentic Document Extraction

A multi-agent system that reads a scanned, handwritten **AJ Bell bare-trust application form**
(`data/DataExtraction.pdf`) and produces JSON that conforms to the supplied schema, with every
value traceable to the pixels it came from.

It runs **fully offline** by default (OCR + layout rules + pixel analysis). It can also use a
**vision-language model**, either to read every section or only to re-check the fields the
validation agent flags. Quality is measured against a **hand-labelled golden dataset**, and CI
enforces it on every push.

| Case | Strategy | F1 | Precision | Recall | Critical fields | Correct |
|---|---|---|---|---|---|---|
| `DataExtraction.pdf` (8 pages, scanned, handwritten) | offline `rules` | **0.870** | 0.889 | 0.851 | 0.889 | 40 / 47 |
| `DataExtractionSmallForTest.pdf` (1 page, digital) | offline `rules` | **1.000** | 1.000 | 1.000 | 1.000 | 19 / 19 |

The output is schema-valid in both cases. The seven remaining misses on the scan are all
handwriting misreads; see [Evaluation](#evaluation). With the full agent team (a second OCR
reader, a Haiku reviewer and a Sonnet escalation agent) the scan scores **1.000 with no silent
errors**, at an estimated $14.50 per 1,000 forms: see
[Results: from free to 100%](#results-from-free-to-100).

**Deliverables**

| What | Where |
|---|---|
| JSON output for `DataExtraction.pdf` | [`output/DataExtraction.json`](output/DataExtraction.json) |
| Run report: provenance per field, issues, agent trace | [`output/DataExtraction.report.json`](output/DataExtraction.report.json) |
| Golden dataset and labelling evidence | [`evals/golden/`](evals/golden/) |
| Design notes and assumptions | [`docs/DESIGN.md`](docs/DESIGN.md) |
| Evaluation method and experiment log | [`docs/EVALUATION.md`](docs/EVALUATION.md) |

---

## Results: from free to 100%

Every step below adds one agent or one model to the one before, and every number is measured
by the eval on the scanned, handwritten form (47 labelled fields). The small digital form
scores 1.000 at every step. The goal for a KYC form is **no silent errors** (no wrong value
that nobody is asked to check), then as few fields as possible needing a person, then cost.

| Step | Pipeline | F1 | Critical fields | Silent errors | No human needed | Est. per 1,000 forms |
|---|---|---|---|---|---|---|
| 0 | Offline: OCR, layout, template rules, normaliser, reconciler, validator | 0.870 | 0.889 | 3 | 78% | $0 |
| 1 | + **cross-check agent**: a second, independent OCR read; disagreements are flagged | 0.870 | 0.889 | **0** | 50% | $0 |
| 2 | Step 0 + **Haiku reviewer** on the flagged crops | 0.936 | 0.889 | 1 | 70% | ≈ $1.00 |
| 3 | + **escalation agent**: Sonnet re-reads only Haiku's unsure answers | 0.979 | 1.000 | 1 | 85% | ≈ $9.20 |
| **4** | **Step 3 + cross-check** (`configs/hybrid-cascade.yaml`) | **1.000** | **1.000** | **0** | 81% | **≈ $14.50** |
| ref | Sonnet reviews every flagged crop | 0.979 | 1.000 | 1 | 83% | ≈ $16.10 |
| ref | Opus reviews every flagged crop | 0.979 | 1.000 | 1 | 85% | ≈ $35.00 |
| ref | Opus reads every page (`vlm` strategy) | 1.000 | 1.000 | 0 | 92% | ≈ $184.20 |

```mermaid
quadrantChart
    title Accuracy against cost on the scanned form
    x-axis Cheap --> Costly
    y-axis Less accurate --> More accurate
    quadrant-1 Accurate but costly
    quadrant-2 Accurate and cheap
    quadrant-3 Cheap but less accurate
    quadrant-4 Costly and less accurate
    Offline: [0.04, 0.13]
    Offline with cross-check: [0.06, 0.17]
    Haiku reviews: [0.10, 0.57]
    Cascade: [0.34, 0.86]
    Cascade with cross-check: [0.40, 0.97]
    Sonnet reviews: [0.42, 0.82]
    Opus reviews: [0.52, 0.86]
    Opus reads everything: [0.76, 0.97]
```

Cost runs on a log scale from $0 to about $200 per 1,000 forms; accuracy is F1 from 0.85 to 1.0.

What each step shows:

* **A second reader finds what confidence misses (step 1).** Three of the offline mistakes
  were read with confidence up to 0.96, so no threshold could catch them. Re-reading each
  handwritten answer from its own crop, at a different resolution, gives a reading that
  disagrees with the first on all 7 wrong fields, including `Janedoetrusfee`. It also
  disagrees on 13 of 28 right ones, so it is a reason to look again, never a replacement
  value. Offline and free, every mistake is now flagged for a person.
* **A cascade buys strong-model accuracy for a cheap model's price (step 3).** Haiku's review
  mistakes were all dates (a handwritten 1 read as 11), every one at confidence 0.85 or less.
  So Haiku reviews everything and the escalation agent sends only its answers below 0.9 to
  Sonnet: same accuracy as Sonnet reviewing alone, for less.
* **Together they reach 100% (step 4).** The cross-check sends the confidently misread fields
  to review, Haiku fixes them, and Sonnet settles Haiku's doubtful dates. Every field is right
  and 81% need no human, at about 13 times less than the only other 100% pipeline.
* **Time.** A cold run of the scan is OCR-bound: about 95s for the page OCR and 45s for the
  cross-check's re-reads on this 8-core laptop (cached runs take about a second). Model calls
  add their own latency, which the hand-off runs cannot measure.

How these were measured, and what not to read into them: the model answers come from Claude
Code subagents standing in for each model through the `handoff` provider, not from API calls;
costs are estimated from token counts at API prices; there are two cases and the golden labels
were transcribed by Claude; and the 0.9 thresholds were chosen on the same form. See
[The vision pipelines with stand-in models](#evaluation) and
[`docs/EVALUATION.md`](docs/EVALUATION.md) (experiments 10 to 14) for the details.

---

## Quick start

**Docker** (nothing else to install):

```sh
docker compose up --build                 # web app + API on http://localhost:8000
docker compose run --rm extract           # writes output/DataExtraction.json
docker compose run --rm eval              # offline golden-set eval
```

**Local** (Python 3.11-3.12, [uv](https://docs.astral.sh/uv/), Node 22 for the web app):

```sh
uv sync --all-extras
uv run agx extract data/DataExtraction.pdf -o output/DataExtraction.json -r output/DataExtraction.report.json
uv run agx eval --strategy rules          # scorecard + quality gates
make web && uv run agx serve              # web app on http://127.0.0.1:8000
```

The first run over the scanned PDF takes about 1-2 minutes on a laptop CPU because of OCR.
Results are cached, so later runs take about a second.

To use a VLM, set `ANTHROPIC_API_KEY` and add `--strategy hybrid` (or `vlm`). With
`--strategy auto` (the default), hybrid is chosen when credentials are found and the offline
strategy otherwise.

---

## Architecture

Agents never call each other directly. Each one reads and writes a shared blackboard
(`DocumentState`) and leaves a message for the next agent, so the whole hand-off sequence is
recorded in the run report and drawn live in the web app.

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

| Agent | Responsibility | How |
|---|---|---|
| **OCR** | Page images and positioned text | PDF text layer when present; otherwise RapidOCR (PP-OCRv4 on ONNX Runtime), pages in parallel, disk-cached |
| **Layout** | Route each page region to a form section | Printed section anchors matched in template order; sections carry across page breaks; detects attached non-form pages |
| **Rules extractor** | Read every field | Driven by the YAML form template: answer zones relative to printed labels, tick-box ink, strike-through analysis, signature ink, derived rules |
| **VLM extractor** | Alternative reader | One structured-output request per form section, fanned out in parallel, with page images plus OCR hints |
| **Normalizer** | Canonical formats + OCR repair | Positional repair (a NINO's digit slots turn `J` into `9`; `/` read as `1` in dates and sort codes), ISO dates, postcodes, countries. Every repair is logged and lowers confidence |
| **Reconciler** | Cross-field consensus | A name token that appears once and is one edit from a token several other fields agree on is repaired, with the evidence recorded |
| **Cross-check** | A second, independent reader | Optional (`ocr.cross_check`): re-reads each handwritten answer from its own crop at 300 dpi and normalises it the same way. Where the two reads disagree, the field is queued for review even if the first read was confident. It never changes a value, only doubts it |
| **Validator** | The critic | JSON-Schema contract, Pydantic domain model and business rules (NINO prefixes, ages, account holder must be a trustee, missing signature, swapped names). Queues doubtful fields for review |
| **VLM reviewer** | Fix only what is doubtful | Hybrid mode: one batched request with tight crops of just the flagged fields; then normalise and validate again (bounded rounds) |
| **Escalation agent** | Second opinion on unsure answers | Review cascade only (`vlm.escalate_model`): the reviewer runs on a cheap model and hands over every answer it gave below `vlm.escalate_below` confidence. This agent re-reads just those crops with a stronger model, shown what the reviewer was shown (not the reviewer's answer, which would anchor it), and its answers stand |
| **Synthesizer** | Final document | Schema-ordered output; blank records pruned; values that still violate the schema are quarantined (left out and reported), never emitted |

### The hard parts of this particular form

* **Handwriting.** RapidOCR reads block-capital handwriting reasonably well. Its typical
  mistakes (`N1324567A`, `11111980` for `1/1/1980`, `0/-02-03`) are fixed by field-aware
  positional repair.
* **Titles are chosen by striking out the others.** Ballpoint ink is measurably bluer than
  printer toner on these scans (blue minus red is about 11 for pen and about 1 for print). A
  pen-ink mask, minus pixels next to printed glyphs, scores each option, and the un-struck one
  wins. Donor `Mr`, trustee `Miss` and beneficiary `Ms` are all detected correctly.
* **Tick boxes and signatures** use the same ink measurements: the `No` box for marketing
  consent, the unticked "deceased" box, and the empty signature box.
* **Forename and surname written in the wrong boxes.** Values are recorded as written, and
  the validator raises `NAME_ORDER_SUSPECTED` after cross-checking the bank account holder and
  signature names. A KYC workflow should not silently rewrite identity data.
* **A crossed-out word in an address** is dropped.
* **Nothing invalid reaches the output.** An unreadable date is quarantined and reported
  rather than emitted as an invalid value.

---

## Evaluation

`evals/` holds the eval suite:

* **Golden dataset**: [`evals/golden/`](evals/golden/). There are 66 hand-labelled fields
  across two cases, labelled from 220-dpi crops of the scans. Non-obvious labels have written
  evidence in [`DataExtraction.annotations.yaml`](evals/golden/DataExtraction.annotations.yaml).
* **Scoring** ([`evaluation/compare.py`](src/agentic_extractor/evaluation/compare.py)):
  * Documents are flattened to leaf paths and each leaf is compared with a type-aware matcher
    (canonical NINO, postcode and sort code; case and whitespace-insensitive text; `UK` equals
    `United Kingdom`).
  * Each field is scored correct, wrong, missing or unexpected.
  * Metrics are precision, recall, F1, critical-field accuracy and character similarity.
* **Gates** ([`evals/suite.yaml`](evals/suite.yaml)): minimum F1, minimum critical-field
  accuracy, and schema validity, set per case and per strategy.
* **Datasets**: every suite file in `evals/` is a dataset the web app's Evaluate and Dataset
  pages can pick from. [`evals/suite.yaml`](evals/suite.yaml) is the default (both cases);
  [`evals/smoke.yaml`](evals/smoke.yaml) holds only the digital form, for a check in about a
  second before the 90-second scanned case. On the command line, use `agx eval --suite`.
* **Regression baseline** ([`evals/baselines/rules.json`](evals/baselines/rules.json)): CI
  fails if any field that was correct in the baseline is no longer correct.
* **Operational metrics**, alongside accuracy, for every case
  ([`metrics.py`](src/agentic_extractor/metrics.py)):
  * latency: total, per page, and the slowest agent;
  * cost: model calls, tokens and USD, from configurable per-token prices; cache hits cost
    nothing;
  * review load: the share of fields with no flag ("straight-through"), mean confidence, and
    repaired values;
  * review quality, measured against ground truth: how many errors the review queue catches,
    how many of its flags are real, and the **silent errors** (wrong values that no check
    flags, so nobody would be asked to look). For a KYC form, silent errors matter more than
    raw F1.
* **Reports**: Markdown (posted to the GitHub job summary) and JSON. The web app compares runs.

| Case (offline) | Time | Per page | Cost | Errors flagged | Silent errors |
|---|---|---|---|---|---|
| `full-scanned-form` | 4.6s cached, 1-2 min cold | 0.6s cached | $0 | 4 / 7 | 3 |
| `small-digital-form` | 1.1s | 1.1s | $0 | 0 / 0 | 0 |

Remaining misses for the offline strategy on the scan (all handwriting):

| Field | Expected | Got |
|---|---|---|
| Donor forenames | John | (not detected) |
| Beneficiary date of birth | 2015-01-01 | quarantined: OCR read `1/2015` |
| Beneficiary email | j.doe@example.com | t.doe@example.com |
| Beneficiary address | 678 Bridge Street | 678 Bxidge Street |
| Trustee email | jane.doe@example.com | tan.doe@example.com |
| Username | Janedoetrustee | Janedoetrusfee |
| First school | St. Paul Primary School, Liverpool | S+.pauipoimary School,liverpo |

Four of the seven are flagged for review (the invalid date, the two low-confidence emails and
the missing forename). The other three (`Bxidge`, `trusfee`, the school name) look plausible to
every format and business-rule check. The cross-check agent catches them: a second OCR read of
each answer disagrees with the first on all seven, so with `ocr.cross_check` every mistake is
flagged (`configs/offline-crosscheck.yaml`; experiment 13).

**What I tried that did not help** (details in [`docs/EVALUATION.md`](docs/EVALUATION.md)):

* A second, 300-dpi OCR pass over each answer box, used to *pick* the value, in four
  variants. The best scored F1 0.839 against 0.860 without it, so it ships disabled
  (`ocr.reread_regions`). Used to *doubt* the value instead, the same second read is the
  cross-check agent, which flags every mistake (experiment 13).
* RapidOCR at its default detection size. It fixed three fields and broke three others, with
  no net gain.

**About the VLM paths.** The Anthropic, LiteLLM and BAML providers, and the `vlm` and `hybrid`
strategies, are implemented and covered by tests against fake clients that check the exact
request shape and response handling. They have **not** been run against a live model in this
environment because no API key was available. So there are no live VLM scores here.
`.github/workflows/llm-eval.yml` runs them on demand once an `ANTHROPIC_API_KEY` secret is set.

**The vision pipelines with stand-in models.** To exercise the `vlm` and `hybrid` strategies
end to end without a key, a `handoff` provider writes each model request (system prompt, task
prompt, JSON schema and PNG images) to a folder and reads back an `answer.json` written by
someone else. Here the answers were written by Claude Code subagents running Opus, Sonnet and
Haiku, one fresh subagent per request, each told to read only its own request folder. Requests
are keyed by model, so each model answered every request itself. I re-ran each eval until
`agx handoff` listed nothing waiting.

Scanned form (47 fields; every run also scored 1.000 on the small digital form):

| Model | Pipeline | F1 | Critical fields | Silent errors | Requests | Est. cost, both forms | Est. per 1,000 scanned forms |
|---|---|---|---|---|---|---|---|
| Opus | `vlm`: reads every section | **1.000** | 1.000 | 0 | 9 (16 page images) | ≈ $0.22 | ≈ $184 |
| Sonnet | `vlm` | **1.000** | 1.000 | 0 | 9 | ≈ $0.11 | ≈ $92 |
| Haiku | `vlm` | 0.989 | 1.000 | 1 | 9 | ≈ $0.006 | ≈ $4.60 |
| Opus | `hybrid`, review threshold 0.9 | 0.979 | 1.000 | 1 | 2 (23 crops) | ≈ $0.035 | ≈ $35 |
| Sonnet | `hybrid`, threshold 0.9 | 0.979 | 1.000 | 1 | 2 | ≈ $0.016 | ≈ $16 |
| Haiku | `hybrid`, threshold 0.9 | 0.936 | **0.889** | 1 | 2 | ≈ $0.001 | ≈ $1.00 |
| **Haiku, unsure answers to Sonnet** | `hybrid` cascade, threshold 0.9, escalate below 0.9 | 0.979 | 1.000 | 1 | 4 (23 + 8 crops) | ≈ $0.009 | **≈ $9.20** |
| Haiku, unsure answers to Opus | `hybrid` cascade, same thresholds | 0.979 | 1.000 | 1 | 4 | ≈ $0.020 | ≈ $19.80 |
| **Haiku, unsure to Sonnet, + cross-check** | `hybrid` cascade with `ocr.cross_check` | **1.000** | **1.000** | **0** | 4 (30 + 15 crops) | ≈ $0.015 | **≈ $14.50** |
| Opus or Sonnet | `hybrid`, threshold 0.75 | 0.936 | 1.000 | 3 | 1 (7 crops) | ≈ $0.006-0.013 | ≈ $6-13 |
| Haiku | `hybrid`, threshold 0.75 | 0.915 | 0.944 | 3 | 1 | < $0.001 | ≈ $0.40 |
| none | `rules` (offline) | 0.870 | 0.889 | 3 | 0 | $0 | $0 |

**Costs are estimates.** The hand-off provider counts what each request would send and receive:
about one token per 750 image pixels plus about four characters per token of prompt, schema
and answer. It prices them at each model's API rate ($4 / $20, $2 / $10 and $0.10 / $0.50 per
million input / output tokens for Opus 5.5, Sonnet 5.5 and Haiku 5.5). Thinking tokens cannot
be known without the API and are not included, so these are lower bounds. The app marks them
with "≈".

Treat the scores as a check that the vision pipelines work, not as model scores:

* **They are not API calls.** The answers came from subagents in this coding session (Claude
  Code's `opus`, `sonnet` and `haiku`), not from the Anthropic API, so the prompts, image sizes
  and structured-output settings were not exercised as the API would apply them.
* **The reader and the labeller are not independent.** The golden labels were also transcribed
  by Claude, in an earlier session, from the same pages, so agreement with them is partly the
  same reader agreeing with itself. The 1.000 scores overstate what an independent model gets.
* **Two cases, one run each.** The 0.9 threshold was chosen on the form it is scored on, and a
  single run per model says nothing about run-to-run variance.

What the runs did show:

* **The review threshold matters more than the model, for strong models.** At 0.75, two OCR
  misreads (`678 Bxidge Street`, `S+.pauipoimary School`) had confidence 0.87 to 0.89, just
  above the threshold, so they were never reviewed. At 0.9 they are, and Opus and Sonnet fix
  both. `configs/hybrid-claude.yaml` now uses 0.9. The one miss left, the username
  `Janedoetrusfee`, was read at 0.96; only a plausibility check would catch it.
* **Sonnet matched Opus everywhere at about half the cost.** That makes it the sensible default
  for this form, pending a live run.
* **A cascade keeps that accuracy for less.** Haiku's review mistakes were all dates it read
  with confidence 0.85 or less, while its right answers were mostly at 0.9 or more. So Haiku
  reviews every flagged crop, and an escalation agent re-reads only its answers below 0.9
  with Sonnet (8 of about 23 crops here). Same F1 and critical-field accuracy as Sonnet or Opus
  reviewing everything, at about $9 per 1,000 forms against $16 and $35
  (`configs/hybrid-cascade.yaml`; `configs/handoff-cascade.yaml` for the hand-off runs). With
  Opus as the second opinion it costs about $20. One document, and the 0.9 escalation point
  was chosen on it, so treat the saving as a direction to confirm live (experiment 12).
* **A weak reviewer can make the output worse.** Haiku as the reviewer misread two
  correct dates of birth (1/1 as 11/1) and overwrote them, so critical-field accuracy fell to
  0.889. As the sole reader it did well (one blank title), which suggests crops are harder
  than full pages for it. A guard that only lets the reviewer overwrite a value that passed
  every check at confidence 0.9 or above protected those dates, but also blocked Haiku's correct
  fixes, so F1 fell to 0.872. It ships off (`pipeline.review_override_confidence: 0`;
  experiment 11).

The answers are kept in `.agx_handoff/` (git-ignored), so the eval reproduces any row without a
subagent, for example
`uv run agx eval -c configs/handoff-hybrid.yaml --set vlm.model=claude-sonnet-5-5`. The runs
are on the web app's Runs page, labelled by model and pipeline.

---

## Deployment and capacity

Measured in [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) with `scripts/bench.py`:

- A cold 8-page scan takes **87 s** and peaks at 1.2 GB; a digital PDF with a text layer takes
  0.1 s. Over 99% of the time is OCR, so page count and DPI matter, file size does not.
- An 8-core machine sustains about **5.5 scanned pages a minute** (about 40 of these forms an
  hour). Concurrency beyond that adds latency, not throughput; scale with machines or a GPU.
- Bounding ONNX threads and sharing one OCR budget per process cut the time from 155 s to
  87 s and raised throughput 1.8x, with the same fields read (cold eval: 40 / 47, F1 0.870).
- A cold scan takes longer than common 60-second request timeouts, so the server has a job
  API: `POST /api/jobs` returns a job id at once, `GET /api/jobs/{id}` reports its position in
  the queue and then the result. The queue is bounded (a burst gets `429` with `Retry-After`),
  and the Playground uses it.

## Configuration

All settings live in a typed config (`config.py`), layered from lowest to highest precedence:

1. built-in defaults;
2. a YAML file passed with `--config` (or the `AGX_CONFIG` env var);
3. environment variables of the form `AGX__SECTION__KEY`;
4. `--set section.key=value` on the command line.

[`configs/default.yaml`](configs/default.yaml) documents every key, and a test keeps it in
sync with the code.

```sh
uv run agx extract data/DataExtraction.pdf --config configs/hybrid-claude.yaml
uv run agx extract data/DataExtraction.pdf --set vlm.effort=max --set ocr.dpi=300
AGX__VLM__MODEL=claude-sonnet-5-5 uv run agx eval --strategy vlm
uv run agx config                          # print the effective configuration
```

Each profile in [`configs/`](configs/) is a named pipeline with a `profile:` block (name and
description), which the web app lists:

| Group | Profiles |
|---|---|
| Offline | `offline`, `offline-crosscheck` (second OCR read; no silent errors), `offline-300dpi`, `offline-reread` (experiment 6, kept to reproduce it) |
| With a vision model | `hybrid-claude`, `hybrid-cascade` (cross-check, Haiku reviews, Sonnet re-reads its unsure answers), `vlm-claude`, `baml-claude`, `litellm-openai`, `litellm-gemini`, `litellm-ollama`, `baml-ollama` |
| With tracing | `tracing-phoenix`, `tracing-langfuse`, `tracing-langsmith` |
| Hand-off (no API) | `handoff-vlm`, `handoff-hybrid`, `handoff-cascade`: requests go to `vlm.handoff_dir` to be answered by a person or another agent; cost is estimated at the named model's price |

`vlm.price_input_per_mtok` and `vlm.price_output_per_mtok` set the cost metric. They default to
Claude Opus 5.5 ($4 and $20 per million tokens), are `0` for the local Ollama profiles, and are
left unset (reported as "unpriced") for providers whose price I have not configured.

The **form layout itself is configuration**:
[`templates/aj_bell_bare_trust.yaml`](src/agentic_extractor/resources/templates/aj_bell_bare_trust.yaml)
declares sections, labels, answer zones, tick boxes and derived rules. Supporting another form
means writing a new template, not new code.

### VLM providers

| `vlm.provider` | Use |
|---|---|
| `anthropic` (default) | Claude through the official SDK. `claude-opus-5-5` with native structured outputs (`output_config.format`), adaptive thinking, configurable effort, and server-side refusal fallback (`fallbacks: "default"`) |
| `litellm` | Any other provider through one model string: `gpt-4.1`, `gemini/gemini-2.5-pro`, `ollama/qwen2.5vl:7b`, Bedrock, Azure, vLLM |
| `baml` | Typed BAML functions ([`baml_src/`](baml_src/)). For VLMs without native strict JSON output (for example local Ollama models), BAML's schema-aligned parsing guarantees typed output; Claude uses native structured outputs |
| `handoff` | No API. Each request is written to `vlm.handoff_dir/<key>/` (`request.json` plus PNGs), and the run continues without it until someone writes `answer.json` beside it. `agx handoff` lists what is waiting |

Responses are cached on disk by request fingerprint, so re-running an eval never pays twice.

### Validation layers

The output is checked three ways:

* **JSON Schema** ([`output.schema.json`](src/agentic_extractor/resources/output.schema.json)):
  the contract, i.e. `JSONSchema.txt` with its syntax errors repaired (see
  [DESIGN](docs/DESIGN.md#schema-normalisation)).
* **Pydantic** ([`models.py`](src/agentic_extractor/models.py)): the typed domain model, which
  adds formats the contract leaves implicit (ISO dates, `NN-NN-NN` sort codes, 8-digit account
  numbers).
* **Business rules** in the validator.

Unit tests keep the Pydantic model, the JSON Schema and the BAML types structurally identical.

---

## Web app

`agx serve` starts a FastAPI backend (OpenAPI docs at `/api/docs`) and a React + TypeScript app.

| Page | What it is for |
|---|---|
| **Playground** | Run one PDF (upload or sample) through any pipeline profile, with optional setting changes. Shows time, cost, the review queue, the agent diagram in run order, and every value as a confidence-coloured box on the page. Clicking a box jumps to that field. Scored against ground truth when the file is in the dataset |
| **Evaluate** | Pick cases, a pipeline profile and settings (model, effort, review threshold, OCR resolution, tracing), give the run a label, and run the suite |
| **Runs** | Every run in one table (F1 per case, silent errors, time, cost, gates). A run opens on its verdict and six headline figures; the full case-by-case table is folded away. One case at a time: a field grid, then Mistakes (silent errors first), Changed (when comparing), On the page (the scan with the run's boxes coloured by result, stepping through mistakes with J/K) and All fields. Any other run can be compared as B |
| **Dataset** | The golden cases, their gates and critical fields, page images and labelling notes |
| **Settings** | Which API keys and tracing secrets are set (masked), with the option to set them for the session or in `.env`; the folders the app uses (dataset PDFs, eval suite, config profiles, saved runs, caches, hand-off requests); the pipeline profiles; how tracing is set up |

Keys and folders can be edited only from the machine running the server, and only names on a
fixed list. A folder that must already exist (the dataset, suite file and configs) is refused
if it does not, and a change applies to the next request.

For development, `make serve` and `make dev-web` give a hot-reloading Vite dev server that
proxies the API.

---

## Tracing

Every run can be exported as an OpenTelemetry trace ([`tracing.py`](src/agentic_extractor/tracing.py)):

* one root span per extraction, holding the file, strategy, cost and review load;
* one span per agent, holding candidates and issues added, with the agent messages as events;
* one span per model call (`gen_ai.*` token usage, model, and whether it came from the cache);
* the Anthropic SDK's own `anthropic.messages.create` spans nest under these;
* in an eval, a root span per case that also carries the scores.

Spans use OTLP/HTTP, so one exporter serves any backend. Each run links to its trace from the
app and from the run report.

| Backend | How |
|---|---|
| Arize Phoenix (open source, local) | `docker compose --profile tracing up`, then the "Tracing to Phoenix" profile. UI on http://localhost:6006 |
| Langfuse (open source, self-hosted or cloud) | `configs/tracing-langfuse.yaml`, with `LANGFUSE_AUTH` set |
| LangSmith | `configs/tracing-langsmith.yaml`, with `LANGSMITH_API_KEY` set |

Extracted values are personal data, so spans hold paths, counts, timings and token usage but not
field values unless `tracing.capture_content: true`. The tracing SDK is the optional `tracing`
extra; without it every span is a no-op. The span structure is tested with an in-memory exporter.
I have not sent traces to a live Phoenix, Langfuse or LangSmith instance from this environment.

---

## Development

```sh
make install     # uv sync --all-extras && npm ci
make check       # ruff + mypy --strict + tsc + fast tests + offline eval
make test-all    # including the 8-page OCR end-to-end test
make baml        # regenerate the BAML client after editing baml_src/
```

* **Tests**: 170+ (pytest), covering the normalisers, vision heuristics on synthetic images,
  every agent, the config layering, the VLM adapters against fake SDK clients, the metrics,
  the tracing spans, the REST API (including the env-var endpoints), the CLI, and the
  end-to-end pipeline on both PDFs.
* **CI** ([`ci.yml`](.github/workflows/ci.yml)):
  * lint, `mypy --strict`, and a check that the BAML client is not stale;
  * tests on Linux (3.11, 3.12) and Windows;
  * web type-check and build;
  * the offline eval, with gates, the regression baseline and the scorecard in the job summary;
  * a Docker build with CLI and web smoke tests.
* **CD** ([`release.yml`](.github/workflows/release.yml)): tagging `v*` publishes a multi-arch
  image to GHCR with SBOM and provenance, plus a GitHub release carrying the extraction output
  and eval scorecard.
* **Live LLM eval** ([`llm-eval.yml`](.github/workflows/llm-eval.yml)): runs manually or weekly
  and skips when no key is configured.

```
src/agentic_extractor/
  agents/          ocr, layout, rules_extractor, refiner, vlm_agents, normalizer,
                   reconciler, validator, synthesizer
  ocr_engines/     rapidocr (default), tesseract
  vlm/             anthropic, litellm, baml adapters + response cache (+ generated baml_client)
  evaluation/      golden comparison, suite runner, gates, reports
  server/          FastAPI app (serves the built web app from server/static), env-var API
  metrics.py       latency, cost, review load, review quality
  tracing.py       OpenTelemetry spans and exporters
  resources/       output schema, form template, prompts
  config.py  models.py  normalize.py  vision.py  pipeline.py  cli.py
web/               React + TypeScript (Vite)
evals/             suite.yaml, smoke.yaml (datasets), golden/, baselines/
configs/           config profiles
baml_src/          BAML types and functions
```

## What I would do next

1. **Run the hybrid strategy live and gate it in CI.** The reviewer only sees crops of the
   flagged fields (23 at the 0.9 threshold), so it should cost cents per document. The hand-off
   runs above show the loop works; a live run would show what the API model actually reads.
   Then record VLM responses so CI can replay them deterministically.
2. **Grow the golden set.** The suite has two cases; the scorecard needs more varied scans (other
   handwriting, rotation, blank sections, a second trustee, non-UK sections) before the
   thresholds mean much. The web app's dataset browser is the start of a labelling loop.
3. **Ensemble OCR.** Two OCR configurations made different errors. Per-field voting across
   engines, using the validator as the tie-breaker, is the obvious next offline gain.
4. **Calibrate confidence** against the golden set so the review threshold is a measured
   choice rather than a default. The silent-error metric is the target: three of the seven
   offline misses currently pass every check.
