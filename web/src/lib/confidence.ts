/** Confidence bands: `high` and above is trusted, below `mid` is weak; the pipeline's review threshold scale. */
export const CONFIDENCE = { high: 0.9, mid: 0.75 } as const;

export const confidenceBand = (c: number): "high" | "mid" | "low" =>
  c >= CONFIDENCE.high ? "high" : c >= CONFIDENCE.mid ? "mid" : "low";
