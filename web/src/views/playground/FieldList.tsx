/** Every field read, grouped by section, with confidence, checks and history. */
import { useEffect, useMemo, useRef, useState } from "react";

import type { Field } from "../../api/types";
import { Segmented } from "../../components/Segmented";
import { useLabels } from "../../hooks/useLabels";
import { flashRow, rovingKeys, rowFor } from "../../lib/a11y";
import { bySection } from "../../lib/fields";
import { FieldEntry } from "./FieldEntry";
import styles from "./FieldList.module.css";
import type { Context } from "./panelState";

export function FieldList({
  fields,
  page,
  scope,
  onScope,
  ctx,
  selected,
  flash,
  onSelect,
}: {
  fields: Field[];
  page: number;
  scope: "page" | "all";
  onScope: (s: "page" | "all") => void;
  ctx: Context;
  selected: string | null;
  flash: number;
  onSelect: (p: string) => void;
}) {
  const { groupOf } = useLabels();
  const box = useRef<HTMLDivElement>(null);
  const [allChecks, setAllChecks] = useState<string | null>(null);
  const visible = useMemo(
    () => (scope === "page" ? fields.filter((f) => f.page === page) : fields),
    [fields, page, scope],
  );
  const groups = useMemo(() => bySection(visible, groupOf), [visible, groupOf]);

  useEffect(() => {
    flashRow(rowFor(box.current, selected));
  }, [flash, selected]);

  // One Tab stop for the list; Up and Down select the next field (and sync the page image).
  // Left and right are the page's: they turn pages.
  const move = rovingKeys("[data-path]", {
    group: ".field-groups",
    vertical: true,
    onMove: (row) => {
      row.focus({ preventScroll: true });
      if (row.dataset.path) onSelect(row.dataset.path);
    },
  });
  const tabStop = selected && visible.some((f) => f.path === selected) ? selected : visible[0]?.path;

  return (
    <div className="field-groups" ref={box} title="Up and down arrows move between fields">
      <div className={styles["list-tools"]}>
        <span className={styles["kbd-hint"]}>↑ ↓ next field · ← → page</span>
        <Segmented
          label="Which fields"
          value={scope}
          onChange={onScope}
          options={[
            {
              id: "page",
              content: (
                <>
                  Page {page}
                  <span className="seg-count">{fields.filter((f) => f.page === page && !f.missing).length}</span>
                </>
              ),
            },
            {
              id: "all",
              content: (
                <>
                  All pages<span className="seg-count">{fields.filter((f) => !f.missing).length}</span>
                </>
              ),
            },
          ]}
        />
      </div>
      {!visible.length && <div className="muted small">No values were read on this page.</div>}
      {groups.map(([group, items]) => (
        <div key={group} className={styles["field-group"]}>
          <div className={styles["field-group-head"]}>{group}</div>
          {items.map((field) => (
            <FieldEntry
              key={field.path}
              field={field}
              ctx={ctx}
              selected={selected === field.path}
              tabStop={field.path === tabStop}
              allChecks={allChecks === field.path}
              onAllChecks={() => setAllChecks(field.path)}
              onSelect={onSelect}
              onArrows={move}
            />
          ))}
        </div>
      ))}
    </div>
  );
}
