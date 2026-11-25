/** Each tone but neutral has a `tag-<tone>` class in styles/status.css. */
export const TAG_TONES = ["neutral", "good", "bad", "warn"] as const;
export type TagTone = (typeof TAG_TONES)[number];

export const passWord = (passed: boolean): string => (passed ? "passes" : "fails");

/** "not gated": a case had no gate, so neither pass nor fail (eval exits 1). Runs older than `gated` were gated. */
export type Verdict = "passes" | "fails" | "not gated";

export const verdictOf = (run: { passed: boolean; gated?: boolean }): Verdict =>
  run.passed ? "passes" : run.gated === false ? "not gated" : "fails";

export const verdictTone = (v: Verdict): TagTone => (v === "passes" ? "good" : v === "fails" ? "bad" : "warn");
