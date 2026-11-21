/** The words for the run figures, written once: both run tables (runColumns, caseColumns), the
 *  Summary tiles and the Case by case tab read them from here, so their help never drifts apart. */

/** What F1 means, wherever a page explains it. */
export const F1_MEANS =
  "F1 balances precision (share of extracted values that are right) and recall (share of the form's values extracted correctly).";

/** The run list's quality dot (runColumns `band`). */
export const SCALE_NOTE =
  "Dot: one quality scale for every mode (98% and above green, 95-98% grey, 90-95% amber, below 90% red), so runs from different modes compare. Pass or fail is the gate column.";

/** What each figure means, wherever it is shown. */
export const TIPS = {
  critical:
    "Share of the fields matching the dataset's critical-field patterns that are exactly right: the fields where a mistake costs most.",
  notFlagged:
    "Share of the extracted fields with no error, warning or low-confidence flag: fields a person need not look at. A document with any flagged field still needs a person (Needs a person).",
  needsPerson:
    "Whether the document still has a field a check sent for review, so a person must look at it before it is used. Over several cases: how many documents.",
  flagged: "Of the values that are wrong or missing, how many the review queue flags for a person.",
  silent: "Wrong or missing values that no check flagged, so they would reach the output unseen.",
  time: "Wall time to extract every case in the run, added up. Scanned pages are mostly OCR time.",
  cost: "Model (API) cost of the run at list prices. The offline pipeline costs nothing.",
  estimated:
    "≈ marks an estimate from the tokens the requests would use through the API, at the model's list price (thinking tokens not included), rather than billed usage.",
};
