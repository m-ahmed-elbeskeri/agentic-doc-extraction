import type { InputHTMLAttributes } from "react";
import { useState } from "react";

/**
 * A text or number input that edits a draft and commits it on blur or Enter. Committing on every
 * keystroke would not work for a setting whose empty value means "use the profile's": clearing
 * the box to type a new value would put the profile's value straight back.
 */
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
