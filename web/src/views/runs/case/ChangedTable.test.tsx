import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { makeFieldResult } from "../../../test/fixtures";
import { ChangedTable } from "./ChangedTable";

const now = makeFieldResult({
  path: "donor_details.surname",
  expected: "Smith",
  predicted: "Smith",
  status: "correct",
});
const before = makeFieldResult({
  path: "donor_details.surname",
  expected: "Smith",
  predicted: "Smyth",
  status: "wrong",
});
const added = makeFieldResult({
  path: "donor_details.forenames",
  expected: "Jane",
  predicted: null,
  status: "missing",
});

describe("ChangedTable", () => {
  it("says so when no field changed result", () => {
    render(<ChangedTable changed={[]} titles={null} onPage={() => {}} />);
    expect(screen.getByText("No field changed result against B.")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("shows each changed field with the expected value, A's read and B's, headed by the runs' titles", () => {
    render(
      <ChangedTable
        changed={[{ f: now, before }, { f: added }]}
        titles={{ now: "Run A", before: "Run B" }}
        onPage={() => {}}
      />,
    );
    const heads = screen.getAllByRole("columnheader").map((h) => (h.querySelector("button") ?? h).textContent);
    expect(heads.slice(0, 4)).toEqual(["Field", "Expected", "Run A", "Run B"]);
    const [first, second] = screen.getAllByRole("row").slice(1);
    expect(within(first!).getByText("Smyth")).toBeTruthy(); // B's wrong read
    expect(first!.textContent).toContain("Smith");
    expect(second!.querySelectorAll("td")[3]?.textContent).toBe("—"); // B has no result for it
  });

  it("locates a field on the page by its path", () => {
    const onPage = vi.fn();
    render(<ChangedTable changed={[{ f: now, before }]} titles={null} onPage={onPage} />);
    fireEvent.click(screen.getByRole("button", { name: /^Locate .* on the page$/ }));
    expect(onPage).toHaveBeenCalledWith("donor_details.surname");
  });
});
