import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { RunConfig } from "../../../api/types";
import { FoldersProvider } from "../../../hooks/useFolders";
import { makeEvalResult } from "../../../test/fixtures";
import { ConfigPanel } from "./ConfigPanel";

const run = (config: RunConfig | undefined) =>
  makeEvalResult({ name: "r", dataset_name: "Scans", strategy: "hybrid", config, passed: true, cases: [] });
/** The description beside a term in the list. */
const entry = (term: string) => screen.getByText(term, { selector: "dt" }).nextElementSibling?.textContent;

describe("ConfigPanel", () => {
  it("shows how the run was set up, with paths in the server's folders as they are now", () => {
    const config = {
      name: "Cascade",
      file: "cascade.yaml",
      dataset_file: "scans.yaml",
      provider: "anthropic",
      model: "claude-x",
      effort: "high",
      overrides: { "vlm.escalate_below": 0.9 },
      tracing: true,
    };
    render(
      <FoldersProvider value={{ configs_dir: "my/configs/", suite_dir: "my/evals", reports_dir: "out" }}>
        <ConfigPanel run={run(config)} name="2026-01-01-cascade" created="1 Jan 2026" />
      </FoldersProvider>,
    );
    expect(entry("Pipeline")).toBe("Cascade (Hybrid)");
    expect(entry("Profile")).toBe("my/configs/cascade.yaml");
    expect(entry("Dataset")).toBe("Scans my/evals/scans.yaml");
    expect(entry("Model")).toBe("claude-x via anthropic, effort high");
    expect(entry("Settings changed")).toBe("vlm.escalate_below = 0.9");
    expect(entry("Tracing")).toBe("on");
    expect(entry("Ran")).toBe("1 Jan 2026");
    expect(entry("Results")).toBe("out/2026-01-01-cascade/");
  });

  it("names the strategy for a run that recorded no setup, and leaves out what it lacks", () => {
    render(<ConfigPanel run={run(undefined)} name="old-run" />);
    expect(entry("Pipeline")).toBe("Hybrid (Hybrid)");
    expect(entry("Settings changed")).toBe("none; the profile as it is");
    expect(entry("Results")).toBe("evals/reports/old-run/");
    for (const term of ["Profile", "Dataset", "Model", "Tracing", "Ran"])
      expect(screen.queryByText(term, { selector: "dt" })).toBeNull();
  });
});
