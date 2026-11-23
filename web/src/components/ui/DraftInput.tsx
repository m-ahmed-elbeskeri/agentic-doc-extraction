import type { InputHTMLAttributes } from "react";
import { useState } from "react";

/** Commits its draft on blur or Enter: an empty setting means "use the profile's", so committing per
 *  keystroke would put the profile's value straight back when the box is cleared. */
export function DraftInput({
  value,
  onCommit,
  ...rest
}: { value: string; onCommit: (draft: string) => void } & Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "value" | "onChange" | "onBlur" | "onKeyDown"
>) {
  const [draft, setDraft] = useState<string | null>(null); // null: not editing, show `value`
  const commit = () => {
    if (draft !== null && draft !== value) onCommit(draft);
    setDraft(null);
  };
  return (
    <input
      {...rest}
      value={draft ?? value}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault(); // inside a form, Enter would submit it before the value lands
          commit();
        } else if (e.key === "Escape" && draft !== null) {
          setDraft(null);
        }
      }}
    />
  );
}
