// @vitest-environment node
import { describe, expect, it } from "vitest";

import { makeDatasetInfo, makeMeta, makeProfile } from "@/test/fixtures";

import { runningText } from "./runningText";

const meta = makeMeta({ profiles: [makeProfile({ file: "offline.yaml", name: "Offline" })] });
const datasets = [
  makeDatasetInfo({ file: "suite.yaml", name: "suite", default: true }),
  makeDatasetInfo({ file: "smoke.yaml", name: "smoke", default: false }),
];

describe("runningText", () => {
  it("names the profile and dataset run, the settings changed and the label", () => {
    expect(
      runningText(
        { profile: "offline.yaml", dataset_file: "smoke.yaml", overrides: { a: 1, b: 2 }, label: "night" },
        meta,
        datasets,
      ),
    ).toBe('Running Offline on smoke with 2 settings changed, labelled "night"');
  });

  it("says how many times each document is run, when more than once", () => {
    expect(runningText({ profile: "offline.yaml", repeats: 3, label: "night" }, meta, datasets)).toBe(
      'Running Offline on suite, each document 3 times, labelled "night"',
    );
    expect(runningText({ profile: "offline.yaml", repeats: 1 }, meta, datasets)).toBe("Running Offline on suite");
  });

  it("names the server's defaults when the request names none", () => {
    expect(runningText({}, meta, datasets)).toBe("Running the default profile on suite");
  });

  it("names what it cannot look up by its file", () => {
    expect(runningText({ profile: "gone.yaml", dataset_file: "gone-ds.yaml" }, meta, null)).toBe(
      "Running gone.yaml on gone-ds.yaml",
    );
  });
});
