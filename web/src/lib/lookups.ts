import type { DatasetInfo, Meta, ProfileInfo } from "@/api/types";

/** The server's default dataset file, else the first listed; null for none. */
export const defaultDataset = (list?: DatasetInfo[] | null): string | null =>
  list?.find((d) => d.default)?.file ?? list?.[0]?.file ?? null;

export const profileOf = (meta: Meta, file?: string | null): ProfileInfo | undefined =>
  file ? meta.profiles.find((p) => p.file === file) : undefined;
