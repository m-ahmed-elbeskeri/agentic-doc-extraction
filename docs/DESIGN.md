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
2. The reviewer re-reads only those crops, in one batched request.
3. Normalisation and validation run again.
4. The loop stops after `pipeline.max_review_rounds` rounds or when nothing new is flagged.

## Schema normalisation

`JSONSchema.txt` is a Markdown file of per-page schemas, several of which are not valid JSON.
[`output.schema.json`](../src/agentic_extractor/resources/output.schema.json) keeps every field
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
  and printed toner about 1. `vision.py` builds a pen mask from that, removes pixels next to
  printed glyphs (JPEG colour fringing), and uses it for strike-throughs, tick boxes and
  signatures. The thresholds are configuration (`vision.*`).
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
