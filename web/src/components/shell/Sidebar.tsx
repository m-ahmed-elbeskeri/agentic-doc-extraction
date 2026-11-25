/** The sidebar, or when closed a slim rail with its open button. A laptop tool: no narrow-screen drawer. */
import { useRef } from "react";

import type { Meta } from "@/api/types";
import { APP_NAME } from "@/domain/labels";
import { useFocusOnToggle } from "@/hooks/useFocusOnToggle";
import { cx } from "@/lib/format";
import type { View } from "@/lib/routes";
import { href, pageHref, ROUTES } from "@/lib/routes";
import { useJobs } from "@/session/jobs";
import { useTask } from "@/session/task";

import styles from "./Sidebar.module.css";

export function Sidebar({
  open,
  onOpen,
  view,
  meta,
}: {
  open: boolean;
  onOpen: (open: boolean) => void;
  view: View | null; // null: the address names no page
  meta: Meta | null;
}) {
  const jobs = useJobs();
  // A job keeps running while its page is away, so its link says so.
  const extracting = useTask(jobs.extraction).running;
  const evaluating = useTask(jobs.evaluation).running;
  const running: Partial<Record<View, boolean>> = { playground: extracting, evaluate: evaluating };
  const opener = useRef<HTMLButtonElement>(null);
  const closer = useRef<HTMLButtonElement>(null);
  // After a toggle the control that now does the opposite takes focus.
  const toggle = useFocusOnToggle(open, onOpen, (now) => (now ? closer.current : opener.current));

  if (!open)
    return (
      <div className="rail">
        <button
          ref={opener}
          type="button"
          className="icon-btn"
          aria-label="Open sidebar"
          aria-expanded={false}
          onClick={() => toggle(true)}
          title="Open sidebar"
        >
          <MenuIcon />
        </button>
        {/* Closed, the pages stay one click away: each by its initial, named in full. */}
        <nav className={styles["rail-nav"]} aria-label="Pages">
          {ROUTES.map((r) => (
            <a
              key={r.id}
              href={pageHref(r.id)}
              className={styles["rail-link"]}
              aria-current={view === r.id ? "page" : undefined}
              title={running[r.id] ? `${r.label}, running` : r.label}
            >
              <span aria-hidden="true">{r.label[0]}</span>
              <span className="sr-only">{r.label}</span>
              {running[r.id] && (
                <>
                  <span className={styles["rail-dot"]} aria-hidden="true" />
                  <span className="sr-only">, running</span>
                </>
              )}
            </a>
          ))}
        </nav>
      </div>
    );
  return (
    <aside id="sidebar" className="sidebar" aria-label="Sidebar">
      <div className="sidebar-head">
        <span className="brand">{APP_NAME}</span>
        <button
          ref={closer}
          type="button"
          className="icon-btn"
          aria-label="Close sidebar"
          aria-expanded={true}
          aria-controls="sidebar"
          onClick={() => toggle(false)}
          title="Close sidebar"
        >
          <CollapseIcon />
        </button>
      </div>
      <nav className="side-nav" aria-label="Pages">
        {ROUTES.map((r) => (
          <a
            key={r.id}
            href={pageHref(r.id)}
            className={cx("side-link", view === r.id && "is-active")}
            aria-current={view === r.id ? "page" : undefined}
          >
            {r.label}
            {running[r.id] && (
              <>
                <span className={styles["badge"]} aria-hidden="true">
                  running
                </span>
                <span className="sr-only">, running</span>
              </>
            )}
          </a>
        ))}
      </nav>
      {meta && (
        <div className="side-meta">
          <span className="side-meta-form" title={`Template ${meta.template.id}`}>
            {meta.template.name}
          </span>
          <span className="side-meta-row">
            <a href={href.settings()} className={cx("key-status", meta.vlm.credentials ? "ok" : "missing")}>
              {meta.vlm.credentials ? "API key set" : "No API key"}
            </a>
            <span>v{meta.version}</span>
            <a href="/api/docs" target="_blank" rel="noreferrer">
              API docs
            </a>
          </span>
        </div>
      )}
    </aside>
  );
}

const MenuIcon = () => (
  <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
    <path d="M3 5h12M3 9h12M3 13h12" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
  </svg>
);
const CollapseIcon = () => (
  <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
    <rect x="2.5" y="3" width="13" height="12" rx="2" fill="none" stroke="currentColor" strokeWidth="1.4" />
    <path d="M7 3v12" stroke="currentColor" strokeWidth="1.4" />
    <path
      d="M12 7l-2 2 2 2"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);
