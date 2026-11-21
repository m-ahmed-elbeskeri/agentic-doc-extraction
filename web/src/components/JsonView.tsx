import { Fragment, useMemo } from "react";

const TOKEN = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false)\b|\b(null)\b|(-?\d+(?:\.\d+)?)/g;

/** Small dependency-free JSON syntax highlighter. */
export function JsonView({ value }: { value: unknown }) {
  const parts = useMemo(() => {
    const text = JSON.stringify(value, null, 2);
    const out: { t: string; c?: string }[] = [];
    let last = 0;
    for (const m of text.matchAll(TOKEN)) {
      const i = m.index ?? 0;
      if (i > last) out.push({ t: text.slice(last, i) });
      if (m[1]) {
        out.push({ t: m[1], c: m[2] ? "j-key" : "j-str" });
        if (m[2]) out.push({ t: m[2] });
      } else if (m[3]) out.push({ t: m[3], c: "j-bool" });
      else if (m[4]) out.push({ t: m[4], c: "j-null" });
      else out.push({ t: m[5], c: "j-num" });
      last = i + m[0].length;
    }
    out.push({ t: text.slice(last) });
    return out;
  }, [value]);

  return (
    <pre className="json">
      {parts.map((p, i) =>
        p.c ? (
          <span key={i} className={p.c}>
            {p.t}
          </span>
        ) : (
          <Fragment key={i}>{p.t}</Fragment>
        ),
      )}
    </pre>
  );
}
