import type { RefObject } from "react";
import { useEffect, useMemo, useState } from "react";

import type { FieldResult } from "@/api/types";

import type { SectionOutline } from "./CaseViewTabs";

/** Px from window top a heading must pass to be "here"; below the rows' 60px scroll-margin-top, so a jump counts. */
const HERE_LINE = 90;

/** The sidebar's outline of a case's sections: mistakes per section, the one scrolled to (`here`), a jump.
 *  `active`: All fields is shown, so its headings can be watched and jumped to. A new `layout` (filters)
 *  re-reads the `[data-section]` headings in `body`, which move without a scroll. */
export function useSectionSpy(
  body: RefObject<HTMLElement | null>,
  sections: [string, FieldResult[]][],
  silent: ReadonlySet<string>,
  { active, layout }: { active: boolean; layout: string },
) {
  const outline: SectionOutline[] = useMemo(
    () =>
      sections.map(([name, fs]) => ({
        name,
        wrong: fs.filter((f) => f.status !== "correct").length,
        silent: fs.filter((f) => silent.has(f.path)).length,
      })),
    [sections, silent],
  );
  // Cleared once done, so showing All fields again later does not scroll back to it.
  const [jump, setJump] = useState<string | null>(null);
  const [here, setHere] = useState<string | null>(null);

  useEffect(() => {
    if (!jump || !active) return;
    // A timeout, not an animation frame: frames never run in a hidden tab.
    const t = setTimeout(() => {
      const heads = [...(body.current?.querySelectorAll<HTMLElement>("[data-section]") ?? [])];
      const head = heads.find((h) => h.dataset.section === jump);
      head?.scrollIntoView({ block: "start", behavior: "auto" });
      setHere(jump);
      setJump(null);
    }, 0);
    return () => clearTimeout(t);
  }, [body, jump, active]);

  useEffect(() => {
    if (!active) return;
    const spy = () => {
      const heads = [...(body.current?.querySelectorAll<HTMLElement>("[data-section]") ?? [])];
      let current = heads[0]?.dataset.section ?? null;
      for (const h of heads) if (h.getBoundingClientRect().top <= HERE_LINE) current = h.dataset.section ?? current;
      setHere(current);
    };
    spy();
    // At most once a frame: each read of heading positions forces a layout.
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        spy();
      });
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(frame);
    };
    // `layout` is unread on purpose: a new value re-reads headings a filter moved.
  }, [body, active, layout]);

  /** Scroll to a section once All fields shows it; the caller switches the view. */
  const jumpTo = (name: string) => setJump(name);
  return { outline, here: active ? here : null, jumpTo };
}
