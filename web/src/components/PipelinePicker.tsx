import { useId } from "react";

import type { Meta, Tunable, TunableValues } from "../api/types";
import { useFolders } from "../hooks/useFolders";
import { inFolder } from "../lib/folders";
import { cx } from "../lib/format";
import { strategyLabel } from "../lib/labels";
import { profileOf } from "../lib/lookups";
import { knownModels, profileGroups, shownTunables, withOverride } from "../lib/pickerRules";
import { DraftInput } from "./DraftInput";
import styles from "./PipelinePicker.module.css";

// The one text setting with suggestions: the models the profiles use.
const MODEL_KEY = "vlm.model";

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
  const folders = useFolders();
  const current = profileOf(meta, profile);
  const base = current?.values ?? {};
  const changed = Object.keys(overrides).length;
  const models = knownModels(meta.profiles);
  const set = (t: Tunable, value: string | number | boolean | null) =>
    onOverrides(withOverride(overrides, base, t.key, value));

  return (
    <div className={styles["picker"]}>
      <select
        aria-label="Pipeline profile"
        value={profile}
        onChange={(e) => {
          onProfile(e.target.value);
        }}
      >
        {profileGroups(meta).map((g) => (
          <optgroup key={g.label} label={g.label}>
            {g.profiles.map((p) => (
              <option key={p.file} value={p.file}>
                {p.name}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      {current && (
        <>
          <p className={styles["picker-desc"]}>{current.description}</p>
          <div className={styles["picker-facts"]}>
            <span>{strategyLabel(current.strategy)}</span>
            {current.strategy !== "rules" && (
              <span className="mono">{String(overrides[MODEL_KEY] ?? current.model)}</span>
            )}
            <span className="mono">{inFolder(folders.configs_dir, current.file)}</span>
          </div>
        </>
      )}
      <details className={styles["tunables"]}>
        <summary>
          Settings{changed ? <span className={styles["changed-count"]}> ({changed} changed)</span> : null}
        </summary>
        {current?.strategy === "rules" && (
          <p className="muted small">Model settings are hidden: offline pipelines make no model calls.</p>
        )}
        <div className={styles["tunable-grid"]}>
          {shownTunables(meta.tunables, current?.strategy).map((t) => {
            const value = overrides[t.key] ?? base[t.key] ?? null;
            const inputId = `${id}-${t.key}`;
            const isChanged = t.key in overrides;
            return (
              <div key={t.key} className={isChanged ? cx(styles["tunable"], "is-changed") : styles["tunable"]}>
                <label htmlFor={inputId}>{t.label}</label>
                {t.type === "bool" ? (
                  <input
                    id={inputId}
                    type="checkbox"
                    checked={Boolean(value)}
                    onChange={(e) => set(t, e.target.checked)}
                  />
                ) : t.type === "select" ? (
                  <select id={inputId} value={String(value ?? "")} onChange={(e) => set(t, e.target.value)}>
                    {t.options?.map((o) =>
                      typeof o === "string" ? (
                        <option key={o}>{o}</option>
                      ) : (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ),
                    )}
                  </select>
                ) : t.type === "number" ? (
                  // Typed values land on blur or Enter; an empty box puts the profile's value back.
                  <DraftInput
                    id={inputId}
                    type="number"
                    min={t.min}
                    max={t.max}
                    step={t.step}
                    value={value === null ? "" : String(value)}
                    onCommit={(draft) => set(t, draft === "" ? null : Number(draft))}
                  />
                ) : (
                  <>
                    <DraftInput
                      id={inputId}
                      type="text"
                      list={t.key === MODEL_KEY ? `${inputId}-list` : undefined}
                      value={String(value ?? "")}
                      onCommit={(draft) => set(t, draft)}
                    />
                    {t.key === MODEL_KEY && (
                      <datalist id={`${inputId}-list`}>
                        {models.map((m) => (
                          <option key={m} value={m} />
                        ))}
                      </datalist>
                    )}
                  </>
                )}
                {t.help && <span className={styles["tunable-help"]}>{t.help}</span>}
              </div>
            );
          })}
        </div>
        {changed > 0 && (
          <button type="button" className="link" onClick={() => onOverrides({})}>
            Reset to profile
          </button>
        )}
      </details>
    </div>
  );
}
