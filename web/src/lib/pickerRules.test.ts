// @vitest-environment node
import { describe, expect, it } from "vitest";

import type { ProfileInfo, TunableValues } from "../api/types";
import { makeMeta, makeProfile } from "../test/fixtures";
import { profileGroups, profileOrder, shownTunables, withOverride } from "./pickerRules";

const profile = (file: string, strategy: ProfileInfo["strategy"], extra: Partial<ProfileInfo> = {}): ProfileInfo =>
  makeProfile({
    file,
    name: file.replace(".yaml", ""),
    description: "",
    strategy,
    values: { "ocr.dpi": 200, "vlm.model": "m1" },
    ...extra,
  });

const meta = makeMeta({
  profiles: [
    profile("zeta.yaml", "rules"),
    profile("offline.yaml", "rules"),
    profile("hybrid.yaml", "hybrid", { ready: false }),
    profile("tracing-x.yaml", "rules", { tracing: true }),
  ],
  profile_order: ["offline.yaml"],
  tunables: [
    { key: "ocr.dpi", label: "DPI", type: "number", group: "OCR" },
    { key: "vlm.model", label: "Model", type: "text", group: "Model", model_only: true },
  ],
});

describe("picker rules", () => {
  it("lists recommended profiles first, then by name, and keyless ones apart", () => {
    const groups = profileGroups(meta);
    expect(groups.map((g) => g.label)).toEqual(["Offline", "Needs an API key"]);
    expect(groups[0]?.profiles.map((p) => p.file)).toEqual(["offline.yaml", "zeta.yaml"]); // no tracing
    expect(groups[1]?.profiles.map((p) => p.file)).toEqual(["hybrid.yaml"]);
    expect([profile("b.yaml", "rules"), profile("a.yaml", "rules")].sort(profileOrder([]))[0]?.file).toBe("a.yaml");
  });

  it("hides model-only settings for offline profiles", () => {
    expect(shownTunables(meta.tunables, "rules").map((t) => t.key)).toEqual(["ocr.dpi"]);
    expect(shownTunables(meta.tunables, "hybrid")).toHaveLength(2);
  });

  it("drops an override equal to the profile's value, or empty", () => {
    const base: TunableValues = { "ocr.dpi": 200 };
    expect(withOverride({}, base, "ocr.dpi", 300)).toEqual({ "ocr.dpi": 300 });
    expect(withOverride({ "ocr.dpi": 300 }, base, "ocr.dpi", 200)).toEqual({});
    expect(withOverride({ "ocr.dpi": 300 }, base, "ocr.dpi", null)).toEqual({});
    expect(withOverride({ "vlm.model": "x" }, base, "vlm.model", "")).toEqual({});
  });
});
