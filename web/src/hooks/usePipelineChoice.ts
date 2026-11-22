import { useState } from "react";

import type { Meta, TunableValues } from "@/api/types";
import { profileOf } from "@/lib/lookups";

/** Fallback when AGX_CONFIG is unset: needs no API key. */
const OFFLINE = "offline.yaml";

/** A profile the picker offers: tracing ones are listed under Settings, not in the picker
 *  (lib/pickerRules), so a choice of one would show as nothing chosen. */
const offered = (meta: Meta, file: string | null | undefined): boolean =>
  Boolean(file) && meta.profiles.some((p) => p.file === file && !p.tracing);

export const startProfile = (meta: Meta): string =>
  [meta.default_profile, OFFLINE].find((f) => offered(meta, f)) ??
  meta.profiles.find((p) => !p.tracing)?.file ??
  OFFLINE;

/** Choosing another profile drops the setting changes, made against the old one's values. `initial` is
 *  restored unless the server no longer offers its profile. */
export function usePipelineChoice(meta: Meta, initial?: { profile: string; overrides: TunableValues } | null) {
  const restored = initial && offered(meta, initial.profile) ? initial : null;
  const [profile, choose] = useState(() => restored?.profile ?? startProfile(meta));
  const [overrides, setOverrides] = useState<TunableValues>(() => restored?.overrides ?? {});
  const setProfile = (file: string) => {
    choose(file);
    setOverrides({});
  };
  const chosen = profileOf(meta, profile);
  return {
    profile,
    setProfile,
    overrides,
    setOverrides,
    chosen,
    name: chosen?.name ?? profile,
    strategy: chosen?.strategy ?? "rules",
    blocked: chosen?.ready === false, // the profile needs an API key that is not set
  };
}
