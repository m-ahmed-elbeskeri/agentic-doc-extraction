/** What the server says of itself (GET /api/meta): its profiles, samples, settings and form. */
export type Strategy = "auto" | "rules" | "vlm" | "hybrid";

export type Severity = "error" | "warning" | "info";

export type FieldStatus = "correct" | "wrong" | "missing" | "unexpected";

export interface Tunable {
  key: string;
  label: string;
  type: "text" | "select" | "number" | "bool";
  group: string;
  options?: (string | { value: string; label: string })[];
  min?: number;
  max?: number;
  step?: number;
  help?: string;
  model_only?: boolean; // only matters when a model is called: hidden for offline profiles
}

export type TunableValues = Record<string, string | number | boolean | null>;

export interface PlanStep {
  name: string;
  role: string;
}

/** Agents in order; `review` runs only when a field needs it, `recheck` after a review. */
export interface ProfilePlan {
  steps: PlanStep[];
  review: PlanStep[];
  recheck: PlanStep[];
  final: PlanStep[];
}

export interface ProfileInfo {
  file: string;
  name: string;
  description: string;
  strategy: Strategy;
  provider: string;
  model: string;
  tracing: boolean;
  ready: boolean; // false: it calls a model whose API key is not set
  values: TunableValues;
  plan: ProfilePlan;
}

/** Relative to the project root when that is the server's cwd, else absolute. */
export interface Folders {
  configs_dir: string; // the config profiles; AGX_CONFIG names a file in it
  suite_dir: string; // the datasets (suite files), beside the default one
  reports_dir: string; // saved eval runs
}

export interface Meta {
  version: string;
  default_profile: string | null; // AGX_CONFIG's file in the configs folder: where pickers start
  strategies: Strategy[];
  profiles: ProfileInfo[];
  tunables: Tunable[];
  tracing: { enabled: boolean; endpoint: string };
  samples: string[];
  default_sample: string | null; // the sample the Playground starts on
  profile_order: string[]; // recommended profiles, listed first in each picker group
  vlm: { provider: string; model: string; credentials: boolean };
  template: {
    id: string;
    name: string;
    sections: { key: string; title: string }[];
    groups: Record<string, string>; // output section or record ("trustee_details[0]") -> its name
    labels: Record<string, string>; // path part -> the form's name for it ("" leaves it out)
    acronyms: string[]; // words the form writes in capitals ("uk")
    fields: number;
  };
  folders: Folders;
}
