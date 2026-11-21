/** The Datasets pages: #/datasets lists them, #/datasets/<file> shows one, #/datasets/new makes one. */
import { DatasetForm } from "./DatasetForm";
import { DatasetList } from "./DatasetList";
import { DatasetView } from "./DatasetView";

export function DatasetsPage({ name }: { name: string | null }) {
  if (name === "new") return <DatasetForm key="new" />;
  if (name) return <DatasetView key={name} file={name} />;
  return <DatasetList />;
}
