/** A button that can be turned off without losing focus. A `disabled` button drops the focus of
 *  whoever pressed it to the page's body, where a screen reader loses its place. This one stays
 *  focusable, says it is off (aria-disabled) and ignores presses while `inactive`. */
import type { ButtonHTMLAttributes, MouseEvent, Ref } from "react";

export function AriaDisabledButton({
  inactive,
  onClick,
  className,
  ref,
  ...rest
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "disabled"> & { inactive: boolean; ref?: Ref<HTMLButtonElement> }) {
  const press = (e: MouseEvent<HTMLButtonElement>) => {
    if (inactive) {
      e.preventDefault(); // a submit button must not submit its form either
      return;
    }
    onClick?.(e);
  };
  return <button {...rest} ref={ref} className={className} aria-disabled={inactive || undefined} onClick={press} />;
}
