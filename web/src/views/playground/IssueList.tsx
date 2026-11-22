import type { Issue } from "@/api/types";
import { Empty } from "@/components/feedback";
import { useLabels } from "@/hooks/useLabels";
import { bySeverity } from "@/lib/fields";
import { cx, plural } from "@/lib/format";
import { keyed } from "@/lib/lists";

import styles from "./IssueList.module.css";
import pageStyles from "./playground.module.css";

export function IssueList({
  issues,
  selected,
  onSelect,
  onOpen,
}: {
  issues: Issue[];
  selected: string | null;
  onSelect: (p: string) => void;
  onOpen: (p: string) => void;
}) {
  const { fieldTitle } = useLabels();
  if (!issues.length) return <Empty title="All checks passed" />;
  // One row per field (a bad date raises several checks); each list starts with its most severe.
  const byField = new Map<string, [Issue, ...Issue[]]>();
  for (const issue of issues) {
    const list = byField.get(issue.path ?? "");
    if (list) list.push(issue);
    else byField.set(issue.path ?? "", [issue]);
  }
  const rows = [...byField.entries()]
    .map(([path, list]) => {
      const sorted = list.sort(bySeverity);
      return { path, list: sorted, top: sorted[0] };
    })
    .sort((a, b) => bySeverity(a.top, b.top));
  return (
    <div className={styles["issues"]}>
      <div className={cx(styles["issues-count"], "muted small")}>
        {plural(rows.length, "field")}, {plural(issues.length, "check")}
      </div>
      {rows.map(({ path, list, top }) => {
        const open = !!path && path === selected;
        // Not a control: the name's button is stretched over the row; "Open field" sits beside it.
        return (
          <div key={path || "document"} className={cx("issue", `issue-${top.severity}`, open && "is-selected")}>
            <span className={cx(pageStyles["sev"], `sev-${top.severity}`)}>{top.severity}</span>
            <div>
              <div className="issue-head">
                {path ? (
                  <button type="button" className="row-pick" aria-expanded={open} onClick={() => onSelect(path)}>
                    {fieldTitle(path)}
                  </button>
                ) : (
                  <span>Document</span>
                )}
                <span className="muted small">{list.length > 1 ? plural(list.length, "check") : top.code}</span>
              </div>
              {keyed(open ? list : list.slice(0, 1), (issue) => `${issue.code}:${issue.message}`).map(
                ([key, issue]) => (
                  <div key={key} className="small muted">
                    {list.length > 1 && open && <span className="mono">{issue.code}: </span>}
                    {issue.message}
                  </div>
                ),
              )}
              {open && (
                <button type="button" className="link" onClick={() => onOpen(path)}>
                  Open field
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
