import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { PageNavSlot, SIDEBAR_QUERY, useMedia } from "./components/PageNav";
import { cx } from "./format";
import type { ExtractResponse, Meta } from "./types";
import { Dataset } from "./views/Dataset";
import { Evaluate } from "./views/Evaluate";
import { Playground } from "./views/Playground";
import { Runs } from "./views/Runs";
import { Settings } from "./views/Settings";

type View = "playground" | "evaluate" | "runs" | "dataset" | "settings";
const VIEWS: { id: View; label: string }[] = [
  { id: "playground", label: "Playground" },
  { id: "evaluate", label: "Evaluate" },
  { id: "runs", label: "Runs" },
  { id: "dataset", label: "Datasets" },
  { id: "settings", label: "Settings" },
];

interface Route {
  view: View;
  arg: string | null;
  vs: string | null;
}

/** "#/runs/<name>?vs=<other>" -> { view: "runs", arg: name, vs: other } */
const readRoute = (): Route => {
  const [path, query = ""] = window.location.hash.split("?");
  const [, view, ...rest] = path.split("/");
  const known = VIEWS.some((v) => v.id === view) ? (view as View) : "playground";
  return {
    view: known,
    arg: rest.length && rest.join("/") ? decodeURIComponent(rest.join("/")) : null,
    vs: new URLSearchParams(query).get("vs"),
  };
};

export function App() {
  const [route, setRoute] = useState<Route>(readRoute);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ExtractResponse | null>(null);
  // The sidebar: docked on wide screens (open or closed, remembered), a drawer on narrow ones.
  const wide = useMedia(SIDEBAR_QUERY);
  const [docked, setDocked] = useState(() => {
    try {
      return localStorage.getItem("agx.sidebar") !== "closed";
    } catch {
      return true;
    }
  });
  const [drawer, setDrawer] = useState(false);
  const sidebarOpen = wide ? docked : drawer;
  const [pageNav, setPageNav] = useState<HTMLDivElement | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const closer = useRef<HTMLButtonElement>(null);
  const setOpen = (open: boolean) => {
    if (wide) {
      setDocked(open);
      try {
        localStorage.setItem("agx.sidebar", open ? "open" : "closed");
      } catch {
        /* private window: the choice lasts for this visit */
      }
    } else setDrawer(open);
    // Keep keyboard focus with the control that now does the opposite.
    setTimeout(() => (open ? closer.current : opener.current)?.focus(), 0);
  };
  // The drawer closes on Escape and when the page changes.
  useEffect(() => {
    if (!drawer) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawer]);
  useEffect(() => setDrawer(false), [route.view, route.arg, wide]);
  // Picking a case, view or section in the drawer closes it. Those controls are portals from the
  // page, so their React events do not pass through the drawer: listen on the element itself.
  const asideRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = asideRef.current;
    if (!el || wide || !drawer) return;
    const onClick = (e: MouseEvent) => {
      if ((e.target as HTMLElement).closest(".page-nav .side-link")) setDrawer(false);
    };
    el.addEventListener("click", onClick);
    return () => el.removeEventListener("click", onClick);
  }, [wide, drawer]);

  const loadMeta = useCallback(() => {
    api.meta().then(setMeta).catch((e: Error) => setError(e.message));
  }, []);


  useEffect(() => {
    loadMeta();
    let last = window.location.hash.split("?")[0];
    const onHash = () => {
      const path = window.location.hash.split("?")[0];
      if (path !== last) window.scrollTo(0, 0); // a comparison change (?vs=) keeps the position
      last = path;
      setRoute(readRoute());
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [loadMeta]);

  const openRun = (name: string | null) => {
    window.location.hash = name ? `#/runs/${encodeURIComponent(name)}` : "#/runs";
    window.scrollTo(0, 0);
  };

  const docks = wide && docked;
  return (
    <div className={cx("shell", docks ? "has-sidebar" : "has-rail")}>
      {/* No top bar: the sidebar, or when it is closed a slim rail with the button that opens it. */}
      {!docks && (
        <div className="rail">
          <button ref={opener} type="button" className="icon-btn" aria-label="Open sidebar" aria-expanded={false}
            aria-controls="sidebar" onClick={() => setOpen(true)} title="Open sidebar">
            <MenuIcon />
          </button>
        </div>
      )}
      {sidebarOpen && (
        <aside id="sidebar" className={cx("sidebar", !wide && "is-drawer")} aria-label="Sidebar"
          role={wide ? undefined : "dialog"} aria-modal={wide ? undefined : true} ref={asideRef}>
          <div className="sidebar-head">
            <span className="brand">Agentic Extractor</span>
            <button ref={closer} type="button" className="icon-btn" aria-label="Close sidebar" aria-expanded={true}
              aria-controls="sidebar" onClick={() => setOpen(false)} title="Close sidebar">
              {wide ? <CollapseIcon /> : <CloseIcon />}
            </button>
          </div>
          <nav className="side-nav" aria-label="Pages">
            {VIEWS.map((v) => (
            <a key={v.id} href={`#/${v.id}`} className={cx("side-link", route.view === v.id && "is-active")}
              aria-current={route.view === v.id ? "page" : undefined}>
              {v.label}
            </a>
          ))}
          </nav>
          <div className="page-nav" ref={setPageNav} />
          {meta && (
            <div className="side-meta">
              <span className="side-meta-form" title={`Template ${meta.template.id}`}>{meta.template.name}</span>
              <span className="side-meta-row">
                <a href="#/settings" className={cx("key-status", meta.vlm.credentials ? "ok" : "missing")}>
                  {meta.vlm.credentials ? "API key set" : "No API key"}
                </a>
                <span>v{meta.version}</span>
                <a href="/api/docs" target="_blank" rel="noreferrer">API docs</a>
              </span>
            </div>
          )}
        </aside>
      )}
      {!wide && drawer && <div className="scrim" onClick={() => setOpen(false)} aria-hidden="true" />}
      <PageNavSlot.Provider value={sidebarOpen ? pageNav : null}>
      <main className="main">
        {error && <div className="alert">Cannot reach the API: {error}. Start it with <code>agx serve</code>.</div>}
        {meta && route.view === "playground" && <Playground meta={meta} result={result} setResult={setResult} />}
        {meta && route.view === "evaluate" && <Evaluate meta={meta} onOpenRun={openRun} />}
        {meta && route.view === "runs" && <Runs name={route.arg} vs={route.vs} />}
        {meta && route.view === "dataset" && <Dataset name={route.arg} />}
        {meta && route.view === "settings" && <Settings meta={meta} onChanged={loadMeta} />}
      </main>
      </PageNavSlot.Provider>
    </div>
  );
}

const MenuIcon = () => (
  <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M3 5h12M3 9h12M3 13h12" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
);
const CollapseIcon = () => (
  <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><rect x="2.5" y="3" width="13" height="12" rx="2" fill="none" stroke="currentColor" strokeWidth="1.4" /><path d="M7 3v12" stroke="currentColor" strokeWidth="1.4" /><path d="M12 7l-2 2 2 2" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
);
const CloseIcon = () => (
  <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M4.5 4.5l9 9M13.5 4.5l-9 9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
);
