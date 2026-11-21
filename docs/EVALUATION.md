# Evaluation

## Golden dataset

| Case | Document | Labelled fields | Notes |
|---|---|---|---|
| `full-scanned-form` | `DataExtraction.pdf`: 8 scanned pages, handwritten | 47 | The primary deliverable |
| `small-digital-form` | `DataExtractionSmallForTest.pdf`: 1 digital page | 19 | Text layer; a smoke test |

Labels were made by hand from 220-dpi crops of each page. Fields where a reasonable labeller
could disagree have their evidence recorded in
[`DataExtraction.annotations.yaml`](../evals/golden/DataExtraction.annotations.yaml), for
example which title options are struck through, why `N1324567A` is `NI324567A`, and why the
consents are `true`. The labels follow the conventions in [DESIGN.md](DESIGN.md#output-conventions-assumptions);
in particular, values are recorded as written.

## Scoring

1. Both documents are flattened to leaf paths (`trustee_details[0].surname`). `null` and an
   absent key are treated as equal.
2. Each path is compared with a type-aware matcher:
   * dates and booleans: exact;
   * NINO, postcode, sort code, account and phone numbers: alphanumerics only;
   * country names: aliases (`UK` equals `United Kingdom`);
   * other text: case- and whitespace-insensitive.
3. Each field is scored `correct`, `wrong`, `missing` or `unexpected`.
4. The metrics are:
   * precision: correct / predicted;
   * recall: correct / expected;
   * F1;
   * critical-field accuracy, over the identity, bank and consent patterns in `suite.yaml`;
   * mean character similarity, which shows how close the wrong values are.

## Operational metrics

Accuracy alone does not say whether the tool is usable. Every case also records
([`metrics.py`](../src/agentic_extractor/metrics.py)):

| Metric | Meaning |
|---|---|
| Time, time per page, slowest agent | Wall-clock latency of the run |
| Model calls, tokens, cost (USD) | From `vlm.price_*_per_mtok`; cached responses cost nothing; "unpriced" when no price is set |
| Straight-through rate | Share of extracted fields with no error, warning or low-confidence flag: what a reviewer can skip |
| Errors flagged | Of the wrong, missing or unexpected fields, how many the review queue flags |
| Flag precision | Of the flagged fields, how many are actually wrong |
| Silent errors | Wrong values no check flags. These are the dangerous ones: nobody is asked to look |
| Auto-accept accuracy | Accuracy of the fields that would be accepted without review |

On the scanned form, the offline strategy flags 4 of its 7 errors. The 3 silent errors are
`Bxidge`, `Janedoetrusfee` and the garbled school name, which all look plausible to every check.

## Gates in CI

* **Per case and per strategy**: minimum F1, minimum critical-field accuracy, and schema
  validity. The offline gate on the scan is F1 >= 0.85 and critical-field accuracy >= 0.85.
* **Regression**: `evals/baselines/rules.json` holds the last accepted run. A field that was
  correct there and is not now fails the build, even if the aggregate F1 still clears its gate.
  Accept an intentional change with `make baseline`.

## Results (offline `rules` strategy)

| Case | F1 | Precision | Recall | Critical | Correct / expected | Schema |
|---|---|---|---|---|---|---|
| full-scanned-form | 0.870 | 0.889 | 0.851 | 0.889 | 40 / 47 | valid |
| small-digital-form | 1.000 | 1.000 | 1.000 | 1.000 | 19 / 19 | valid |

The VLM strategies have no live numbers here. No API key was available in this environment,
so they were tested against fake clients only (request shape, response parsing, the review
loop). Run them with `agx eval --strategy hybrid` or the `LLM eval` workflow.

## Experiment log

Each change was judged by the eval, not by inspection. All rows are the scanned case, on the
offline strategy except rows 10 to 14 (row 13 is offline too).

| # | Change | F1 | Correct | Outcome |
|---|---|---|---|---|
| 1 | First full run: page OCR and template rules | n/a | n/a | Before the harness existed. Inspection showed printed instruction paragraphs leaking into answer zones (postcode garbage, a phantom second trustee) |
| 2 | Answers must fit their column and be under 60 characters; consent row matched by alternatives; `/` read as `1` in sort codes | 0.860 | 40 / 47 | **Kept** |
| 3 | Second OCR pass at 300 dpi over each answer zone, filling blank boxes | 0.672 | 39 / 47 | Crops of empty boxes read fragments of neighbouring print. Reverted |
| 4 | Same as 3, but only fill boxes that contain pen ink | 0.800 | 40 / 47 | Print colour fringing passed the ink gate. Reverted |
| 5 | Re-read only the pen-stroke bounding box | 0.716 | 34 / 47 | Label text still captured. Reverted |
| 6 | Re-read only the answer lines page OCR already found, pick per field by validity, then document vocabulary, then confidence | 0.839 | 39 / 47 | Fixed nothing new, scrambled one address. **Shipped disabled** (`ocr.reread_regions: false`) |
| 7 | RapidOCR default detection size (2000 instead of 2400) | 0.830 | 39 / 47 | Fixed `John`, `Bridge` and the beneficiary DOB but broke three others. Not adopted, but suggests per-field OCR ensembling (see README, What I would do next) |
| 8 | Quarantine values that still violate the schema | **0.870** | 40 / 47 | **Kept**: output always schema-valid; precision up because an invalid date is no longer emitted |
| 9 | Render pages at 300 dpi instead of 200 (`configs/offline-300dpi.yaml`) | 0.860 | 40 / 47 | Slower (251s of cold OCR, against 1-2 minutes at 200 dpi) and one more silent error (4 against 3). Not adopted; kept as a profile to compare in the app |
| 10 | `hybrid` review threshold 0.75 to 0.9, model answers from Claude Code subagents through the `handoff` provider (see README) | 0.979 | 46 / 47 | At 0.75 the hybrid run scored 0.936: two misreads at confidence 0.87-0.89 were never sent for review. **Adopted** in `configs/hybrid-claude.yaml`. Not an API run, and the labeller and reader are both Claude |
| 11 | Reviewer may overwrite a value that passed every check only at confidence 0.9 or above (`pipeline.review_override_confidence`), Haiku as the hand-off reviewer | 0.872 | 41 / 47 | Kept two correct dates of birth that Haiku misread (critical 0.889 to 0.944) but also blocked its correct, less confident fixes (F1 0.936 to 0.872). No change for Opus or Sonnet. **Shipped off**; worth revisiting with a live weaker model |
| 12 | Review cascade: Haiku reviews the flagged crops; an escalation agent re-reads every answer Haiku gave below 0.9 confidence with a stronger model, shown the original OCR value rather than Haiku's answer (`vlm.escalate_model`, `configs/handoff-cascade.yaml`) | 0.979 | 46 / 47 | Chosen from Haiku's and Opus's answers to the same 30 review crops: Haiku's 3 mistakes were all dates at confidence 0.85 or below, so escalating below 0.9 fixes all of them. Run end to end: critical fields 0.889 to 1.000, 8 crops re-read. With Sonnet as the second opinion ≈ $9.20 per 1,000 forms against ≈ $16.10 for Sonnet alone and ≈ $35 for Opus alone, same accuracy; with Opus ≈ $19.80. **Adopted** in `configs/hybrid-cascade.yaml`. Hand-off answers, not API calls; one document, and the threshold was picked on it |
| 13 | Cross-check agent (`ocr.cross_check`): a second OCR read of each handwritten answer, from its own 300-dpi crop, normalised like the first; where they disagree the field is flagged for review (`scripts/ocr_agreement.py` measures it) | 0.870 | 40 / 47 | Values unchanged; the second read disagrees on all 7 wrong fields, including three read at confidence 0.88-0.96 (`Bxidge`, `trusfee`, the school), and on 13 of 28 right ones (19 before normalising it). Offline: mistakes flagged 4/7 to **7/7, no silent errors**; fields needing no human 78% to 50%; about 45s more cold OCR (crops read in parallel within the OCR budget). **Adopted** as `configs/offline-crosscheck.yaml` and in the cascade profiles. Used to pick values instead (rows 3-6) the same second read did not help |
| 14 | Cascade (row 12) with the cross-check (row 13): the disagreeing fields go to Haiku too, Sonnet re-reads Haiku's answers below 0.9 | **1.000** | **47 / 47** | No silent errors; 81% of fields need no human; ≈ $14.50 per 1,000 forms (30 crops to Haiku, 15 to Sonnet), against ≈ $184 for the only other 1.000 pipeline (Opus reads every page). A disagreement flag is cleared once a model has read the field, so it does not count against straight-through. **Adopted** in `configs/hybrid-cascade.yaml`. Hand-off answers, not API calls; one scanned form; thresholds picked on it |

## Pixel heuristics, measured

Strike-through scores on the title lines are the pen-ink share away from printed glyphs, measured
while prototyping with the default `vision.*` settings. The lowest score is the kept option.

| Line | Dr | Mr | Mrs | Miss | Ms | Other | Kept |
|---|---|---|---|---|---|---|---|
| Donor | .027 | **.008** | .015 | .019 | .017 | .016 | Mr |
| Trustee 1 | .006 | .006 | .009 | **.000** | .005 | .011 | Miss |
| Beneficiary | .007 | .004 | .011 | .008 | **.000** | .011 | Ms |
| Blank (trustee 2) | .009 | .000 | .000 | .000 | .006 | .000 | none (no strikes) |

The donor margin is the narrowest (ratio about 0.5), so that reading gets a lower confidence and
is the first candidate for VLM review in hybrid mode.
