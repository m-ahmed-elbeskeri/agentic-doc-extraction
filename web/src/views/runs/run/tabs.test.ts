// @vitest-environment node
import { describe, expect, it } from "vitest";

import { tabFrom } from "./helpers";

describe("tabFrom", () => {
  it("opens the tab the address names, Fields for a link to a view, else Summary", () => {
    expect(tabFrom(new URLSearchParams("tab=config"))).toBe("config");
    expect(tabFrom(new URLSearchParams("view=page"))).toBe("fields");
    expect(tabFrom(new URLSearchParams("tab=nonsense"))).toBe("summary");
    expect(tabFrom(new URLSearchParams(""))).toBe("summary");
  });
});
