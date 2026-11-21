import { useState } from "react";

import type { Meta, TunableValues } from "../api/types";
import { profileOf } from "../lib/lookups";

/** Where a page starts when the server names no default (AGX_CONFIG unset): offline, which needs
 *  no API key. */
const OFFLINE = "offline.yaml";

/** The profile a page starts on: the server's default (AGX_CONFIG), else the offline one, else
 *  the first the server has. */
export const startProfile = (meta: Meta): string =>
  [meta.default_profile, OFFLINE].find((f) => f && meta.profiles.some((p) => p.file === f)) ??
  meta.profiles[0]?.file ??
  OFFLINE;

/** The pipeline a page runs with (the Playground's and Evaluate's setup): a profile, its setting
 *  changes, and what follows from the profile chosen. Choosing another profile drops the setting
 *  changes, which were made against the old one's values. `initial` restores a choice made before
 *  (a profile the server no longer has is not restored). */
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
