// @vitest-environment node
import { describe, expect, it } from "vitest";

import { fmtLocalTime } from "@/lib/format";

import { provenanceLine, shortCommit, shortHash } from "./provenance";

describe("provenance", () => {
  it("says when, from which commit and in which version a run was made", () => {
    const line = provenanceLine({
      created_at: "2026-11-25T09:30:00",
      git_sha: "abc1234def5678",
      package_version: "1.4.0",
    });
    expect(line).toBe(`Made ${fmtLocalTime("2026-11-25T09:30:00")} from commit abc1234, version 1.4.0`);
  });

  it("says a commit had uncommitted changes, and leaves out what is not known", () => {
    expect(shortCommit("abc1234def+dirty")).toBe("abc1234 (with uncommitted changes)");
    expect(provenanceLine({ created_at: null, git_sha: "abc1234def", package_version: null })).toBe(
      "From commit abc1234",
    );
    expect(provenanceLine({ created_at: null, git_sha: null, package_version: "1.4.0" })).toBe("Version 1.4.0");
  });

  it("is nothing for a run saved before any of it was recorded", () => {
    expect(provenanceLine({ created_at: null, git_sha: null, package_version: null })).toBeNull();
    expect(provenanceLine({})).toBeNull();
  });

  it("cuts a hash to 12 characters", () => {
    expect(shortHash("0123456789abcdef")).toBe("0123456789ab");
    expect(shortHash("short")).toBe("short");
  });

  it("reads the server's UTC time in the reader's own zone, with or without its Z", () => {
    expect(fmtLocalTime("2026-11-25T09:30:00")).toBe(fmtLocalTime("2026-11-25T09:30:00Z"));
    expect(fmtLocalTime("2026-11-25T09:30:00Z")).toBe(
      new Date(Date.UTC(2026, 10, 25, 9, 30)).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }),
    );
    expect(fmtLocalTime("not a time")).toBe("not a time");
  });
});
