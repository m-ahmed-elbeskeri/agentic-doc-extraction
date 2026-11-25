import { useEffect, useEffectEvent, useRef } from "react";

/** Focus after the user opens or closes something: once the change has rendered, `target(open)` gets
 *  it (null leaves focus where it is). Only after a call to the returned function, never on the first
 *  render or when `open` changes another way, so focus does not jump on its own. Call the returned
 *  function in place of `setOpen`. */
export function useFocusOnToggle(
  open: boolean,
  setOpen: (next: boolean) => void,
  target: (open: boolean) => HTMLElement | null,
): (next: boolean) => void {
  const asked = useRef(false);
  const focus = useEffectEvent((now: boolean) => target(now)?.focus());
  useEffect(() => {
    if (!asked.current) return;
    asked.current = false;
    focus(open);
  }, [open]);
  return (next: boolean) => {
    // Only a real change renders with a new `open`; a call that changes nothing must not leave the
    // request standing, or focus would jump at some later, unrelated toggle.
    if (next !== open) asked.current = true;
    setOpen(next);
  };
}
