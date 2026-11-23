// @vitest-environment node
/** Every page lays out its head one way, through components/ui/PageHead: a page (or a component
 *  that draws one, like the error page) that builds its own `page-head`, or a CSS Module that
 *  restyles it, is how one page's head came to differ. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const src = join(process.cwd(), "src");
const HEAD = join("components", "ui", "PageHead"); // the one that builds it
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)],
  );
const all = [...files(join(src, "views")), ...files(join(src, "components"))].filter((f) => !f.includes(HEAD));
const rel = (f: string) => f.slice(src.length + 1);

describe("page heads", () => {
  it("are all PageHead: no page or component builds its own", () => {
    const own = all
      .filter((f) => f.endsWith(".tsx") && !f.includes(".test."))
      .filter((f) => /className=["{][^>]*(?<![\w-])page-head(?![\w-])/.test(readFileSync(f, "utf8")));
    expect(own.map(rel)).toEqual([]);
  });

  it("are styled in one place: no other CSS Module restyles them", () => {
    const restyled = all
      .filter((f) => f.endsWith(".module.css"))
      .filter((f) => /\.page-(head|title|intro)\b/.test(readFileSync(f, "utf8")));
    expect(restyled.map(rel)).toEqual([]);
  });
});
