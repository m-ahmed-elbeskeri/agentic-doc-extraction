/** The pipeline picker's rules, pure so they are tested without rendering: how profiles are
 *  grouped and ordered, which settings show, and when a setting counts as changed. */
import type { Meta, ProfileInfo, Strategy, Tunable, TunableValues } from "../api/types";
import { STRATEGY_ORDER, strategyGroup } from "./labels";

/** Recommended profiles first (in the server's order), then by name. */
export const profileOrder =
  (first: string[] = []) =>
  (a: ProfileInfo, b: ProfileInfo): number => {
    const rank = (p: ProfileInfo) => (first.includes(p.file) ? first.indexOf(p.file) : first.length);
    return rank(a) - rank(b) || a.name.localeCompare(b.name);
  };

/** The picker's option groups: one per strategy for the profiles that can run now, then those
 *  that need an API key. Tracing profiles are left out: any pipeline can send traces (its "Send
 *  traces to" setting). Empty groups are dropped. */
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

/** The settings offered for a profile: an offline one makes no model calls, so it hides the
 *  settings the server marks as model-only. */
export const shownTunables = (tunables: Tunable[], strategy?: Strategy): Tunable[] =>
  tunables.filter((t) => strategy !== "rules" || !t.model_only);

/** The overrides after setting `key` to `value`. A value equal to the profile's, or an empty one,
 *  removes the override: the profile's value applies again. */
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

/** The models the profiles use: suggestions for the model setting. */
export const knownModels = (profiles: ProfileInfo[]): string[] =>
  [...new Set(profiles.map((p) => p.model).filter(Boolean))] as string[];
