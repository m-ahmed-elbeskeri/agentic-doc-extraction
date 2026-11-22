import { useState } from "react";

import type { Meta, TunableValues } from "@/api/types";
import { profileOf } from "@/lib/lookups";

/** Fallback when AGX_CONFIG is unset: needs no API key. */
const OFFLINE = "offline.yaml";

export const startProfile = (meta: Meta): string =>
  [meta.default_profile, OFFLINE].find((f) => f && meta.profiles.some((p) => p.file === f)) ??
  meta.profiles[0]?.file ??
  OFFLINE;

/** Choosing another profile drops the setting changes, made against the old one's values. `initial` is
 *  restored unless the server no longer has its profile. */
export function usePipelineChoice(meta: Meta, initial?: { profile: string; overrides: TunableValues } | null) {
  const restored = initial && meta.profiles.some((p) => p.file === initial.profile) ? initial : null;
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
