import { useEffect, useEffectEvent, useRef, useState } from "react";

import type { Field, FieldResult, PageInfo } from "@/api/types";
import { useImageStatus } from "@/hooks/useImageStatus";
import { usePageKeys } from "@/hooks/useKeys";
import { useLabels } from "@/hooks/useLabels";
import { activate, rovingKeys, rowFor } from "@/lib/a11y";
import { confidenceBand, isMistake } from "@/lib/fields";
import { cx, fmtValue, plural } from "@/lib/format";

import { Pager } from "./Pager";
import styles from "./PageViewer.module.css";
import { Segmented } from "./Segmented";
import { ViewerLegend } from "./ViewerLegend";

type Placed = Field & { bbox: NonNullable<Field["bbox"]> };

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
  const { groupOf, labelOf, fieldTitle } = useLabels();
  // The box hovered, with the page it is on: a page turn unmounts the boxes without a mouseleave,
  // so a hover from another page is simply not shown (derived, no reset needed).
  const [hovered, setHovered] = useState<{ field: Field; page: number } | null>(null);
  const hover = hovered?.page === page ? hovered.field : null;
  const setHover = (field: Field | null) => setHovered(field ? { field, page } : null);
  // A clicked box is already under the pointer: skip that one scroll, not later ones.
  const clicked = useRef<string | null>(null);
  const [fit, setFit] = useState<"page" | "width">("width");
  const overlay = useRef<SVGSVGElement>(null);
  const info = pages.find((p) => p.number === page);
  const boxes = fields
    .filter((f): f is Placed => f.page === page && Boolean(f.bbox))
    .sort((a, b) => a.bbox[1] - b.bbox[1] || a.bbox[0] - b.bbox[0]);
  const read = boxes.filter((f) => !f.missing).length;
  const selectedBox = boxes.find((b) => b.path === selected);
  const tipTruth = hover ? truth?.get(hover.path) : undefined;
  const aspect = info ? info.height / info.width : 1.414;
  const url = src(page);
  // A new run of the same page number is a new image: its boxes wait for it.
  const image = useImageStatus(url);
  const { ready, failed } = image;

  const imageFor = useEffectEvent(src);
  useEffect(() => {
    for (const n of [page - 1, page + 1]) if (n >= 1 && n <= pages.length) new Image().src = imageFor(n);
  }, [page, pages.length]);
  useEffect(() => {
    if (!selected || !ready) return;
    const fromClick = clicked.current === selected;
    clicked.current = null;
    if (fromClick) return;
    const rect = [...(overlay.current?.querySelectorAll<SVGRectElement>("rect[data-path]") ?? [])].find(
      (r) => r.dataset.path === selected,
    );
    // Instant: smooth scrolling is skipped in some embedded and background tabs.
    rect?.scrollIntoView({ block: "center", behavior: "auto" });
  }, [selected, ready, url]);

  // One Tab stop: Up/Down move through the boxes in reading order, Left/Right turn pages.
  const boxKeys = rovingKeys("rect[data-path]", {
    vertical: true,
    current: (group) => rowFor<SVGRectElement>(group, selected, "rect[data-path]"),
    onMove: (box) => {
      if (box.dataset.path) onSelect(box.dataset.path);
      box.focus(); // keyboard focus stays on the selected box, so assistive technology follows it
    },
  });

  const region = usePageKeys(page, pages.length, onPage);

  return (
    <div className={cx(styles["viewer"], fit === "page" && styles["fit-page"])} ref={region}>
      <Pager
        count={pages.length}
        page={page}
        onPage={onPage}
        className={styles["viewer-pager"]}
        describe={(n) => {
          const count = fields.filter((f) => f.page === n && f.bbox).length;
          const wrong = truth ? fields.filter((f) => f.page === n && isMistake(truth.get(f.path))).length : 0;
          return {
            note: `${count ? plural(count, "field") : "no fields read"}${wrong ? `, ${plural(wrong, "mistake")}` : ""}`,
            className: cx(count === 0 && styles["is-empty"], wrong > 0 && styles["has-issue"]),
          };
        }}
      >
        <span className={cx(styles["pager-note"], "muted small")}>
          {note
            ? `Page ${page}: ${note}`
            : `${plural(read, "field")}${boxes.length > read ? `, ${boxes.length - read} not read` : ""}`}
          <Segmented
            label="Zoom"
            value={fit}
            onChange={setFit}
            options={[
              { id: "page", content: "Fit page" },
              { id: "width", content: "Fit width" },
            ]}
          />
        </span>
      </Pager>
      <div className={cx(styles["viewer-canvas"], !ready && "is-loading")} style={{ aspectRatio: `1 / ${aspect}` }}>
        <img
          key={url}
          src={image.src}
          alt={`page ${page}`}
          draggable={false}
          onLoad={image.onLoad}
          onError={image.onError}
        />
        {!ready && (
          <div className={styles["canvas-loading"]} role={failed ? "alert" : undefined}>
            {failed ? `Page ${page} could not be loaded.` : `Loading page ${page}`}
          </div>
        )}
        {ready && (
          <svg
            ref={overlay}
            viewBox="0 0 1 1"
            preserveAspectRatio="none"
            className={styles["viewer-overlay"]}
            tabIndex={0}
            role="group"
            aria-label={`Fields on page ${page}. Up and down arrows move between them.`}
            onKeyDown={boxKeys}
          >
            {boxes.map((f) => {
              const [x0, y0, x1, y1] = f.bbox;
              const pad = 0.006; // easier to hit than the ink alone
              const out = quarantined?.has(f.path);
              const result = truth?.get(f.path);
              const wrong = isMistake(result);
              // With ground truth boxes show the result (confidence is in the tooltip), else confidence.
              const look = f.missing
                ? "box-missing"
                : result
                  ? wrong
                    ? "box-wrong"
                    : "box-ok"
                  : `box-${confidenceBand(f.confidence)}`;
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
                  aria-label={`${groupOf(f.path)}, ${labelOf(f.path)}: ${fmtValue(f.value)}${out ? ", not in output" : ""}${wrong && result ? `, ${result.status} against ground truth` : ""}`}
                  className={cx("box", look, out && "box-out", selected === f.path && "is-selected")}
                  onMouseEnter={() => setHover(f)}
                  onMouseLeave={() => setHover(null)}
                  onFocus={() => setHover(f)}
                  onBlur={() => setHover(null)}
                  onClick={() => {
                    clicked.current = f.path;
                    onSelect(f.path);
                  }}
                  onKeyDown={activate(() => onSelect(f.path))}
                />
              );
            })}
            {selectedBox && <SelectionRing bbox={selectedBox.bbox} />}
          </svg>
        )}
        {hover && hover.bbox && ready && (
          <div
            className={styles["box-tip"]}
            style={
              // On the roomier side, so it does not cover the boxes below.
              (hover.bbox[0] + hover.bbox[2]) / 2 < 0.5
                ? { left: `${Math.min(hover.bbox[2] * 100 + 1, 70)}%`, top: `${hover.bbox[1] * 100}%` }
                : { right: `${Math.min((1 - hover.bbox[0]) * 100 + 1, 70)}%`, top: `${hover.bbox[1] * 100}%` }
            }
          >
            <div className="small muted">{fieldTitle(hover.path)}</div>
            <div className={styles["box-tip-value"]}>{hover.missing ? "nothing read here" : fmtValue(hover.value)}</div>
            <div className="small muted">
              {hover.missing ? "located by the template" : `confidence ${hover.confidence.toFixed(2)}`}
              {quarantined?.has(hover.path) && <span className="tone-bad">, not in output</span>}
              {tipTruth && isMistake(tipTruth) && (
                <span className="tone-bad">, expected {fmtValue(tipTruth.expected)}</span>
              )}
            </div>
          </div>
        )}
      </div>
      <ViewerLegend truth={Boolean(truth && truth.size > 0)} />
    </div>
  );
}

/** A ring, so the selected box keeps its result colour. */
function SelectionRing({ bbox: [x0, y0, x1, y1] }: { bbox: Placed["bbox"] }) {
  const pad = 0.012;
  return (
    <rect
      className={styles["box-ring"]}
      x={x0 - pad}
      y={y0 - pad}
      width={x1 - x0 + 2 * pad}
      height={y1 - y0 + 2 * pad}
    />
  );
}
