# Evaluation

## Golden dataset

| Case | Document | Labelled fields | Notes |
|---|---|---|---|
| `full-scanned-form` | `DataExtraction.pdf`: 8 scanned pages, handwritten | 47 | The primary deliverable |
| `small-digital-form` | `DataExtractionSmallForTest.pdf`: 1 digital page | 19 | Text layer; a smoke test |

Held out (`evals/heldout.yaml`): three re-fills of the scan, built by
`scripts/make_heldout.py`. Every answer the offline pipeline located on the scan has its ink
painted over and is written again, with another family's details, in a handwriting font
(Windows' Ink Free or Segoe Print; elsewhere point `--fonts` or `AGX_HELDOUT_FONTS` at a
folder holding them) with jitter, slant and blur; tick boxes, titles, signatures, digit
boxes and the answers it did not locate keep their original ink. The golden file is the
original's with the new values, so it is exact by construction. No threshold, rule or prompt
was tuned on them. They test whether the layout rules, normalisers and checks carry over to
unseen values; a font is not a hand, so they do not test handwriting OCR.

The documents were labelled by hand, from 220-dpi crops of each page. Fields where a
reasonable labeller could disagree have their evidence recorded in
[`DataExtraction.annotations.yaml`](../evals/golden/DataExtraction.annotations.yaml), for
example which title options are struck through, why `N1324567A` is `NI324567A`, and why the
consents are `true`. The labels follow the conventions in [DESIGN.md](DESIGN.md#output-conventions-assumptions);
in particular, values are recorded as written.

Nothing the web app changes is lost: a label saved from the Datasets page (`PUT
/api/dataset/{case}`) first copies the golden file it replaces into `golden/.history/`, named
with the time, and a deleted dataset's suite file moves to `evals/.deleted/` (both
git-ignored). Put one back by copying it over.

## Scoring

1. Both documents are flattened to leaf paths (`trustee_details[0].surname`). `null` and an
   absent key are treated as equal.
   Before that, a list of records (trustees, say) the output gives in another order than the
   golden file is put in the golden order: each golden record is paired with the output record
   that has most of its values (ties go to the earlier record), and the pairing is used only
   when it shares more values than pairing by position. Two trustees read in swapped order
   then score as right, not as every value wrong. A moved record's fields are reported at the
   golden record's paths, and its review flags are counted there too. No bundled run's
   figures changed when this was added: every one gives its records in the golden order.
2. Each path is compared with a type-aware matcher:
   * dates: as dates (`01/02/1980` equals `1980-02-01`; a reading that needs an OCR repair
     does not count); booleans: exact;
   * NINO, postcode, sort code, account and phone numbers: alphanumerics only;
   * country names: aliases (`UK` equals `United Kingdom`);
   * other text: case- and whitespace-insensitive.
3. Each field is scored `correct`, `wrong`, `missing` or `unexpected`.
4. The metrics are:
   * precision: correct / predicted;
   * recall: correct / expected;
   * F1;
   * critical-field accuracy, over the form's identity, bank and consent patterns
     (`FormContract.critical_fields`; a suite's `critical_fields:` overrides them): the share
     right of every critical field in the golden file or in the output, so a critical value
     made up where the golden is blank counts as wrong;
   * mean character similarity, which shows how close the wrong values are.

## Operational metrics

Accuracy alone does not say whether the tool is usable. Every case also records
([`metrics.py`](../src/agentic_extractor/metrics.py)):

| Metric | Meaning |
|---|---|
| Time, time per page, slowest agent | Wall-clock latency of the run |
| Model calls, tokens, cost (USD) | At each model's list price (`vlm/prices.py`) unless a profile sets `vlm.price_*_per_mtok`; cached responses cost nothing; "unpriced" for a model with no price |
| Fields not flagged (`not_flagged_rate`) | Share of extracted fields with no error, warning or low-confidence flag: what a reviewer can skip |
| Errors flagged | Of the wrong, missing or unexpected fields, how many the review queue flags |
| Flag precision | Of the flagged fields, how many are actually wrong: 0.0 when every flag was a false alarm, empty only when nothing was flagged |
| Needs a person (document) | Whether a **blocking** issue is left. Advisory issues (`records.ADVISORY` and a form's `FormContract.advisory`: names that look swapped as written, an adult beneficiary, a number written without its box ticked, a deceased donor's address) are noted but do not stop a document; every other warning or error does. The run report counts both (`summary.blocking_issues`, `advisory_issues`). Field-level flags, and so "fields not flagged" and silent errors, are unchanged |
| Silent errors | Wrong values no check flags. These are the dangerous ones: nobody is asked to look |
| Auto-accept accuracy | Accuracy of the fields that would be accepted without review |

On the scanned form, the offline strategy flags 6 of its 7 errors at the default review
threshold of 0.9 (4 at 0.75). The silent one is `Janedoetrusfee`, a username that looks
plausible to every check and was read with high confidence; at 0.75, `Bxidge` and the garbled
school name were silent too.

## What a run's results file records

`eval_results.json` is typed and versioned (`evaluation/results.py`; version 2). Besides the
cases and their figures it says where the run comes from: `created_at` (UTC), `git_sha` (the
commit, `+dirty` with uncommitted changes), `package_version`, `settings_sha` (a digest of the
effective settings the run used) and `suite_sha` (of the suite file and every golden file it
names). Two runs with the same digests were scored against the same dataset with the same
settings. A version 1 file (every run kept in `evals/reports/` before this) reads with each of
these null; the Runs page dates a run by `created_at`, else by its file's time.

## Repeats

A model can answer the same question differently from one run to the next, and the labelled
set is small, so one run of one form says little about a model route. `agx eval --repeat N`
(1 to 20; `"repeats": N` in `POST /api/eval`) runs every case N times:

* **Every repeat is a fresh model call.** The response cache is off for the whole run, so no
  repeat is served from another (or from an earlier run). The hand-off provider replays its
  recorded answers, so its repeats are identical, as offline ones are; the report says so.
* **Every repeat is held to the gate.** A case passes only if every repeat passes; a failure
  is named by its repeat (`repeat 2: f1 0.936 < min_f1 0.950`).
* **What a case shows.** Its fields, metrics and files are its **worst repeat by F1** (then by
  critical accuracy, then by silent errors; the first of equals), named by `shown_repeat`.
  Each repeat's own figures and verdict are in `per_repeat`, with its files
  (`outputs/<case>.r<i>.output.json` and `.report.json`; a repeat that read the document as an
  earlier one did, its report differing only in its timings, names that repeat's files instead
  of writing copies: offline and hand-off repeats always do), and `summary` has each figure's mean,
  min and max (F1, critical accuracy, silent errors, silent errors in critical fields, fields
  not flagged, cost, time), `all_critical_right` (repeats with every critical field right),
  `passed` (repeats that passed) and `identical`. A run of one repeat has the same keys.
* **Runs list** (`GET /api/eval/runs`): each run's `repeats`, `critical_accuracy` (its worst
  case's) and `all_critical_right` (`{"right": k, "of": N}` for the case with the smallest
  share of its repeats right); each case's `repeats` and `all_critical_right`.
* **The scorecard** (`eval_report.md`) adds a table of each case's mean (min-max), "all
  critical right k/N", the cost of one run on average and of all repeats, when a case ran more
  than once. The runs list's `usd` and `elapsed_s` are one pass over the dataset (each case's
  mean over its repeats); `usd_total` and `elapsed_total_s` are every repeat.
* **Scoring a kept run again.** After a change to the scoring or the gates,
  `uv run python scripts/rescore_run.py evals/reports/<run> [...]` rescores a run from the
  outputs it saved and the golden files, and rewrites its `eval_results.json` and
  `eval_report.md`: no model is called, so the live runs keep what the models answered. It
  also points repeats that read the same at one set of files and removes the copies.

## Gates

CI (`.github/workflows/ci.yml`) is configured to run these on every push, but this copy of the
repository has no remote, so it has never run. CI and a release both run `make eval-gates`,
the one list of the gate commands, so running it locally is the same check.

* **Per case, per strategy and per profile**: minimum F1, minimum critical-field accuracy,
  schema validity, the most silent errors allowed, the most of them in critical fields
  (`max_silent_critical`: 0 on the offline gate, scan and held-out), and the least share of
  fields not flagged (`min_not_flagged`), so flagging everything cannot pass a gate. A profile that claims more names its own
  gate (`profile.gate`); otherwise its strategy's gate applies, and a case with neither
  reports "no gate" rather than a pass. A run is gated as what ran: an `auto` run whose
  provider refused the key ends as rules, is held to the rules gate, and fails with a reason
  naming the fallback.
* **Gates are product bars, with room below what was measured** (each explained in the suite
  file):

  | Gate | Scan | Held-out re-fills | Why |
  |---|---|---|---|
  | `rules` | F1, critical >= 0.85; <= 3 silent (1 measured) | the same | what an offline read of a hand clears (measured 0.879 / 0.889-0.979) |
  | `cross-check` | the same; **0 silent** | <= 1 silent | its whole claim: every misread reaches a person; on unseen values a misread both reads agree on stays silent |
  | `hybrid`, `vlm` | >= 0.95 / 0.90; <= 1 silent | not run | a model reviewing or reading should clear this |
  | `cascade` | F1 1.000, 0 silent: a **snapshot** | not run | replays the recorded stand-in answers: the same answers still give the same output; not a model score |
  | `cascade-live` | >= 0.95; 0 silent | not run | the live cascade, with room for a real model to read differently |

  The digital form's bars are 1.0: read from its text layer, nothing excuses a miss.

  `min_not_flagged` sits 0.05 to 0.15 below what was measured, so a change that sends many
  more fields to a person fails even when accuracy holds:

  | Gate | Scan: bar (measured) | Held-out: bar (measured) |
  |---|---|---|
  | `rules` | 0.35 (0.435) | 0.55 (0.681-0.809) |
  | `cross-check` | 0.25 (0.326) | 0.25 (0.326-0.447) |
  | `hybrid` | 0.55 (0.681) | not run |
  | `vlm` | none (a model's own confidence: below) | not run |
  | `cascade` | 0.70 (0.851) | not run |
  | `cascade-live` | 0.65 (0.766, the live run) | not run |
  | digital form, every gate but `vlm` | 0.70 (0.842) | |

  The `vlm` gate has no `min_not_flagged`. When a model reads whole pages, a value's
  confidence is the model's own figure for its section, which is not calibrated: ten live runs
  of each model left 10-63% of fields unflagged while reading every field right, so the bar
  (set at 0.80 when every such value had a fixed 0.9) failed perfect runs. The gate holds the
  route to F1, critical fields and silent errors.
* **Regression is field by field**: `evals/baselines/rules.json` (the scan and the digital
  form) and `evals/baselines/heldout-rules.json` (the re-fills) hold the last accepted offline
  runs. A field that was correct there and is not now fails the build, even when the bars
  still clear. Accept an intentional change with `make baseline`.
* **The same text on every platform**: the bundled PDFs' OCR results are kept in `evals/ocr/`
  (about 0.5 MB) and read before OCR runs (`ocr.kept_results`). The gates, `output/`, and the
  hand-off answers' replay keys (which include the OCR reading a model is shown) therefore do
  not depend on ONNX Runtime's floating point on Linux. `make keep-ocr` re-reads them; a
  change to the OCR engine or its settings changes the cache key and runs OCR again.

## Results (offline `rules` strategy)

| Case | F1 | Precision | Recall | Critical | Correct / expected | Schema |
|---|---|---|---|---|---|---|
| full-scanned-form | 0.879 | 0.909 | 0.851 | 0.889 | 40 / 47 | valid |
| small-digital-form | 1.000 | 1.000 | 1.000 | 1.000 | 19 / 19 | valid |
| heldout-patel | 0.901 | 0.932 | 0.872 | 0.944 | 41 / 47 | valid |
| heldout-okafor | 0.979 | 0.979 | 0.979 | 0.944 | 46 / 47 | valid |
| heldout-murphy | 0.901 | 0.932 | 0.872 | 0.889 | 41 / 47 | valid |

On the held-out re-fills the offline pipeline leaves 2, 0 and 2 silent errors, none of them in
a critical field (okafor's reference number `URN-KLMN-9O7132`, an O among its digits, is
flagged `GLYPH_AMBIGUOUS`; it was silent before experiment 27); with the cross-check 0, 0 and 1 (`88 Queen Street` read as `Bb Queen Street` by both reads), with 43%,
45% and 33% of fields not flagged. The misses are the font's, not the layout's: Ink Free's
`@` reads as `a` (those emails fail the schema and are left for a person), its `9` and `88`
are misread, and one surname (`Murphy` as `Hudnm`). Every value was found where the template
says it is.

Of the model paths, only the Claude (Anthropic) one has run live: once on 2026-11-21 with
`configs/hybrid-cascade.yaml` (experiment 21), then three routes with three models, three runs
each, on 2026-11-22 (experiment 26; every run kept in `evals/reports/live-*`). The LiteLLM and BAML
paths were tested against fake clients only (request shape, response parsing, the review
loop). The `LLM eval` workflow runs the live cascade on demand.

## Experiment log

Each change was judged by the eval, not by inspection. All rows are the scanned case, on the
offline strategy except rows 10 to 21 (row 13 is offline too); rows 10 to 20 use stand-in
answers, row 21 the live API, row 22 the held-out re-fills, rows 23-25, 27 and 28 every profile,
rows 26 and 29 every route live (three runs each, then ten).

| # | Change | F1 | Correct | Outcome |
|---|---|---|---|---|
| 1 | First full run: page OCR and template rules | n/a | n/a | Before the harness existed. Inspection showed printed instruction paragraphs leaking into answer zones (postcode garbage, a phantom second trustee) |
| 2 | Answers must fit their column and be under 60 characters; consent row matched by alternatives; `/` read as `1` in sort codes | 0.860 | 40 / 47 | **Kept** |
| 3 | Second OCR pass at 300 dpi over each answer zone, filling blank boxes | 0.672 | 39 / 47 | Crops of empty boxes read fragments of neighbouring print. Reverted |
| 4 | Same as 3, but only fill boxes that contain pen ink | 0.800 | 40 / 47 | Print colour fringing passed the ink gate. Reverted |
| 5 | Re-read only the pen-stroke bounding box | 0.716 | 34 / 47 | Label text still captured. Reverted |
| 6 | Re-read only the answer lines page OCR already found, pick per field by validity, then document vocabulary, then confidence | 0.839 | 39 / 47 | Fixed nothing new, scrambled one address. **Shipped disabled**, later **removed** (the same second read became the cross-check, row 13) |
| 7 | RapidOCR default detection size (2000 instead of 2400) | 0.830 | 39 / 47 | Fixed `John`, `Bridge` and the beneficiary DOB but broke three others. Not adopted, but suggests per-field OCR ensembling (see README, What I would do next) |
| 8 | Quarantine values that still violate the schema | **0.870** | 40 / 47 | **Kept**: output always schema-valid; precision up because an invalid date is no longer emitted |
| 9 | Render pages at 300 dpi instead of 200 (`configs/offline-300dpi.yaml`) | 0.860 | 40 / 47 | Slower (251s of cold OCR, against 1-2 minutes at 200 dpi) and one more silent error (4 against 3). Not adopted; kept as a profile to compare in the app |
| 10 | `hybrid` review threshold 0.75 to 0.9, model answers from Claude Code subagents through the `handoff` provider (see README) | 0.979 | 46 / 47 | At 0.75 the hybrid run scored 0.936: two misreads at confidence 0.87-0.89 were never sent for review. **Adopted** in `configs/hybrid-claude.yaml`. Not an API run |
| 11 | Reviewer may overwrite a value that passed every check only at confidence 0.9 or above (`pipeline.review_override_confidence`), Haiku as the hand-off reviewer | 0.872 | 41 / 47 | Kept two correct dates of birth that Haiku misread (critical 0.889 to 0.944) but also blocked its correct, less confident fixes (F1 0.936 to 0.872). No change for Opus or Sonnet. **Shipped off**; worth revisiting with a live weaker model |
| 12 | Review cascade: Haiku reviews the flagged crops; an escalation agent re-reads every answer Haiku gave below 0.9 confidence with a stronger model, shown the original OCR value rather than Haiku's answer (`vlm.escalate_model`, `configs/handoff-cascade.yaml`) | 0.979 | 46 / 47 | Chosen from Haiku's and Opus's answers to the same 30 review crops: Haiku's 3 mistakes were all dates at confidence 0.85 or below, so escalating below 0.9 fixes all of them. Run end to end: critical fields 0.889 to 1.000, 8 crops re-read. With Sonnet as the second opinion (costs as measured then; rows 15 and 16 changed them, see the table below) ≈ $9.20 per 1,000 forms against ≈ $16.10 for Sonnet alone and ≈ $35 for Opus alone, same accuracy; with Opus ≈ $19.80. **Adopted** in `configs/hybrid-cascade.yaml`. Hand-off answers, not API calls; one document, and the threshold was picked on it |
| 13 | Cross-check agent (`ocr.cross_check`): a second OCR read of each handwritten answer, from its own 300-dpi crop, normalised like the first; where they disagree the field is flagged for review (`scripts/ocr_agreement.py` measures it) | 0.870 | 40 / 47 | Values unchanged; the second read disagrees on all 7 wrong fields, including three read at confidence 0.88-0.96 (`Bxidge`, `trusfee`, the school), and on 13 of 28 right ones (19 before normalising it). Offline: mistakes flagged 4/7 to **7/7, no silent errors**; fields needing no human 78% to 50%; about 45s more cold OCR (crops read in parallel within the OCR budget). **Adopted** as `configs/offline-crosscheck.yaml` and in the cascade profiles. Used to pick values instead (rows 3-6) the same second read did not help |
| 14 | Cascade (row 12) with the cross-check (row 13): the disagreeing fields go to Haiku too, Sonnet re-reads Haiku's answers below 0.9 | **1.000** | **47 / 47** | No silent errors; 81% of fields need no human; ≈ $14.50 per 1,000 forms (30 crops to Haiku, 15 to Sonnet; ≈ $11.60 and 83% after row 15), against ≈ $184 for the only other 1.000 pipeline (Opus reads every page). A disagreement flag is cleared once a model has read the field, so it does not count against straight-through. **Adopted** in `configs/hybrid-cascade.yaml`. Hand-off answers, not API calls; one scanned form; thresholds picked on it |
| 15 | Review every flagged field in one round, in requests of at most 20 crops, instead of 20 per round (more waited for the next round, and with the default of one round were never reviewed) | **1.000** | **47 / 47** | Same answers on every review row; the cascade now sends its unsure answers to the escalation agent in one request instead of two, so the cascade with the cross-check costs ≈ $11.60 per 1,000 forms (was ≈ $14.50) and 83% of fields need no human (was 81%). The merged escalation requests were answered by fresh Sonnet and Opus subagents, as before |
| 16 | Never repair a name silently: a repair by the reconciler no longer raises the reading's confidence, and raises a reviewable `NAME_RECONCILED` warning that a confident model reading settles | **1.000** | **47 / 47** | Values unchanged. The two repaired names (the bank account holder, a critical field, and trustee 1's surname) are now checked against the page instead of passing unflagged. Offline, 76% of fields need no human (was 78%). The cascade with the cross-check: ≈ $10.80 per 1,000 forms and 87% need no human (was ≈ $11.60 and 83%); every review row was measured again. The requests whose crops changed were answered by fresh Haiku, Sonnet and Opus subagents |
| 17 | Doubt what a repair guessed, and do not lead the reviewer. A repaired date that reads as more than one valid date gets a reviewable `DATE_AMBIGUOUS`; a field whose only doubt is the cross-check's disagreement is asked blind (its reading is not shown) | **1.000** | **47 / 47** | First try: the flag named the other date, and Haiku read the donor's birth date as exactly that alternative (1980-11-11) at 0.9, so it was not escalated: F1 0.979, critical 0.944, the `cascade` gate failed. A flag now never suggests a value; the 10 answers given to the leading prompts were discarded and asked again of fresh subagents. Then: 1.000, no silent errors, ≈ $9.20 per 1,000 forms. Haiku alone at 0.75 got worse (F1 0.894, 5 errors, 3 of them silent), more reason not to use it unescalated. Hand-off answers are now kept by the question (the fields, pages and prompt template), not the exact pixels and wording |
| 18 | Show a reviewing model no reading but the one it is asked about. Flags reach it as each code and a fixed meaning (`core.records.MEANING`), never as the issue's message, which may quote the cross-check's second read or a name before its repair; the run report keeps the messages. A recorded answer is kept under what the model was shown (each field's value or "blind", and its codes), so every review answer was asked again of fresh subagents | **1.000** | **47 / 47** | Still 1.000 with no silent errors, at ≈ $7.70 per 1,000 forms (Haiku surer with the cross-check, so 7 crops to Sonnet instead of 10). The models settle fewer doubts unled: 77% of fields end unflagged, against 87% when flags quoted readings. Without the cross-check the cascade is 0.979 at ≈ $9.90 |
| 19 | Two fixes from review. A recorded answer is kept under the document it is about too (the PDF's hash): before, another PDF of this form could be given this one's answers. And a field is asked blind when the cross-check is its only doubt about what is written, low confidence aside (at the 0.9 threshold most such fields are also low-confidence, so the rule rarely fired) | **1.000** | **47 / 47** | The kept answers moved to the new keys with no answer claimed by two documents and every figure unchanged. The blind rule changed one question (the cascade's first Haiku request: 13 fields blind instead of 5), asked again of fresh Haiku and Sonnet subagents: still 1.000 with no silent errors, now 85% of fields unflagged at ≈ $9.10 per 1,000 forms |
| 20 | The form's own issue codes get a meaning too (`FormContract.meanings`). Until now a review request showed a form code with its lower-cased name as its meaning (`NINO_PREFIX_NOT_ISSUED: nino_prefix_not_issued`); the recorded requests behind the figures above show that text | **1.000** | **47 / 47** | Not asked again: a kept answer is keyed by the codes a field was flagged with, not by their wording, so the recorded answers replay as before and every figure is unchanged. The requests are a few tokens longer, so the estimated input tokens rise slightly (14 per hybrid run, 23 for the cascade) with the same estimated cost to the cent |
| 21 | The cascade with the cross-check (row 14) run live against the Anthropic API, once, on 2026-11-21 (`configs/hybrid-cascade.yaml`, a clean clone of commit c44a9e6; its record was replaced by experiment 26's runs) | **1.000** | **47 / 47** | Same accuracy as the stand-in answers: no silent errors, critical fields 1.000, the digital form 1.000 with no model calls. The same requests as the stand-in run (2 to Haiku 5.5, 1 to Sonnet 5.5). 77% of fields unflagged (85% with the stand-ins). $0.0265 a form, $26.50 per 1,000: 2.9 times the hand-off estimate, because live output includes adaptive thinking (Sonnet's output alone ≈ $0.0234). 304 s with a cold OCR cache. One run on one scan: not a distribution |
| 22 | Held-out re-fills (`evals/heldout.yaml`): the scan re-written three times with unseen values in a handwriting font | 0.891-0.979 | 41-46 / 47 | Offline: 3, 1 and 2 silent errors; with the cross-check 0, 0 and 1. The misses are font misreads (Ink Free's `@` as `a`, `9` as `Q`, `88` as `Bb`), not layout. Gates held at these figures |
| 23 | Gates as product bars, documents tiered, one OCR text for every platform (no extraction changed) | 0.870 | 40 / 47 | Every extracted value and every field-level figure unchanged; the kept stand-in answers replay. Gates loosened to bars with headroom (above), regressions caught field by field by the baselines. A document needs a person only for a blocking issue: every bundled case still does (an unsigned signature block on the scan and its re-fills, NI numbers HMRC never issued on the scan and the digital form, low-confidence readings), so the column has not moved; on these forms that is the right answer. Flag precision is now 0.0 instead of empty where every flag was a false alarm: the digital form in every run, and the scan in its 1.000 runs (the stand-in cascade, Opus and Sonnet `vlm`) |
| 24 | Never repair identity data silently, nor guess at a real value. A repaired name, email or address raises `VALUE_REPAIRED` (a warning for a person, not sent to a model, so no model's question changed); a well-formed email domain is never changed (`mail.com`, `live.co.za`), only one that cannot be real (a bracket or digit in it, no top-level domain); a street suffix only when one look-alike letter apart (`streer`, never `Drove` to `Grove`); nothing repaired in a PDF's text layer. Dates: months by name, two-digit years in the past, three- and five-digit years refused | 0.870 | 40 / 47 | Every value and every kept hand-off answer unchanged. Offline on the scan, one more field is flagged (the trustee's repaired address, which is right; the repaired email was flagged already): fields not flagged 71.7% to 69.6%, flag precision 0.286 to 0.267, silent errors still 3. The cross-check, cascade and held-out figures are unchanged (those fields were flagged already) |
| 25 | A repair to any identifier is flagged too: an NI number, sort code, account number, postcode or date, or any of the form's critical fields, raises `VALUE_REPAIRED` (still a warning for a person, not sent to a model). A postcode is repaired only when one or two look-alike characters are swapped (`12345` is no longer made into `I2 3AS`). An unreadable date keeps what was written instead of a reassembled one. Critical fields are declared once, by the form. Gates gain a least share of fields not flagged | 0.870 | 40 / 47 | Every value, every field's status and every kept hand-off answer unchanged; no model's question changed. More repaired fields are flagged offline. Scan: not flagged 69.6% to 67.4%, flag precision 0.267 to 0.250. Held-out (rules): patel 85.1% to 78.7% (flag precision 0.429 to 0.300), okafor 91.5% to 89.4%, murphy 82.6% to 80.4% (0.444 to 0.400). Silent errors unchanged everywhere; the cross-check, model and cascade runs are unchanged (those fields were flagged already) |
| 26 | Every route and model live, three times each (2026-11-22): a model reads every page (Haiku, Sonnet, Opus); one model checks the flagged fields with the cross-check (Haiku, Sonnet, Opus); the cascade with the cross-check (Haiku to Sonnet, Haiku to Opus). Each model at its own default effort and thinking, response cache off; runs kept in `evals/reports/live-*` | 0.979-**1.000** | 46-**47** / 47 | The first page-reading runs found a bug the fake clients never could: the API refused three of four section requests, because the structured-output schema put an enum beside a type list (`Enum value 'Dr' does not match declared type`) and had more than 16 nullable fields in a section (23 for a trustee). Fixed by writing blank text as "" (read back as blank), with a test of every section against both limits; the stand-in answers still replay. Then: three setups got every field and every critical field right with no silent error in all three runs, the cheapest the Haiku to Opus cascade at $53 per 1,000 forms (Opus checking the flagged fields $94, Sonnet reading every page $121). The Haiku to Sonnet cascade ($26) never let a mistake through unflagged but got a critical field wrong in one run of three. Haiku reading every page: every critical field right, $7, but one silent error in one run. Every model route took 25-43 s a form. The 24 runs cost $2.01 |
| 27 | Three changes for critical fields and shipped defaults. A critical identifier with a look-alike glyph among the other kind (`URN-KLMN-9O7132`: an O among digits) raises `GLYPH_AMBIGUOUS`, a warning for a person that is not sent to a model; the offline gate holds no silent error in a critical field (`max_silent_critical: 0`). The test form's email domain `example.com` left the default known domains for the hand-off profiles (`normalization.extra_email_domains`). The synthesiser leaves out a value either contract layer refuses (the JSON Schema or the form's typed model; before, only the schema), so every output passes `agx validate` | **0.879** | 40 / 47 | Every kept hand-off answer replays; the model and cascade runs are unchanged. On the scan the trustee's email is now read as `tan.doe@examle.(om` (no known domain is close), which the typed model refuses: it is left out (quarantined, flagged), where `tan.doe@example.com` was emitted wrong. Held-out patel's 8-character NI number `JK54321D` is quarantined too (flagged before and after). Wrong to missing raises precision: scan F1 0.870 to 0.879, precision 0.889 to 0.909; patel F1 0.891 to 0.901, precision 0.911 to 0.932, offline and with the cross-check; recall, critical accuracy, silent errors and fields not flagged unchanged. Held-out okafor: its wrong reference number is now flagged, silent errors 1 to 0, fields not flagged 89.4% to 87.2%, flag precision 0.0 to 0.167 |
| 28 | The default review threshold is 0.9, as the review profiles have had since experiment 10, not 0.75: a reading below it is flagged offline (and sent for review in hybrid). Every hand-off profile sets its own, so no model's question and no review queue changed | **0.879** | 40 / 47 | The hand-off, model and cascade runs are identical. Offline, more fields are flagged and fewer errors are silent. Scan: silent errors 3 to 1 (only `Janedoetrusfee` is left), fields not flagged 67.4% to 43.5%, flag precision 0.250 to 0.222. With the cross-check: fields not flagged 47.8% to 32.6%, still no silent error. Held-out (offline): patel's silent errors 3 to 2, fields not flagged 78.7%, 87.2% and 80.4% to 68.1%, 80.9% and 69.6%; with the cross-check 46.8%, 51.1% and 37.0% to 42.6%, 44.7% and 32.6%. F1 and critical accuracy unchanged. The `min_not_flagged` bars were lowered to sit below the new figures (scan 0.35 and 0.25, held-out 0.55 and 0.25) |
| 29 | Every route and model live again, ten times each as one combined run per setup (`agx eval --repeat 10`, 2026-11-23, cache off, each repeat gated on its own); the page-reading route now asks each section's confidence | 0.972-**1.000** (averages) | - | Four setups got every field and every critical field right with no silent error in all ten runs: the Haiku to Opus cascade ($56 per 1,000 forms, $40-71 across runs), Opus checking the flagged fields ($80), Sonnet ($123) and Opus ($249) reading every page. The Haiku to Sonnet cascade ($24) had no silent error in ten runs but a critical field wrong (flagged) in one; Sonnet checking the flagged fields let one non-critical mistake through unflagged in seven runs of ten; Haiku alone got a critical field wrong in two (every page) or seven (flagged fields) runs of ten. A model's own section confidence swings widely (Opus left 6-55% of fields unflagged across ten runs) while the cross-check routes stay at 79-85%. The 80 runs cost $6.60; they replace the 24 three-run records of experiment 26 in `evals/reports/` |
| 30 | A value a model read without saying how sure it was raises `CONFIDENCE_MISSING`: the fixed confidence such a value gets (0.9) is the review threshold, so it was never flagged. A warning for a person, not sent to a model and not part of any model's question; BAML's section functions now return a confidence too | 0.879 | 40 / 47 | Every value, every field's status and every kept hand-off answer's key unchanged; the offline, hybrid and cascade runs identical. The stand-in `vlm` runs (whose recorded answers give no confidence) now flag every field they read: fields not flagged 91.5% to 0% on the scan (Haiku 91.3% to 0%) and 84.2% to 0% on the digital form; F1, critical fields and silent errors unchanged (Haiku's one silent error is a field it left out, which no flag reaches). The live runs, which give a confidence, are not affected |

## Pixel heuristics, measured

Strike-through scores on the title lines are the pen-ink share away from printed glyphs, measured
while prototyping with the default `marks.*` settings. The lowest score is the kept option.

| Line | Dr | Mr | Mrs | Miss | Ms | Other | Kept |
|---|---|---|---|---|---|---|---|
| Donor | .027 | **.008** | .015 | .019 | .017 | .016 | Mr |
| Trustee 1 | .006 | .006 | .009 | **.000** | .005 | .011 | Miss |
| Beneficiary | .007 | .004 | .011 | .008 | **.000** | .011 | Ms |
| Blank (trustee 2) | .009 | .000 | .000 | .000 | .006 | .000 | none (no strikes) |

The donor margin is the narrowest (ratio about 0.5), so that reading gets a lower confidence and
is the first candidate for VLM review in hybrid mode.

## The results ladder, step by step

The README's results table adds one agent or model per step. Haiku, Sonnet and Opus there are
stand-ins (Claude Code subagents answering through the hand-off provider), except the one
live run. This is the same ladder as a
chart, and what each step showed.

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
    Cascade: [0.35, 0.86]
    Cascade with cross-check: [0.34, 0.97]
    Sonnet reviews: [0.42, 0.82]
    Opus reviews: [0.53, 0.86]
    Opus reads everything: [0.76, 0.97]
```

Cost runs on a log scale from $0 to about $200 per 1,000 forms; accuracy is F1 from 0.85 to
1.0, with 1.000 drawn at 0.97 so its points stay inside the chart.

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
  and 85% of fields are not flagged, at about 20 times less than the only other 100% pipeline.
* **Time.** A cold run of the scan is OCR-bound: about 90s for the page OCR and 45s for the
  cross-check's re-reads on this 8-core laptop (cached runs take about a second). Model calls
  add their own latency, which the hand-off runs cannot measure.

## Offline misses and what did not help

Remaining misses for the offline strategy on the scan (all handwriting):

| Field | Expected | Got |
|---|---|---|
| Donor forenames | John | (not detected) |
| Beneficiary date of birth | 2015-01-01 | quarantined: OCR read `1/2015` |
| Beneficiary email | j.doe@example.com | t.doe@example.com |
| Beneficiary address | 678 Bridge Street | 678 Bxidge Street |
| Trustee email | jane.doe@example.com | quarantined: OCR read `tan.doe@examle.(om` (`example.com` is not a known domain by default) |
| Username | Janedoetrustee | Janedoetrusfee |
| First school | St. Paul Primary School, Liverpool | S+.pauipoimary School,liverpo |

Four of the seven are flagged for review (the invalid date, the two low-confidence emails and
the missing forename). The other three (`Bxidge`, `trusfee`, the school name) look plausible to
every format and business-rule check. The cross-check agent catches them: a second OCR read of
each answer disagrees with the first on all six that have a value (the missing forename has
nothing to re-read and is flagged as missing), so with `ocr.cross_check` every mistake is
flagged (`configs/offline-crosscheck.yaml`; experiment 13).

**What I tried that did not help** (each is a row of the experiment log above):

* A second, 300-dpi OCR pass over each answer box, used to *pick* the value, in four
  variants (experiment 6). The best scored F1 0.839 against 0.860 without it, so it was
  removed (the code is in the history before this change). Used to *doubt* the value
  instead, the same second read is the cross-check agent, which flags every mistake
  (experiment 13).
* RapidOCR at its default detection size. It fixed three fields and broke three others, with
  no net gain.

## Model results with hand-off answers

The model answers below were written by Claude Code subagents through the `handoff`
provider, not by the Anthropic API. The provider writes each model request (system prompt,
task prompt, JSON schema and PNG images) to a folder and reads back an `answer.json` written by
someone else; here one fresh subagent per request, running Opus, Sonnet or Haiku, each told to
read only its own request folder. Requests are keyed by model, so each model answered every
request itself. What the experiments found, in short: the review threshold matters more than
the model for strong models (0.9, not 0.75); a cascade keeps the accuracy for less; what the
model is told steers what it reads (experiments 17-19), so a model is shown each flag's code
and meaning only, never another reading; and a weak reviewer can make the output worse by
overwriting right answers.

Scanned form (47 fields; every run also scored 1.000 on the small digital form):

| Model | Pipeline | F1 | Critical fields | Silent errors | Requests | Est. cost, both forms | Est. per 1,000 scanned forms |
|---|---|---|---|---|---|---|---|
| Opus stand-in | `vlm`: reads every section | **1.000** | 1.000 | 0 | 9 (16 page images) | ≈ $0.22 | ≈ $184 |
| Sonnet stand-in | `vlm` | **1.000** | 1.000 | 0 | 9 | ≈ $0.11 | ≈ $92 |
| Haiku stand-in | `vlm` | 0.989 | 1.000 | 1 | 9 | ≈ $0.006 | ≈ $4.60 |
| Opus stand-in | `hybrid`, review threshold 0.9 | 0.979 | 1.000 | 1 | 2 (24 crops) | ≈ $0.037 | ≈ $36.80 |
| Sonnet stand-in | `hybrid`, threshold 0.9 | 0.979 | 1.000 | 1 | 2 | ≈ $0.017 | ≈ $17.30 |
| Haiku stand-in | `hybrid`, threshold 0.9 | 0.936 | **0.889** | 1 | 2 | ≈ $0.001 | ≈ $1.00 |
| **Haiku stand-in, unsure answers to a Sonnet stand-in** | `hybrid` cascade, threshold 0.9, escalate below 0.9 | 0.979 | 1.000 | 1 | 3 (24 + 11 crops) | ≈ $0.010 | **≈ $9.90** |
| Haiku stand-in, unsure answers to an Opus stand-in | `hybrid` cascade, same thresholds | 0.979 | 1.000 | 1 | 3 | ≈ $0.022 | ≈ $22.10 |
| **Haiku stand-in, unsure to a Sonnet stand-in, + cross-check** | `hybrid` cascade with `ocr.cross_check` | **1.000** | **1.000** | **0** | 3 (30 + 10 crops) | ≈ $0.009 | **≈ $9.10** |
| **Haiku 5.5, unsure to Sonnet 5.5, + cross-check: live API, one run** | the same (`hybrid-cascade.yaml`) | **1.000** | **1.000** | **0** | 3 | $0.0265 measured | **$26.50** |
| Opus or Sonnet stand-in | `hybrid`, threshold 0.75 | 0.936 | 1.000 | 3 | 1 (11 crops) | ≈ $0.008-0.018 | ≈ $8-18 |
| Haiku stand-in | `hybrid`, threshold 0.75 | 0.894 | 0.889 | 3 | 1 | < $0.001 | ≈ $0.50 |
| none | `rules` (offline) | 0.879 | 0.889 | 1 | 0 | $0 | $0 |

**The `vlm` rows' review load is not measured.** In these runs a value a model read from
whole pages got a fixed confidence of 0.9 (`VLM_DEFAULT_CONFIDENCE` in `core/confidence.py`)
and no box, so whether it was flagged, and so the "fields not flagged" figure, depended on
that constant, not on the model. Each section request's schema now also asks for one
confidence for the section (`agents/vlm_extractor.py`, at most 0.95). The schema is not part
of a recorded answer's key, so the kept stand-in answers, which give none, still replay with
the fixed 0.9; what a live model's confidence does to the review load is not yet measured.
Because that fixed 0.9 is the review threshold itself, a value read without a confidence was
never flagged by it; every such value now raises `CONFIDENCE_MISSING`, a warning for a person
(not sent to a model, and never part of a model's question), so the stand-in `vlm` runs now
leave no field unflagged (experiment 30). Their F1, critical fields and silent errors are
unchanged, and so is every recorded answer's key.

**Costs are estimates.** The hand-off provider counts what each request would send and receive:
about one token per 750 image pixels plus about four characters per token of prompt, schema
and answer. It prices them at each model's API rate ($4 / $20, $2 / $10 and $0.10 / $0.50 per
million input / output tokens for Opus 5.5, Sonnet 5.5 and Haiku 5.5). Thinking tokens cannot
be known without the API and are not included, so these are lower bounds, and not tight ones:
the first live cascade run cost $26.50 per 1,000 forms against its $9.10 estimate, 2.9 times,
almost all of it Sonnet's output (thinking included); three later runs averaged $26
(experiment 26). The measured figures for every route are in the README's model comparison. The app marks estimates with "≈".

Treat the scores as a check that the vision pipelines work, not as model scores:

* **They are not API calls.** The answers came from subagents in this coding session (Claude
  Code's `opus`, `sonnet` and `haiku`), not from the Anthropic API, so the prompts, image sizes
  and structured-output settings were not exercised as the API would apply them.
* **Two cases, one run each.** The 0.9 threshold was chosen on the form it is scored on, and a
  single run per model says nothing about run-to-run variance.

What the runs did show:

* **The review threshold matters more than the model, for strong models.** At 0.75, two OCR
  misreads (`678 Bxidge Street`, `S+.pauipoimary School`) had confidence 0.87 to 0.89, just
  above the threshold, so they were never reviewed. At 0.9 they are, and Opus and Sonnet fix
  both. `configs/hybrid-claude.yaml` now uses 0.9. The one miss left, the username
  `Janedoetrusfee`, was read at 0.96; only a plausibility check would catch it.
* **Sonnet matched Opus everywhere at about half the cost.** The single-model profiles
  (`hybrid-claude.yaml`, `vlm-claude.yaml`) still name Opus, the safer choice before a live run;
  `--set vlm.model=claude-sonnet-5-5` halves their cost on this evidence.
* **A cascade keeps that accuracy for less.** Haiku's review mistakes were all dates it read
  with confidence 0.85 or less, while its right answers were mostly at 0.9 or more. So Haiku
  reviews every flagged crop, and an escalation agent re-reads only its answers below 0.9
  with Sonnet (11 of 24 crops here). Same F1 and critical-field accuracy as Sonnet or Opus
  reviewing everything, at about $9.90 per 1,000 forms against $17 and $37
  (`configs/hybrid-cascade.yaml`; `configs/handoff-cascade.yaml` for the hand-off runs). With
  Opus as the second opinion it costs about $22.10. One document, and the 0.9 escalation point
  was chosen on it, so treat the saving as a direction to confirm live (experiment 12).
* **A weak reviewer can make the output worse.** Haiku as the reviewer misread two
  correct dates of birth (1/1 as 11/1) and overwrote them, so critical-field accuracy fell to
  0.889. As the sole reader it did well (one blank title), which suggests crops are harder
  than full pages for it. A guard that only lets the reviewer overwrite a value that passed
  every check at confidence 0.9 or above protected those dates, but also blocked Haiku's correct
  fixes, so F1 fell to 0.872. It ships off (`pipeline.review_override_confidence: 0`;
  experiment 11).
