/** A page's h1: takes focus when its page opens, as a page load would, and if it unmounts while
 *  focused hands focus to the next title, never to the body. Also names the browser tab. */
import { useContext, useEffect, useLayoutEffect, useRef } from "react";

import { APP_NAME } from "@/domain/labels";
import { TitleFocus } from "@/hooks/titleFocus";
import { cx } from "@/lib/format";

export function PageTitle({ children, className }: { children: string; className?: string }) {
  const focus = useContext(TitleFocus);
  const self = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    const el = self.current;
    if (!focus || !el) return;
    if (focus.claim()) el.focus({ preventScroll: true });
    return () => {
      // Unmounted while focused (the loading title): the next title takes focus.
      if (document.activeElement === el) focus.pass();
    };
  }, [focus]);
  // The tab's title is the heading's text.
  const text = children.trim();
  useEffect(() => {
    document.title = text ? `${text} · ${APP_NAME}` : APP_NAME;
  }, [text]);
  return (
    <h1 ref={self} className={cx("page-title", className)} tabIndex={-1}>
      {children}
    </h1>
  );
}
