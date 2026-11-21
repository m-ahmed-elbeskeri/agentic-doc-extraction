/** What a running evaluation was asked to do, in words: the Evaluate page's pickers may show
 *  another choice by now (the page was left and came back to, or changed meanwhile). */
import type { EvalRequest } from "../../api/client";
import type { DatasetInfo, Meta } from "../../api/types";
import { plural } from "../../lib/format";
import { defaultDataset, profileOf } from "../../lib/lookups";

/** "Running Offline on smoke with 2 settings changed, labelled "night"". */
export function runningText(request: EvalRequest, meta: Meta, datasets: DatasetInfo[] | null): string {
  const profileName = profileOf(meta, request.profile)?.name ?? request.profile ?? "the default profile";
  const file = request.dataset_file ?? defaultDataset(datasets);
  const datasetName = datasets?.find((d) => d.file === file)?.name ?? file ?? "the default dataset";
  const changed = Object.keys(request.overrides ?? {}).length;
  return [
    `Running ${profileName} on ${datasetName}`,
    changed ? ` with ${plural(changed, "setting")} changed` : "",
    request.label ? `, labelled "${request.label}"` : "",
  ].join("");
}
