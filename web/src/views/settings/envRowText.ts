/** EnvRow's words for a setting: its tag and its text box's placeholder. */
import type { EnvVar } from "@/api/types";
import type { TagTone } from "@/domain/verdict";

/** A folder or file setting is "changed" from its default or "default"; any other is "set" or "not set". */
export function envTag(v: Pick<EnvVar, "kind" | "set">): { label: string; tone: TagTone } {
  if (v.kind) return v.set ? { label: "changed", tone: "good" } : { label: "default", tone: "neutral" };
  return v.set ? { label: "set", tone: "good" } : { label: "not set", tone: "neutral" };
}

/** The box's hint: a path's default, or what typing in it does. */
export function envPlaceholder(v: Pick<EnvVar, "kind" | "default" | "set" | "secret">): string {
  if (v.kind) return `Default: ${v.default}`;
  if (v.set) return "Paste a new value to replace it";
  return v.secret ? "Paste key" : "Value";
}
