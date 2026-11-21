/** JSON text cut into pieces for highlighting, each with its class (none for punctuation and space). */
export interface JsonToken {
  t: string;
  c?: "j-key" | "j-str" | "j-bool" | "j-null" | "j-num";
}

// A string (and the colon after it, when it is a key), a boolean, null or a number.
const TOKEN = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false)\b|\b(null)\b|(-?\d+(?:\.\d+)?)/g;

/** `value` as indented JSON, in pieces that join back into exactly that text. */
export function jsonTokens(value: unknown): JsonToken[] {
  const text = JSON.stringify(value, null, 2);
  const out: JsonToken[] = [];
  let last = 0;
  for (const m of text.matchAll(TOKEN)) {
    const i = m.index;
    if (i > last) out.push({ t: text.slice(last, i) });
    if (m[1]) {
      out.push({ t: m[1], c: m[2] ? "j-key" : "j-str" });
      if (m[2]) out.push({ t: m[2] });
    } else if (m[3]) out.push({ t: m[3], c: "j-bool" });
    else if (m[4]) out.push({ t: m[4], c: "j-null" });
    else out.push({ t: m[5] ?? m[0], c: "j-num" });
    last = i + m[0].length;
  }
  out.push({ t: text.slice(last) });
  return out;
}
