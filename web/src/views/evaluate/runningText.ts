import type { EvalRequest } from "@/api/client";
import type { DatasetInfo, Meta } from "@/api/types";
import { defaultDataset, profileOf } from "@/domain/metaLookups";
import { plural } from "@/lib/format";

/** "Running Offline on smoke with 2 settings changed, each document 3 times, labelled "night"". */
export function runningText(request: EvalRequest, meta: Meta, datasets: DatasetInfo[] | null): string {
  const profileName = profileOf(meta, request.profile)?.name ?? request.profile ?? "the default profile";
  const file = request.dataset_file ?? defaultDataset(datasets);
  const datasetName = datasets?.find((d) => d.file === file)?.name ?? file ?? "the default dataset";
  const changed = Object.keys(request.overrides ?? {}).length;
  const repeats = request.repeats ?? 1;
  return [
    `Running ${profileName} on ${datasetName}`,
    changed ? ` with ${plural(changed, "setting")} changed` : "",
    repeats > 1 ? `, each document ${repeats} times` : "",
    request.label ? `, labelled "${request.label}"` : "",
  ].join("");
}
