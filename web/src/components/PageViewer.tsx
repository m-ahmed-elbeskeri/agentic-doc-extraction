import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { confidenceBand, cx, fmtValue, groupOf, labelOf } from "../format";
import type { Field, FieldResult, PageInfo } from "../types";

interface Props {
  pages: PageInfo[];
  page: number;
  onPage: (n: number) => void;
  src: (n: number) => string;
  fields: Field[];
  selected: string | null;
  onSelect: (path: string | null) => void;
  quarantined?: Set<string>;
  truth?: Map<string, FieldResult>;
  note?: string | null; // why the viewer opened on this page
}

export function PageViewer({ pages, page, onPage, src, fields, selected, onSelect, quarantined, truth, note }: Props) {
  const [hover, setHover] = useState<Field | null>(null);
  // A box clicked on the page is already in view: scrolling then would move it from under the pointer.
  const clicked = useRef<string | null>(null);
  const [loaded, setLoaded] = useState<number | null>(null);
  const [fit, setFit] = useState<"page" | "width">("width");
  const overlay = useRef<SVGSVGElement>(null);
  const info = pages.find((p) => p.number === page);
  // Reading order: top to bottom, then left to right.
  const boxes = fields
    .filter((f) => f.page === page && f.bbox)
    .sort((a, b) => a.bbox![1] - b.bbox![1] || a.bbox![0] - b.bbox![0]);
  const aspect = info ? info.height / info.width : 1.414;
  const tip = hover;

  // A new page: drop the tooltip, and keep the boxes hidden until its image has loaded.
  useEffect(() => setHover(null), [page]);
  // Preload the neighbouring pages so paging feels instant.
  useEffect(() => {
    for (const n of [page - 1, page + 1]) if (n >= 1 && n <= pages.length) new Image().src = src(n);
  }, [page, pages.length, src]);
  // Keep the selected box in view (it matters when zoomed to page width).
  useEffect(() => {
    if (!selected || loaded !== page) return;
    if (clicked.current === selected) return;
    const rect = [...(overlay.current?.querySelectorAll<SVGRectElement>("rect[data-path]") ?? [])].find((r) => r.dataset.path === selected);
    // Instant: smooth scrolling is skipped in some embedded and background tabs.
    rect?.scrollIntoView({ block: "center", behavior: "auto" });
  }, [selected, loaded, page]);

  // The overlay is one Tab stop; Up and Down move through its boxes in reading order.
  const boxKeys = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const i = boxes.findIndex((f) => f.path === selected);
    const next = boxes[i < 0 ? 0 : Math.max(0, Math.min(boxes.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))];
    if (!next) return;
    onSelect(next.path);
    // Keep keyboard focus on the selected box, so assistive technology follows it.
    overlay.current?.querySelector<SVGRectElement>(`rect[data-path="${CSS.escape(next.path)}"]`)?.focus();
  };

  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("select, input")) return;
    if (e.key === "ArrowRight" && page < pages.length) onPage(page + 1);
    else if (e.key === "ArrowLeft" && page > 1) onPage(page - 1);
    else return;
    e.preventDefault();
  };

  return (
    <div className={cx("viewer", fit === "page" && "fit-page")} onKeyDown={keys}>
      <div className="pager viewer-pager">
        <span className="label">Page</span>
        {pages.map((p) => {
          const count = fields.filter((f) => f.page === p.number && f.bbox).length;
          const wrong = truth ? fields.filter((f) => f.page === p.number && truth.get(f.path) && truth.get(f.path)!.status !== "correct").length : 0;
          const what = `${count ? `${count} ${count === 1 ? "field" : "fields"}` : "no fields read"}${wrong ? `, ${wrong} ${wrong === 1 ? "mistake" : "mistakes"}` : ""}`;
          return (
            <button key={p.number} className={cx("page-btn", p.number === page && "is-active", count === 0 && "is-empty", wrong > 0 && "has-issue")}
              aria-current={p.number === page ? "page" : undefined}
              aria-label={`Page ${p.number}, ${what}`} title={what} onClick={() => onPage(p.number)}>
              {p.number}
            </button>
          );
        })}
        <span className="muted small pager-note">
          {note ? `Page ${page}: ${note}` : (() => {
            const read = boxes.filter((f) => !f.missing).length;
            const gaps = boxes.length - read;
            return `${read} ${read === 1 ? "field" : "fields"}${gaps ? `, ${gaps} not read` : ""}`;
          })()}
          <span className="segmented" role="radiogroup" aria-label="Zoom">
            <button role="radio" aria-checked={fit === "page"} className={cx("segment", fit === "page" && "is-active")} onClick={() => setFit("page")}>Fit page</button>
            <button role="radio" aria-checked={fit === "width"} className={cx("segment", fit === "width" && "is-active")} onClick={() => setFit("width")}>Fit width</button>
          </span>
        </span>
      </div>
      <div className={cx("viewer-canvas", loaded !== page && "is-loading")} style={{ aspectRatio: `1 / ${aspect}` }}>
        <img key={page} src={src(page)} alt={`page ${page}`} draggable={false} onLoad={() => setLoaded(page)} />
        {loaded !== page && <div className="canvas-loading">Loading page {page}</div>}
        {loaded === page && (
          <svg ref={overlay} viewBox="0 0 1 1" preserveAspectRatio="none" className="viewer-overlay" tabIndex={0}
            role="group" aria-label={`Fields on page ${page}. Up and down arrows move between them.`} onKeyDown={boxKeys}>
            {boxes.map((f) => {
              const [x0, y0, x1, y1] = f.bbox!;
              const pad = 0.006; // a little larger than the ink: easier to hit
              const out = quarantined?.has(f.path);
              const result = truth?.get(f.path);
              const wrong = result && result.status !== "correct";
              // Against ground truth the boxes show the result, as the field grid does; confidence
              // is in the tooltip. Without ground truth they show confidence.
              const look = f.missing ? "box-missing" : result ? (wrong ? "box-wrong" : "box-ok") : `box-${confidenceBand(f.confidence)}`;
              return (
                <rect
                  key={f.path}
                  data-path={f.path}
                  x={x0 - pad}
                  y={y0 - pad}
                  width={x1 - x0 + 2 * pad}
                  height={y1 - y0 + 2 * pad}
                  role="button"
                  aria-pressed={selected === f.path}
                  tabIndex={-1}
                  aria-label={`${groupOf(f.path)}, ${labelOf(f.path)}: ${fmtValue(f.value)}${out ? ", not in output" : ""}${wrong ? `, ${result.status} against ground truth` : ""}`}
                  className={cx("box", look, out && "box-out", selected === f.path && "is-selected")}
                  onMouseEnter={() => setHover(f)}
                  onMouseLeave={() => setHover(null)}
                  onFocus={() => setHover(f)}
                  onBlur={() => setHover(null)}
                  onClick={() => { clicked.current = f.path; onSelect(f.path); }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onSelect(f.path);
                    }
                  }}
                />
              );
            })}
            {/* The selection is a ring around the box, so the box keeps its result colour. */}
            {(() => {
              const f = boxes.find((b) => b.path === selected);
              if (!f) return null;
              const [x0, y0, x1, y1] = f.bbox!;
              const pad = 0.012;
              return <rect className="box-ring" x={x0 - pad} y={y0 - pad} width={x1 - x0 + 2 * pad} height={y1 - y0 + 2 * pad} />;
            })()}
          </svg>
        )}
        {tip && tip.bbox && loaded === page && (
          <div className="box-tip" style={
            // Beside the box, on the side with more room, so it does not cover the boxes below.
            (tip.bbox[0] + tip.bbox[2]) / 2 < 0.5
              ? { left: `${Math.min(tip.bbox[2] * 100 + 1, 70)}%`, top: `${tip.bbox[1] * 100}%` }
              : { right: `${Math.min((1 - tip.bbox[0]) * 100 + 1, 70)}%`, top: `${tip.bbox[1] * 100}%` }
          }>
            <div className="small muted">{groupOf(tip.path)}: {labelOf(tip.path)}</div>
            <div className="box-tip-value">{tip.missing ? "nothing read here" : fmtValue(tip.value)}</div>
            <div className="small muted">
              {tip.missing ? "located by the template" : `confidence ${tip.confidence.toFixed(2)}`}
              {quarantined?.has(tip.path) && <span className="tone-bad">, not in output</span>}
              {truth?.get(tip.path) && truth.get(tip.path)!.status !== "correct" && (
                <span className="tone-bad">, expected {fmtValue(truth.get(tip.path)!.expected)}</span>
              )}
            </div>
          </div>
        )}
      </div>
      {truth && truth.size > 0 ? (
        <div className="viewer-legend small muted">
          <span><i className="sw sw-ok" />correct</span>
          <span><i className="sw sw-wrong" />wrong</span>
          <span><i className="sw sw-missing" />missing</span>
          <span><i className="sw sw-out" />not in output</span>
          <span><i className="sw sw-ring" />selected</span>
        </div>
      ) : (
        <div className="viewer-legend small muted">
          <span>Confidence:</span>
          <span><i className="sw sw-high" />0.90 and above</span>
          <span><i className="sw sw-mid" />0.75 to 0.90</span>
          <span><i className="sw sw-low" />below 0.75</span>
          <span><i className="sw sw-out" />not in output</span>
          <span><i className="sw sw-missing" />nothing read</span>
        </div>
      )}
    </div>
  );
}
