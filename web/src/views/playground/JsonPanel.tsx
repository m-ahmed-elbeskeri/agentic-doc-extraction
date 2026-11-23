import { useEffect, useState } from "react";

import type { ExtractResponse } from "@/api/types";
import { JsonView } from "@/components/domain/JsonView";
import { messageOf } from "@/lib/errors";
import { cx } from "@/lib/format";

export function JsonPanel({ result }: { result: ExtractResponse }) {
  // What the last copy did: "Copied" for a moment, or why it failed, until the next try.
  const [copy, setCopy] = useState<{ ok: boolean; note: string } | null>(null);
  useEffect(() => {
    if (!copy?.ok) return;
    const timer = setTimeout(() => setCopy(null), 2000);
    return () => clearTimeout(timer);
  }, [copy]);

  const download = (name: string, data: unknown) => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    // Attached while clicked (some browsers ignore a detached link); revoked after this task, since
    // revoking at once can remove the URL before the download starts.
    a.hidden = true;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };
  const copyDocument = async () => {
    try {
      // Missing outside a secure context (plain http to another host), whatever the types say.
      const clipboard = navigator.clipboard as Clipboard | undefined;
      if (!clipboard) throw new Error("the browser allows no clipboard on this page");
      await clipboard.writeText(JSON.stringify(result.document, null, 2));
      setCopy({ ok: true, note: "Copied" });
    } catch (e) {
      setCopy({ ok: false, note: `Could not copy: ${messageOf(e)}` });
    }
  };
  const stem = result.filename.replace(/\.pdf$/i, "");
  return (
    <div>
      <div className="row gap">
        <button type="button" onClick={() => download(`${stem}.json`, result.document)}>
          Download JSON
        </button>
        <button type="button" onClick={() => download(`${stem}.report.json`, result.report)}>
          Download run report
        </button>
        <button type="button" onClick={() => void copyDocument()}>
          Copy
        </button>
        <span role="status" className={cx("small", copy && !copy.ok ? "tone-bad" : "muted")}>
          {copy?.note}
        </span>
      </div>
      <JsonView value={result.document} />
    </div>
  );
}
