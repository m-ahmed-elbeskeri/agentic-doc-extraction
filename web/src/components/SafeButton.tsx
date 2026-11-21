/** A button that can be turned off without losing keyboard focus. A `disabled` button drops the
 *  focus of whoever just pressed it (to the document body, where screen readers lose their
 *  place); this one stays focusable, says it is off (aria-disabled) and ignores presses. */
import type { ButtonHTMLAttributes, MouseEvent, Ref } from "react";

export function SafeButton({
  off,
  onClick,
  className,
  ref,
  ...rest
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "disabled"> & { off: boolean; ref?: Ref<HTMLButtonElement> }) {
  const press = (e: MouseEvent<HTMLButtonElement>) => {
    if (off) {
      e.preventDefault(); // a submit button must not submit its form either
      return;
    }
    onClick?.(e);
  };
  return <button {...rest} ref={ref} className={className} aria-disabled={off || undefined} onClick={press} />;
}
