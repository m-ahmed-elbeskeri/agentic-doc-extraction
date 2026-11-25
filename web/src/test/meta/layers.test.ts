// @vitest-environment node
/** The layers rule (eslint/layers.js) on small sources: it refuses every way of spelling a
 *  cross-layer or cross-page import, and lets the legal ones through. */
import path from "node:path";

import { ESLint } from "eslint";
import tseslint from "typescript-eslint";
import { describe, expect, it } from "vitest";

import { layers } from "../../../eslint/layers.js";

const web = process.cwd();
const eslint = new ESLint({
  cwd: web,
  overrideConfigFile: true,
  overrideConfig: [
    {
      files: ["**/*.{ts,tsx}"],
      languageOptions: { parser: tseslint.parser },
      plugins: { layers },
      rules: {
        "layers/layers": "error",
        "no-restricted-imports": ["error", { patterns: [{ regex: "(^|/)views/", message: "views/" }] }],
      },
    },
  ],
});

/** The rules that fire for `import ... from spec` in `file` (relative to web/src). */
async function fired(file: string, spec: string, typeOnly = false): Promise<string[]> {
  const code = `import ${typeOnly ? "type " : ""}{ x } from "${spec}";\nexport const y = x;\n`;
  const [result] = await eslint.lintText(code, { filePath: path.join(web, "src", file) });
  // The views/ pattern applies to views only, as in eslint.config.js.
  return (result?.messages ?? [])
    .filter((m) => m.ruleId === "layers/layers" || (m.ruleId === "no-restricted-imports" && file.startsWith("views/")))
    .map((m) => m.ruleId ?? "");
}

describe("the layers rule", () => {
  it.each([
    ["views/datasets/DatasetView.tsx", "../playground/Setup"],
    ["views/datasets/DatasetView.tsx", "../../views/playground/Setup"],
    ["views/runs/run/RunDetail.tsx", "../../../views/playground/Setup"],
    ["views/runs/run/RunDetail.tsx", "../../datasets/CaseDetail"],
    ["views/runs/run/RunDetail.tsx", "../case/../../datasets/CaseDetail"],
    ["components/RunsTable.tsx", "../views/runs/run/compare"],
    ["lib/format.ts", "../hooks/useLabels"],
    ["lib/format.ts", "../api/client"],
    ["lib/format.ts", "../components/Tag"],
    ["lib/format.ts", "../domain/labels"], // generic helpers know nothing of the app's own things
    ["domain/labels.ts", "../hooks/useLabels"],
    ["domain/fields.ts", "@/components/ui/Tag"],
    ["api/cache.ts", "@/domain/labels"],
    ["api/cache.ts", "../components/Alert"],
    ["api/cache.ts", "../session/jobs"],
    ["hooks/useLabels.tsx", "../components/Tag"],
    ["session/jobs.ts", "../hooks/useAddress"],
    ["components/Tag.tsx", "../App"],
    ["views/runs/run/RunDetail.tsx", "@/views/playground/Setup"],
    ["lib/format.ts", "@/hooks/useLabels"],
    ["session/jobs.ts", "@/hooks/useAddress"],
    ["components/Tag.tsx", "@/App"],
  ])("refuses %s importing %s", async (file, spec) => {
    expect(await fired(file, spec)).not.toEqual([]);
  });

  it.each([
    ["views/runs/run/RunDetail.tsx", "../case/CaseReport"],
    ["views/runs/run/RunDetail.tsx", "../gates/gates"],
    ["views/runs/run/RunDetail.tsx", "../../../components/Tag"],
    ["views/datasets/DatasetView.tsx", "./CaseDetail"],
    ["views/evaluate/Evaluate.test.tsx", "."],
    ["components/RunsTable.tsx", "../lib/format"],
    ["components/RunsTable.tsx", "../hooks/useAddress"],
    ["hooks/useAddress.ts", "../lib/address"],
    ["api/cache.ts", "../lib/format"],
    ["App.tsx", "./views/runs"],
    ["domain/fields.test.ts", "../test/fixtures"],
    ["domain/labels.ts", "../lib/format"],
    ["hooks/useLabels.ts", "@/domain/labels"],
    ["components/RunsTable.tsx", "@/domain/metrics/runColumns"],
    ["views/runs/run/RunDetail.tsx", "@/components/ui/Tag"],
    ["views/runs/run/RunDetail.tsx", "@/lib/format"],
    ["components/RunsTable.tsx", "@/lib/format"],
    ["App.tsx", "@/views/runs"],
    ["components/Tag.tsx", "react"],
    ["components/Tag.tsx", "@testing-library/react"],
    ["lib/format.ts", "node:path"],
  ])("allows %s importing %s", async (file, spec) => {
    expect(await fired(file, spec)).toEqual([]);
  });

  it.each([["lib/format"], ["src/lib/format"], ["components/Tag"], ["@app/x"]])(
    "refuses a bare path that is no package: %s",
    async (spec) => {
      expect(await fired("views/runs/run/RunDetail.tsx", spec)).toEqual(["layers/layers"]);
    },
  );

  it("lets lib and domain describe the API's shapes, as types only", async () => {
    expect(await fired("domain/fields.ts", "@/api/types", true)).toEqual([]);
    expect(await fired("domain/fields.ts", "@/api/types")).not.toEqual([]);
    expect(await fired("lib/fields.ts", "../api/types", true)).toEqual([]);
    expect(await fired("lib/fields.ts", "../api/types")).not.toEqual([]);
    expect(await fired("lib/fields.ts", "@/api/types", true)).toEqual([]);
    expect(await fired("lib/fields.ts", "@/api/types")).not.toEqual([]);
  });
});
