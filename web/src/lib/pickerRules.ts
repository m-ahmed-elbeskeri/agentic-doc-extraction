/** The pipeline picker's rules, pure so they are tested without rendering. */
import type { Meta, ProfileInfo, Strategy, Tunable, TunableValues } from "@/api/types";

import { STRATEGY_ORDER, strategyGroup } from "./labels";

/** Recommended profiles first (in the server's order), then by name. */
export const profileOrder =
  (first: string[] = []) =>
  (a: ProfileInfo, b: ProfileInfo): number => {
    const rank = (p: ProfileInfo) => (first.includes(p.file) ? first.indexOf(p.file) : first.length);
    return rank(a) - rank(b) || a.name.localeCompare(b.name);
  };

/** A group per strategy, then "Needs an API key"; no empty groups. Tracing profiles omitted: any pipeline can trace. */
export function profileGroups(meta: Meta): { label: string; profiles: ProfileInfo[] }[] {
  const usable = meta.profiles.filter((p) => !p.tracing);
  const sort = profileOrder(meta.profile_order);
  return [
    ...STRATEGY_ORDER.map((s) => ({
      label: strategyGroup(s),
      profiles: usable.filter((p) => p.ready !== false && p.strategy === s),
    })),
    { label: "Needs an API key", profiles: usable.filter((p) => p.ready === false) },
  ]
    .map((g) => ({ ...g, profiles: g.profiles.sort(sort) }))
    .filter((g) => g.profiles.length > 0);
}

/** Offline profiles make no model calls, so they hide model-only settings. */
export const shownTunables = (tunables: Tunable[], strategy?: Strategy): Tunable[] =>
  tunables.filter((t) => strategy !== "rules" || !t.model_only);

/** A value equal to the profile's, or empty, removes the override. */
export function withOverride(
  overrides: TunableValues,
  base: TunableValues,
  key: string,
  value: string | number | boolean | null,
): TunableValues {
  const next = { ...overrides };
  if (value === base[key] || value === "" || value === null) delete next[key];
  else next[key] = value;
  return next;
}

/** Models the profiles use, as suggestions for the model setting. */
export const knownModels = (profiles: ProfileInfo[]): string[] =>
  [...new Set(profiles.map((p) => p.model).filter(Boolean))] as string[];
