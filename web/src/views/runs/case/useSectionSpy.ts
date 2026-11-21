import type { RefObject } from "react";
import { useEffect, useMemo, useState } from "react";

import type { FieldResult } from "../../../api/types";
import type { SectionOutline } from "./CaseViewTabs";

/** Px from the top of the window: a section is "here" once its heading passes this line. Below
 *  the 60px scroll-margin-top of `.field-table tr` (runs.module.css), so a section jumped to, which
 *  lands its heading there, counts as here. */
const HERE_LINE = 90;

/**
 * The sidebar's outline of a case's form sections (`sections`, named as the tables' headings are):
 * each with its mistakes, the one scrolled to (`here`), and a jump to one. Section headings are
 * the `[data-section]` rows inside `body`, drawn while `shown` (All fields); the scroll position
 * is followed while `listening`.
 * `layout` names what changes the rows (the filters): a new value re-reads where the headings are,
 * since a filter moves them without any scroll.
 */
export function useSectionSpy(
  body: RefObject<HTMLElement | null>,
  sections: [string, FieldResult[]][],
  silent: ReadonlySet<string>,
  { shown, listening, layout }: { shown: boolean; listening: boolean; layout: string },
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
  // The section to scroll to once All fields shows it; cleared once done, so showing All fields
  // again later (after another view) does not scroll back to it.
  const [jump, setJump] = useState<string | null>(null);
  const [here, setHere] = useState<string | null>(null);

  useEffect(() => {
    if (!jump || !shown) return;
    // After the table renders (a timeout, not an animation frame: those never run in a hidden tab).
    const t = setTimeout(() => {
      const heads = [...(body.current?.querySelectorAll<HTMLElement>("[data-section]") ?? [])];
      const head = heads.find((h) => h.dataset.section === jump);
      head?.scrollIntoView({ block: "start", behavior: "auto" });
      setHere(jump);
      setJump(null);
    }, 0);
    return () => clearTimeout(t);
  }, [body, jump, shown]);

  useEffect(() => {
    if (!listening) return;
    // The last heading at or above the line; the first while none has reached it.
    const spy = () => {
      const heads = [...(body.current?.querySelectorAll<HTMLElement>("[data-section]") ?? [])];
      let current = heads[0]?.dataset.section ?? null;
      for (const h of heads) if (h.getBoundingClientRect().top <= HERE_LINE) current = h.dataset.section ?? current;
      setHere(current);
    };
    spy();
    // At most once a frame: a scroll fires many events a frame, and each read of where the
    // headings are forces a layout. (No frames run in a hidden tab, but nothing scrolls there.)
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
    // `layout` is not read here, on purpose: a new value runs this again, so the headings a
    // filter moved (with no scroll) are read again.
  }, [body, listening, layout]);

  /** Scroll to a section once All fields shows it (the caller switches the view). */
  const jumpTo = (name: string) => setJump(name);
  // Nothing is "here" while the outline is not following the scroll (another view is shown).
  return { outline, here: listening ? here : null, jumpTo };
}
