/** The Playground's drop target for a PDF. */
import { useId, useRef, useState } from "react";

import { activate } from "@/lib/a11y";
import { cx } from "@/lib/format";

import styles from "./Dropzone.module.css";

/** Whether a file is a PDF, by its type or, when the system gives none, its name. */
export const isPdf = (f: File): boolean => f.type === "application/pdf" || (!f.type && /\.pdf$/i.test(f.name));

export function Dropzone({ onFile, file }: { onFile: (f: File) => void; file: File | null }) {
  const [over, setOver] = useState(false);
  // A dropped file that is not a PDF: `accept` only filters the file chooser, not drops.
  const [rejected, setRejected] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const noteId = useId();
  const open = () => input.current?.click();
  const take = (f: File | undefined) => {
    if (!f) return;
    if (!isPdf(f)) return setRejected(f.name);
    setRejected(null);
    onFile(f);
  };
  // The refusal is announced beside the zone, not inside it: a role=button's content is its
  // name, and an alert there would be read as part of the button.
  return (
    <>
      <div
        aria-describedby={rejected ? noteId : undefined}
        className={cx(styles["dropzone"], over && styles["is-over"], file && styles["has-file"])}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={(e) => {
          // Moving onto a child of the zone fires this too: only leaving the zone itself counts.
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          take(e.dataTransfer.files[0]);
        }}
        onClick={open}
        onKeyDown={(e) => activate(open)(e)}
        role="button"
        tabIndex={0}
      >
        <input
          ref={input}
          type="file"
          accept="application/pdf"
          hidden
          // open() clicks this input, and that click would bubble back to the zone and open it again.
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => take(e.target.files?.[0])}
        />
        {file ? (
          <>
            <span className={styles["dropzone-title"]}>{file.name}</span>
            <span className="muted small">{(file.size / 1024).toFixed(0)} KB, click to replace</span>
          </>
        ) : (
          <>
            <span className={styles["dropzone-title"]}>Drop a PDF here or click to choose</span>
            <span className="muted small">Scanned or digital</span>
          </>
        )}
      </div>
      {rejected && (
        <p id={noteId} className="small tone-bad" role="alert">
          {rejected} is not a PDF. Drop a PDF instead.
        </p>
      )}
    </>
  );
}
