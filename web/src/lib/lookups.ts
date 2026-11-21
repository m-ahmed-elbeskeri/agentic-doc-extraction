/** Lookups several pages make in what the server lists. */
import type { DatasetInfo, Meta, ProfileInfo } from "../api/types";

/** The dataset to start on: the server's default (its file), else the first listed; null for none. */
export const defaultDataset = (list?: DatasetInfo[] | null): string | null =>
  list?.find((d) => d.default)?.file ?? list?.[0]?.file ?? null;

/** A profile by its file, as /api/meta lists it. */
export const profileOf = (meta: Meta, file?: string | null): ProfileInfo | undefined =>
  file ? meta.profiles.find((p) => p.file === file) : undefined;
