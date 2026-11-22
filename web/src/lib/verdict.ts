/** A run's or case's verdict on its gates, in words and as a tag's tone. */

/** The tones a tag comes in: each but neutral has its `tag-<tone>` class in styles/status.css. */
export const TAG_TONES = ["neutral", "good", "bad", "warn"] as const;
export type TagTone = (typeof TAG_TONES)[number];

/** Whether a run or case met its gates, in a word. */
export const passWord = (passed: boolean): string => (passed ? "passes" : "fails");

/** A run's verdict. "not gated": a case had no gate to hold it to, so the run neither passes nor
 *  fails (the eval exits 1). Runs saved before `gated` was kept were gated. */
export type Verdict = "passes" | "fails" | "not gated";

export const verdictOf = (run: { passed: boolean; gated?: boolean }): Verdict =>
  run.passed ? "passes" : run.gated === false ? "not gated" : "fails";

export const verdictTone = (v: Verdict): TagTone => (v === "passes" ? "good" : v === "fails" ? "bad" : "warn");
