import { useId } from "react";
import type { Meta, ProfileInfo, Tunable, TunableValues } from "../types";

const STRATEGY: Record<string, string> = {
  rules: "Offline",
  hybrid: "Hybrid",
  vlm: "Vision model",
  auto: "Auto (hybrid if a key is set)",
};

const GROUPS: [string, (p: ProfileInfo) => boolean][] = [
  ["Offline", (p) => p.strategy === "rules" && !p.tracing],
  ["Hybrid: offline, then a model rechecks", (p) => p.strategy === "hybrid" && !p.tracing],
  ["Vision model reads everything", (p) => p.strategy === "vlm" && !p.tracing],
  ["Automatic", (p) => p.strategy === "auto" && !p.tracing],
];

// Recommended profile of each group first, then alphabetical.
const FIRST = ["offline.yaml", "hybrid-claude.yaml", "vlm-claude.yaml", "default.yaml", "tracing-phoenix.yaml"];
const order = (a: ProfileInfo, b: ProfileInfo) =>
  (FIRST.includes(b.file) ? 1 : 0) - (FIRST.includes(a.file) ? 1 : 0) || a.name.localeCompare(b.name);

// Settings that only matter when a model is called.
const MODEL_ONLY = new Set(["vlm.model", "vlm.provider", "vlm.effort", "pipeline.review_confidence_threshold", "pipeline.max_review_rounds"]);

export const strategyLabel = (s?: string | null) => (s ? STRATEGY[s] ?? s : "—");

export function PipelinePicker({
  meta,
  profile,
  onProfile,
  overrides,
  onOverrides,
}: {
  meta: Meta;
  profile: string;
  onProfile: (file: string) => void;
  overrides: TunableValues;
  onOverrides: (o: TunableValues) => void;
}) {
  const id = useId();
  const current = meta.profiles.find((p) => p.file === profile);
  const base = current?.values ?? {};
  const changed = Object.keys(overrides).length;
  const models = [...new Set(meta.profiles.map((p) => p.model).filter(Boolean))] as string[];

  const set = (t: Tunable, value: string | number | boolean | null) => {
    const next = { ...overrides };
    if (value === base[t.key] || value === "" || value === null) delete next[t.key];
    else next[t.key] = value;
    onOverrides(next);
  };

  return (
    <div className="picker">
      <select aria-label="Pipeline profile" value={profile} onChange={(e) => { onProfile(e.target.value); onOverrides({}); }}>
        {[...GROUPS, ["Needs an API key", () => true] as [string, (p: ProfileInfo) => boolean]].map(([label, test], gi) => {
          const needsKey = gi === GROUPS.length;
          const items = meta.profiles
            .filter((p) => !p.tracing && (needsKey ? p.ready === false : p.ready !== false && test(p)))
            .sort(order);
          return items.length ? (
            <optgroup key={label} label={label}>
              {items.map((p) => <option key={p.file} value={p.file}>{p.name}</option>)}
            </optgroup>
          ) : null;
        })}
      </select>
      {current && (
        <>
          <p className="picker-desc">{current.description}</p>
          <div className="picker-facts">
            <span>{strategyLabel(current.strategy)}</span>
            {current.strategy !== "rules" && <span className="mono">{String(overrides["vlm.model"] ?? current.model)}</span>}
            <span className="mono">configs/{current.file}</span>
          </div>
        </>
      )}
      <details className="tunables">
        <summary>
          Settings{changed ? <span className="changed-count"> ({changed} changed)</span> : null}
        </summary>
        {current?.strategy === "rules" && <p className="muted small">Model settings are hidden: offline pipelines make no model calls.</p>}
        <div className="tunable-grid">
          {meta.tunables.filter((t) => current?.strategy !== "rules" || !MODEL_ONLY.has(t.key)).map((t) => {
            const value = overrides[t.key] ?? base[t.key] ?? null;
            const inputId = `${id}-${t.key}`;
            const isChanged = t.key in overrides;
            return (
              <div key={t.key} className={isChanged ? "tunable is-changed" : "tunable"}>
                <label htmlFor={inputId}>{t.label}</label>
                {t.type === "bool" ? (
                  <input id={inputId} type="checkbox" checked={Boolean(value)} onChange={(e) => set(t, e.target.checked)} />
                ) : t.type === "select" ? (
                  <select id={inputId} value={String(value ?? "")} onChange={(e) => set(t, e.target.value)}>
                    {t.options?.map((o) =>
                      typeof o === "string" ? <option key={o}>{o}</option> : <option key={o.value} value={o.value}>{o.label}</option>,
                    )}
                  </select>
                ) : t.type === "number" ? (
                  <input id={inputId} type="number" min={t.min} max={t.max} step={t.step}
                    value={value === null ? "" : String(value)}
                    onChange={(e) => set(t, e.target.value === "" ? null : Number(e.target.value))} />
                ) : (
                  <>
                    <input id={inputId} type="text" list={`${inputId}-list`} value={String(value ?? "")}
                      onChange={(e) => set(t, e.target.value)} />
                    <datalist id={`${inputId}-list`}>{models.map((m) => <option key={m} value={m} />)}</datalist>
                  </>
                )}
                {t.help && <span className="tunable-help">{t.help}</span>}
              </div>
            );
          })}
        </div>
        {changed > 0 && <button className="link" onClick={() => onOverrides({})}>Reset to profile</button>}
      </details>
    </div>
  );
}
