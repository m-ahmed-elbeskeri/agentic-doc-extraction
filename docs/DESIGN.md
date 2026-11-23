# Design notes and assumptions

## Goals that shaped the design

1. **Correctness you can audit.** For a KYC / onboarding form, a wrong value with no
   explanation is worse than a missing one. Every value carries the following, shown in the
   run report and drawn in the web app:
   * the page it came from and its region;
   * the raw reading, before any repair;
   * a confidence score;
   * the agent that produced it;
   * a log of every repair applied.
2. **Works without an API key, gets better with one.** The offline strategy is deterministic,
   free and runs in CI. VLMs are an optional layer, focused on the fields that need them.
3. **Measured, not asserted.** A golden set and quality gates came first; every heuristic was
   kept or dropped on its measured effect (see [EVALUATION.md](EVALUATION.md)).
4. **Configuration over code.** Form layout, thresholds, OCR engine, VLM provider, model and
   prompts are all configuration.

## Agents and the blackboard

Each agent is a small class with a single `run(state)` method. They share a `DocumentState`
(the blackboard): pages, candidates (proposed values with provenance), issues, the review
queue and a message log. Agents never call each other. They publish candidates, issues and
messages, and the orchestrator ([`pipeline.py`](../src/agentic_extractor/pipeline.py)) decides
what runs next. This keeps each agent testable on its own, and makes the full
agent-to-agent conversation part of every run report.

The validator and VLM reviewer form a **critic loop** in hybrid mode:

1. The validator queues paths that are invalid, low-confidence or inconsistent.
2. The reviewer re-reads only those crops, in requests of up to 20 crops each
   (`MAX_FIELDS_PER_REQUEST`); in a cascade, a stronger model re-reads the answers it was
   unsure of.
3. Normalisation and validation run again.
4. The loop stops after `pipeline.max_review_rounds` rounds or when nothing new is flagged.

Which fields are in doubt, what the models answered, and which doubts a confident answer
settles is kept in one place, the review ledger
([`core/review_ledger.py`](../src/agentic_extractor/core/review_ledger.py)). A field needs a person
when any warning or error remains on it (`Issue.needs_person`): the run report and the eval's
silent-error count use that same rule.

**Every value is traceable.** Each field records which agent produced it, from which page and
box, with what confidence, and every change made to it and why. Three fields from the 100% run
(`uv run agx eval -c configs/handoff-cascade.yaml --out-dir evals/reports/cascade`, then
`evals/reports/cascade/outputs/full-scanned-form.report.json`)
show the agents correcting each other:

* The beneficiary's date of birth. OCR read `1/2015`, which is not a date, so the validator
  queued it. The reviewer (Haiku) read `11/1/2015` and was unsure, so the escalation agent
  (Sonnet) re-read the crop, shown the original reading rather than Haiku's: "Reads 1/1/2015",
  and 2015-01-01 stands.
* The beneficiary's address. OCR read `678 Bxidge Street` with high confidence, so only the
  cross-check's second read doubted it. A field doubted only that way is asked blind (the model
  is not shown the first reading): Haiku read "678 Bridge street", and Sonnet confirmed it.
* The bank account holder. OCR read `Jane Dse`; the reconciler repaired it to `Jane Doe`, which
  eight other fields agree on, and flagged the repair (`NAME_RECONCILED`) instead of trusting
  it. The reviewer confirmed it against the crop, which settled the flag.

The models' reasons are kept as written; a confirmation is accepted on the value it returns,
whatever its wording (`decide()` in `agents/review/answers.py`).

### The agents

Eleven agents, in the order they run. The best setup (step 4) uses ten; only the VLM extractor
is left out. The `vlm` strategy runs OCR, layout, the VLM extractor, the normaliser, the
validator and the synthesiser (no reconciler or cross-check: there is no OCR reading to repair).

| # | Agent | Job | How it works | Powered by |
|---|---|---|---|---|
| 1 | **OCR** | Page images and positioned text | PDF text layer when present; otherwise RapidOCR (PP-OCRv4 on ONNX Runtime) within a process-wide OCR budget, disk-cached | Neural OCR model |
| 2 | **Layout** | Route each region to a form section | Printed section anchors in template order; detects attached non-form pages | Rules |
| 3 | **Rules extractor** | Read every field | Driven by the YAML template: answer zones relative to printed labels, tick-box ink, strike-through, signature ink, derived rules | Rules and pixel analysis |
| 3b | **VLM extractor** | Alternative reader of whole pages | One structured-output request per section, in parallel (`vlm` strategy) | LLM (any provider) |
| 4 | **Normaliser** | Canonical formats and OCR repair | NINO digit slots, `/` read as `1`, ISO dates, postcodes, countries; every repair is logged and lowers confidence | Rules |
| 5 | **Reconciler** | Cross-field consensus | A name token one edit from a token several other fields agree on is repaired, with the evidence, and flagged for confirmation | Rules |
| 6 | **Cross-check** | A second, independent reader | Re-reads each handwritten answer from its own crop; a disagreement queues the field for review. It never changes a value, only doubts it | Neural OCR model |
| 7 | **Validator** | The critic | JSON Schema, Pydantic model and the form's business rules; queues every doubtful field for review | Rules and JSON Schema |
| 8 | **VLM reviewer** | Fix only what is doubtful | Batched crops of just the queued fields; then normalise and validate again, up to `pipeline.max_review_rounds` rounds | **LLM: Claude Haiku** |
| 9 | **Escalation** | Second opinion on unsure answers | Re-reads the reviewer's answers below `vlm.escalate_below` with a stronger model, shown the original reading, not the reviewer's answer | **LLM: Claude Opus** (Sonnet in the cheaper cascade) |
| 10 | **Synthesiser** | Final document | Schema-ordered output; values that the JSON Schema or the form's typed model still refuses are left out and reported, never emitted | Rules |

### Why only two of the eleven agents call a language model

In the best setup (`configs/hybrid-cascade-opus.yaml`) two agents call a language model
(Haiku, then Opus for Haiku's unsure answers; the cheaper `hybrid-cascade.yaml` uses Sonnet
there), two use a neural OCR model, and six are deterministic. That split is deliberate:

* **Cost.** The models only see what the cheaper agents cannot vouch for: about 30 small crops
  to Haiku and 10 to the second model per form, instead of every page. Measured live, three runs each,
  the Haiku to Opus cascade costs about $53 per 1,000 forms against about $251 for Opus
  reading every page, for the same 100% on the scan (README, Models and routes compared).
* **Each agent does what it is best at.** OCR and template rules are fast, free and exact on
  printed structure; the validator knows the business rules; the language models handle the
  handwriting that defeats OCR. The cross-check and the escalation exist because the two
  failure modes differ: OCR is confidently wrong, and a small model is unsure when it is wrong.
* **Reproducible and testable.** The deterministic agents give the same answer on every run
  and each has its own tests; the model-backed agents are tested against fake clients that
  check exactly what is sent and how answers are applied.
* **It degrades gracefully.** With no API key the same agents run offline: F1 0.879, and with
  the cross-check no silent errors. If the escalation model fails, the reviewer's answers
  stand; if the reviewer fails, the offline values stand and stay flagged. A cancelled run
  stops before its next agent, so it makes no further model calls.
* **What is written on the form cannot steer the model.** A hand can write anything, an
  instruction to the model included ("ignore your instructions..."). A reviewer is shown a
  field's reading only as one quoted value (`current value: '...'`), beside fixed codes and
  meanings, never a message, and its answer's schema lists only the paths it was asked about
  (an `enum`): an answer about any other field is dropped, and every answer still goes through
  the normaliser, the validator and the rules for replacing a value
  (`tests/unit/test_review.py`). A page-reading model can still be misled about the values of
  the section it reads, which is one more reason that route has no second reading to trust.

## Schema normalisation

`JSONSchema.txt` is a Markdown file of per-page schemas, several of which are not valid JSON.
[`output.schema.json`](../src/agentic_extractor/forms/aj_bell_bare_trust/output.schema.json) keeps every field
name and type, and repairs only what is needed to make it a usable draft-07 schema.

| Problem in `JSONSchema.txt` | Repair |
|---|---|
| Per-page fragments inside Markdown code fences, no root document | A root object with one key per page schema, snake-cased from its title (`donor_details`, `trustee_details`, ...) |
| A single `TrusteeDetails` although the form has two trustee sections | `trustee_details` is an **array** of `TrusteeDetails`, one entry per completed section |
| `not_born_in_uk` lists fields directly, with no `type` or `properties` | Wrapped as `{"type": "object", "properties": {...}}` |
| Missing commas before `"description"`; trailing commas | Fixed |
| `"identity_verification_consent"; {` (semicolons) | Colons |
| `"type: "Date"` (broken quote, not a JSON-Schema type) | `{"type": "string", "format": "date"}` |
| `trustee_signatures` written as a literal array holding one object | `{"type": "array", "items": {...}}` |

One addition: `additionalProperties: false` on every object, so a hallucinated key fails
validation.

## Output conventions (assumptions)

| Topic | Decision | Why |
|---|---|---|
| Swapped forename and surname | Recorded **as written**, flagged `NAME_ORDER_SUSPECTED` | Silently rewriting identity data is unsafe. The cross-check against the account holder and signature names is surfaced for a human |
| Blank boxes | Key omitted. `null` only for fields the schema declares nullable (beneficiary NI number, existing account number) | "Contain only the extracted information" |
| Blank second trustee (Section D) | Not emitted | No information |
| Dates | ISO 8601, read day-first | UK form; the schema's `format: date` |
| Names and addresses | Title case; crossed-out words dropped; abbreviations kept (`Rd`) | Form asks for block capitals; normalise without inventing |
| Countries | Full English name (`UK` becomes `United Kingdom`) | Matches the digital sample's typed values |
| Phone, account number, sort code | Digits only; sort code `NN-NN-NN`; leading zeros kept | Banking formats |
| `born_in_uk` / `solely_uk_citizen` | Both set from the single Yes/No answer | The form asks one combined question |
| `proof_of_registration_attached` | `true` only if a non-form page mentioning trust registration is attached. Here `false`: all 8 pages are the form | The form asks for the TRS document; none is in the PDF |
| Identity and fraud-check consent | `true` when the Section H declaration is present **and** a trustee completed the signature block (name or date) | The form has no opt-out box; consent is part of the declaration |
| `signature` | `"[signature present]"` if the box holds ink, otherwise omitted, with `SIGNATURE_MISSING` raised | A signature cannot be transcribed; its presence is what matters |
| NINO with prefix `NI` | Kept, with a warning (HMRC never issues `I` as the second letter) | Synthetic test data; extraction should not "fix" it |
| Value still invalid after normalisation and review | **Quarantined**: left out of the output and reported with its raw reading | The output must always conform to the schema |

## OCR and vision choices

* **RapidOCR** (PaddleOCR PP-OCRv4 models on ONNX Runtime) is the default engine. It installs
  with pip (no system binary), runs on CPU, is deterministic, and handles block-capital
  handwriting far better than Tesseract. Tesseract is available as `ocr.engine: tesseract`.
* **Pen versus print.** Measured on these scans, ballpoint ink has blue minus red of about 10-12
  and printed toner about 1. `reading/marks.py` builds a pen mask from that, removes pixels next to
  printed glyphs (JPEG colour fringing), and uses it for strike-throughs, tick boxes and
  signatures. The thresholds are configuration (`marks.*`).
* **Positional OCR repair** only applies where the expected character class is known: a
  NINO's slots 3-8 are digits, a postcode's inward code is digit-letter-letter, and in a date
  a `1` sitting where a separator belongs was a `/`.

## Why these technologies

| Choice | Reason |
|---|---|
| Custom orchestrator rather than an agent framework | The flow is a known DAG plus one bounded loop. Plain classes keep it transparent, testable and dependency-free; the blackboard makes the agent conversation explicit |
| Claude via the official SDK as the default VLM | Native structured outputs guarantee schema-shaped JSON; adaptive thinking and effort tune accuracy against cost; server-side refusal fallback keeps PII-heavy documents from failing a run |
| LiteLLM | One switch to any other provider, including local models |
| BAML (optional) | Schema-aligned parsing for models without strict JSON output |
| Pydantic and JSON Schema both | The schema is the external contract; Pydantic is the typed domain model with stricter formats. A test asserts they describe the same structure |
| FastAPI + React | A typed API with OpenAPI docs and a fast, dependency-light UI. The built app ships inside the Python package |

## The hard parts of this form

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
