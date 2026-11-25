import { useCallback, useState } from "react";

import type { Meta, Strategy, TunableValues } from "@/api/types";
import { profileOf } from "@/domain/metaLookups";

/** Fallback when AGX_CONFIG is unset: needs no API key. */
const OFFLINE = "offline.yaml";

/** No setting changes, one object so effects that depend on it do not rerun each render. */
const NONE: TunableValues = {};

/** A profile the picker offers: tracing ones are listed under Settings, not in the picker
 *  (domain/pickerRules), so a choice of one would show as nothing chosen. */
const offered = (meta: Meta, file: string | null | undefined): boolean =>
  Boolean(file) && meta.profiles.some((p) => p.file === file && !p.tracing);

export const startProfile = (meta: Meta): string =>
  [meta.default_profile, OFFLINE].find((f) => offered(meta, f)) ??
  meta.profiles.find((p) => !p.tracing)?.file ??
  OFFLINE;

/** The pipeline picked: a profile and its setting changes, with what the page shows of it. */
export interface PipelineChoice {
  profile: string; // the profile file
  setProfile: (file: string) => void;
  overrides: TunableValues; // the setting changes, made against `profile`
  setOverrides: (values: TunableValues) => void;
  chosen: Meta["profiles"][number] | undefined; // the profile as meta lists it
  name: string;
  strategy: Strategy;
  blocked: boolean; // the profile needs an API key that is not set
}

/** Choosing another profile drops the setting changes, made against the old one's values. `initial` is
 *  restored unless the server no longer offers its profile. */
export function usePipelineChoice(
  meta: Meta,
  initial?: { profile: string; overrides: TunableValues } | null,
): PipelineChoice {
  const [choice, choose] = useState<string | null>(initial?.profile ?? null);
  // Setting changes belong to the profile they were made against.
  const [tuned, setTuned] = useState(() => ({ for: initial?.profile ?? null, values: initial?.overrides ?? {} }));
  // Checked on every render, as meta can reload without the chosen profile.
  const profile = choice && offered(meta, choice) ? choice : startProfile(meta);
  const overrides = tuned.for === profile ? tuned.values : NONE;
  const setProfile = useCallback((file: string) => {
    choose(file);
    setTuned({ for: file, values: {} });
  }, []);
  const setOverrides = useCallback((values: TunableValues) => setTuned({ for: profile, values }), [profile]);
  const chosen = profileOf(meta, profile);
  return {
    profile,
    setProfile,
    overrides,
    setOverrides,
    chosen,
    name: chosen?.name ?? profile,
    strategy: chosen?.strategy ?? "rules",
    blocked: chosen?.ready === false,
  };
}
