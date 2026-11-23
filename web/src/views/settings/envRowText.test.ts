import { describe, expect, it } from "vitest";

import { envPlaceholder, envTag } from "./envRowText";

describe("envTag", () => {
  it("says changed or default for a folder or file, set or not set for anything else", () => {
    expect(envTag({ kind: "dir", set: true })).toEqual({ label: "changed", tone: "good" });
    expect(envTag({ kind: "file", set: false })).toEqual({ label: "default", tone: "neutral" });
    expect(envTag({ set: true })).toEqual({ label: "set", tone: "good" });
    expect(envTag({ set: false })).toEqual({ label: "not set", tone: "neutral" });
  });
});

describe("envPlaceholder", () => {
  it("shows a path's default, else what typing does, a secret asking for a key", () => {
    expect(envPlaceholder({ kind: "dir", default: "evals", set: true, secret: false })).toBe("Default: evals");
    expect(envPlaceholder({ set: true, secret: true })).toBe("Paste a new value to replace it");
    expect(envPlaceholder({ set: false, secret: true })).toBe("Paste key");
    expect(envPlaceholder({ set: false, secret: false })).toBe("Value");
  });
});
