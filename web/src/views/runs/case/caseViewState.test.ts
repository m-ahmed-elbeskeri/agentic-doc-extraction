// @vitest-environment node
import { describe, expect, it } from "vitest";

import type { EvalCase, FieldResult } from "../../../api/types";
import { STATUSES } from "../../../lib/fields";
import { nth } from "../../../test/nth";
import {
  caseViewReducer,
  INITIAL_LOCAL,
  pageViewOf,
  readAddress,
  shownView,
  stateFrom,
  toAddress,
  viewsFor,
} from "./caseViewState";

const field = (path: string, status: FieldResult["status"]) => ({ path, status }) as FieldResult;
const kase = { id: "a", fields: [field("donor.name", "wrong"), field("donor.dob", "correct")] } as EvalCase;
const params = (q: string) => new URLSearchParams(q);
const initialState = (p: URLSearchParams, c: EvalCase, fallback: Parameters<typeof stateFrom>[2]) =>
  stateFrom(p, c, fallback, INITIAL_LOCAL);

describe("case view and the address", () => {
  it("keeps a linked view the case cannot show yet, and shows the fallback meanwhile", () => {
    const s = initialState(params("vs=b&case=a&view=changed&field=donor.name"), kase, "mistakes");
    expect(s.view).toBe("changed");
    expect(s.focus).toBe("donor.name");
    expect(shownView(s.view, viewsFor(false), "mistakes")).toBe("mistakes"); // B still loading
    expect(shownView(s.view, viewsFor(true), "mistakes")).toBe("changed"); // B arrived
    // What goes back in the URL is the view asked for, not the fallback.
    expect(toAddress(s, kase.id)).toEqual({ case: "a", view: "changed", field: "donor.name", review: null });
  });

  it("round-trips through the address", () => {
    const s = { ...initialState(params(""), kase, "all"), flaggedOnly: true };
    const back = readAddress(new URLSearchParams(toAddress(s, "a") as Record<string, string>), kase);
    expect(back).toEqual({ view: "all", focus: null, flaggedOnly: true });
  });

  it("ignores another case's link, unknown views and fields", () => {
    expect(readAddress(params("case=b&view=page"), kase)).toBeNull();
    expect(readAddress(params("view=nonsense&field=nowhere"), kase)).toEqual({
      view: null,
      focus: null,
      flaggedOnly: false,
    });
    expect(initialState(params("view=nonsense"), kase, "all").view).toBe("all");
  });
});

describe("caseViewReducer", () => {
  const start = initialState(params(""), kase, "mistakes");

  it("shows a picked field in a view that has it", () => {
    const s = caseViewReducer(
      { ...start, filter: ["wrong"], flaggedOnly: true },
      { type: "pick", field: nth(kase.fields, 1), shown: "mistakes", changed: false, flagged: false },
    );
    expect(s).toMatchObject({ view: "all", focus: "donor.dob", flaggedOnly: false, pulse: 1 });
    expect(s.filter).toContain("correct");
  });

  it("leaves Changed for a field that did not change", () => {
    const pick = { type: "pick", field: nth(kase.fields, 0), shown: "changed", changed: false, flagged: true } as const;
    expect(caseViewReducer(start, pick).view).toBe("mistakes");
    expect(caseViewReducer(start, { ...pick, changed: true }).view).toBe("changed");
  });

  it("opens All fields unfiltered to jump to a section", () => {
    const s = caseViewReducer({ ...start, filter: [], flaggedOnly: true }, { type: "sections" });
    expect(s).toMatchObject({ view: "all", filter: STATUSES, flaggedOnly: false });
  });

  it("keeps the review filter in the address while another view is shown", () => {
    const s = caseViewReducer({ ...start, view: "all", flaggedOnly: true }, { type: "view", view: "mistakes" });
    expect(toAddress(s, "a")).toMatchObject({ view: "mistakes", review: "1" });
    expect(stateFrom(params("view=all&review=1"), kase, "mistakes", INITIAL_LOCAL).flaggedOnly).toBe(true);
  });
});

describe("the page view following the focused field", () => {
  const start = { ...initialState(params(""), kase, "page"), focus: "donor.name" };
  const turned = caseViewReducer(start, { type: "pageView", page: 3, scope: "all" });

  it("keeps a page turned by hand while the field stays focused", () => {
    expect(turned.pageChoice).toEqual({ focus: "donor.name", page: 3, scope: "all" });
    expect(pageViewOf(turned.pageChoice, "donor.name", "wrong")).toEqual({ page: 3, scope: "all" });
    const again = caseViewReducer(turned, { type: "focus", path: "donor.name" }); // the same field
    expect(pageViewOf(again.pageChoice, "donor.name", "wrong").page).toBe(3);
  });

  it("follows another field picked, there and back, keeping the list chosen", () => {
    const other = caseViewReducer(turned, { type: "focus", path: "donor.dob" });
    expect(pageViewOf(other.pageChoice, "donor.dob", "wrong")).toEqual({ page: null, scope: "all" });
    const back = caseViewReducer(other, { type: "focus", path: "donor.name" });
    expect(pageViewOf(back.pageChoice, "donor.name", "wrong")).toEqual({ page: null, scope: "all" });
  });

  it("lists every field for one that Not correct leaves out, and follows a field the address names", () => {
    expect(pageViewOf(null, "donor.dob", "correct")).toEqual({ page: null, scope: "all" });
    expect(pageViewOf(null, "extra.field", undefined).scope).toBe("all"); // no ground truth
    expect(pageViewOf(null, "donor.name", "wrong")).toEqual({ page: null, scope: "issues" });
    expect(pageViewOf(null, null, undefined)).toEqual({ page: null, scope: "issues" });
    // Back or a link moves the focus without the reducer: the choice is for another field.
    expect(pageViewOf(turned.pageChoice, "donor.dob", "correct")).toEqual({ page: null, scope: "all" });
  });

  it("starts afresh in another view, as opening the page view always has", () => {
    const away = caseViewReducer(turned, { type: "view", view: "all" });
    expect(away.pageChoice).toBeNull();
    expect(caseViewReducer(turned, { type: "locate", path: "donor.dob" }).pageChoice).toEqual({
      focus: "donor.name",
      page: null,
      scope: "all",
    }); // already on the page view: only the page goes
  });
});
