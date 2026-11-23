import { describe, expect, it } from "vitest";

import type { AddressAction, AddressState } from "./resultAddress";
import { askKey, decide } from "./resultAddress";

const idle: AddressState = {
  running: false,
  urlJob: null,
  heldId: null,
  written: null,
  gone: false,
  asked: null,
  errorCode: null,
};

// One row per rule in useResultAddress's header table, then the cases the page tests walk through.
const rows: [string, Partial<AddressState>, AddressAction][] = [
  // running: none
  ["a run going on never touches the URL", { running: true, urlJob: "j2", heldId: "j1", written: "j1" }, {}],
  ["a run going on does not fetch a link opened mid-run", { running: true, urlJob: "link" }, {}],
  ["a run going on does not write a new result's job either", { running: true, heldId: "new", written: "old" }, {}],
  // this mount's fetch failed job_gone: remember it gone, URL kept, not asked again
  [
    "the fetch asked for failed with job_gone: gone, URL kept",
    { urlJob: "j9", heldId: "j1", written: "j1", asked: askKey("j9", "j1"), errorCode: "job_gone" },
    { markGone: "j9" },
  ],
  [
    "a job_gone failure with no result held, after a reload",
    { urlJob: "j9", written: "j9", asked: askKey("j9", null), errorCode: "job_gone" },
    { markGone: "j9" },
  ],
  [
    "another failure of that fetch does not mark it gone (and it is not asked again)",
    { urlJob: "j9", heldId: "j1", written: "j1", asked: askKey("j9", "j1"), errorCode: "network" },
    {},
  ],
  [
    "a job_gone this mount did not ask for (another result held since) is not taken as the URL job's",
    { urlJob: "j9", heldId: "j2", written: "j1", asked: askKey("j9", "j1"), errorCode: "job_gone" },
    { fetch: "j9" },
  ],
  [
    "a job known gone is not asked for, and the URL is kept",
    { urlJob: "j9", heldId: "j1", written: "j1", gone: true },
    {},
  ],
  ["a job known gone, with nothing held (a reload): nothing", { urlJob: "j9", written: "j9", gone: true }, {}],
  // URL job is the one held: none, it becomes writtenJob
  ["the URL names the result held, already written: nothing", { urlJob: "j1", heldId: "j1", written: "j1" }, {}],
  [
    "the URL names the result a link fetched: it is adopted",
    { urlJob: "j2", heldId: "j2", written: "j1", asked: askKey("j2", "j1") },
    { markWritten: "j2" },
  ],
  // a result held, URL names no job: write it
  [
    "a held result the URL lost (the sidebar's plain #/playground) is written back",
    { heldId: "j7", written: "j7" },
    { markWritten: "j7", write: "j7" },
  ],
  ["a new result with no job in the URL is written", { heldId: "j1" }, { markWritten: "j1", write: "j1" }],
  // new result, URL not linked: write it
  [
    "a new result replaces the older job this tab wrote",
    { urlJob: "jx", heldId: "jy", written: "jx" },
    { markWritten: "jy", write: "jy" },
  ],
  [
    "a run that ended while the page was away wins over Back to the older URL",
    { urlJob: "jx", heldId: "jy", written: "jx", asked: null },
    { markWritten: "jy", write: "jy" },
  ],
  [
    "a new result replaces a URL naming a job known gone",
    { urlJob: "j9", heldId: "jy", written: "j1", gone: true },
    { markWritten: "jy", write: "jy" },
  ],
  // URL job not held (link, Back, reload): fetch it once per (job, result) per mount
  ["a reload: nothing held, the URL's job is fetched", { urlJob: "j7", written: "j7" }, { fetch: "j7" }],
  ["a link in a new tab is fetched", { urlJob: "link", written: "link" }, { fetch: "link" }],
  ["a link or Back to another job's result fetches it", { urlJob: "j2", heldId: "j1", written: "j1" }, { fetch: "j2" }],
  [
    "a link opened mid-run is fetched once the run ends, its URL kept over the run's result",
    { urlJob: "link", heldId: "mine", written: "prev" },
    { fetch: "link" },
  ],
  [
    "a job already asked for with this result held is not asked again",
    { urlJob: "j2", heldId: "j1", written: "j1", asked: askKey("j2", "j1") },
    {},
  ],
  [
    "a link back to a job fetched before is fetched again once another result is held",
    { urlJob: "jx", heldId: "jy", written: "jy", asked: askKey("jx", null) },
    { fetch: "jx" },
  ],
  // nothing to do
  ["nothing held and no job in the URL: nothing", {}, {}],
];

describe("decide (the result's job in the URL)", () => {
  it.each(rows)("%s", (_rule, state, action) => {
    expect(decide({ ...idle, ...state })).toEqual(action);
  });

  it("keys a fetch by the URL's job and the result held", () => {
    expect(askKey("j2", "j1")).not.toBe(askKey("j2", null));
    expect(askKey("j2", "j1")).not.toBe(askKey("j1", "j2"));
  });
});
