// @vitest-environment node
import { describe, expect, it } from "vitest";

import { makeDatasetInfo, makeMeta, makeProfile } from "@/test/fixtures";

import { defaultDataset, profileOf } from "./metaLookups";

describe("lookups", () => {
  it("starts on the server's default dataset, else the first, else none", () => {
    const a = makeDatasetInfo({ file: "a.yaml", default: false });
    const b = makeDatasetInfo({ file: "b.yaml", default: true });
    expect(defaultDataset([a, b])).toBe("b.yaml");
    expect(defaultDataset([a])).toBe("a.yaml");
    expect(defaultDataset([])).toBeNull();
    expect(defaultDataset(null)).toBeNull();
  });

  it("finds a profile by its file", () => {
    const meta = makeMeta({ profiles: [makeProfile({ file: "x.yaml", name: "X" })] });
    expect(profileOf(meta, "x.yaml")?.name).toBe("X");
    expect(profileOf(meta, "gone.yaml")).toBeUndefined();
    expect(profileOf(meta, null)).toBeUndefined();
  });
});
