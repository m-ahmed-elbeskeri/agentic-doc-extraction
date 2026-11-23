/** Run-figure wording in one place, so the run tables, Summary tiles and Case by case help never drift apart. */

export const F1_MEANS =
  "F1 balances precision (share of extracted values that are right) and recall (share of the form's values extracted correctly).";

/** The run list's quality dot (runColumns `band`). */
export const SCALE_NOTE =
  "Dot: one quality scale for every mode (98% and above green, 95-98% grey, 90-95% amber, below 90% red), so runs from different modes compare. Pass or fail is the gate column.";

export const TIPS = {
  critical:
    "Share of the fields matching the dataset's critical-field patterns that are exactly right: the fields where a mistake costs most.",
  allCriticalRight:
    "When each document was run several times, the line under the figure counts the runs that got every critical field right (a model can read a form differently each time).",
  notFlagged:
    "Share of the extracted fields with no error, warning or low-confidence flag: fields a person need not look at. A dataset can set a least share for each case (not flagged ≥ …); the case fails its gate below it, as it does on F1.",
  needsPerson:
    "Whether a blocking issue is left, so a person must look at the document before it is used. Advisory issues (worth a note, such as a name that looks unusual) do not count. Over several cases: how many documents.",
  flagged: "Of the values that are wrong or missing, how many the review queue flags for a person.",
  silent:
    'Wrong or missing values that no check flagged, so they would reach the output unseen. Those in critical fields are counted apart ("1 critical"), and a dataset can allow none of them (silent critical ≤ 0).',
  time: "Wall time to extract every case in the run, added up. Scanned pages are mostly OCR time.",
  cost: "Model (API) cost of the run at list prices. The offline pipeline costs nothing.",
  perPass:
    "When each document was run several times, this is one run over the dataset (each document's average), so runs compare whatever their count; the line under it is every run together (“$0.56 for 10 runs”).",
  estimated:
    "≈ marks an estimate from the tokens the requests would use through the API, at the model's list price (thinking tokens not included), rather than billed usage.",
};

/** The line under a per-pass time or cost: every run together ("$0.56 for 10 runs"), for a run made
 *  more than once; null otherwise, or when the total was not recorded. */
export const allRunsLine = (total: string | null, repeats: number | undefined): string | null =>
  total !== null && (repeats ?? 1) > 1 ? `${total} for ${repeats} runs` : null;
