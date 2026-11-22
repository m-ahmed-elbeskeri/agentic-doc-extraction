import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { NeedsPerson, NotRecorded, TraceLinkView } from "./RunMarks";

describe("NotRecorded", () => {
  it("marks a figure the run did not record, saying why", () => {
    render(
      <p>
        <NotRecorded />
      </p>,
    );
    const mark = screen.getByTitle("Not recorded: this run predates the metric");
    expect(mark.textContent).toBe("—");
    expect(mark.className).toBe("null");
  });
});

describe("TraceLinkView", () => {
  it("links to the trace in a new tab, without handing it this page", () => {
    render(<TraceLinkView url="https://traces.example/t/1" />);
    const link = screen.getByRole("link", { name: "View trace" });
    expect(link.getAttribute("href")).toBe("https://traces.example/t/1");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noreferrer");
  });

  it.each([undefined, null, ""])("shows a dash, not a link, with no trace (%s)", (url) => {
    const { container } = render(<TraceLinkView url={url} />);
    expect(screen.queryByRole("link")).toBeNull();
    expect(container.textContent).toBe("-");
  });
});

describe("NeedsPerson", () => {
  it("says yes, as a warning, when a blocking issue is left", () => {
    render(<NeedsPerson yes />);
    const mark = screen.getByText("Needs a person: yes");
    expect(mark.className).toBe("tone-warn");
  });

  it("says no, quietly, when none is", () => {
    render(<NeedsPerson yes={false} />);
    expect(screen.getByText("Needs a person: no").className).toBe("muted");
  });

  it.each([undefined, null])("says it was not recorded, for a run that predates it (%s)", (yes) => {
    render(<NeedsPerson yes={yes} />);
    expect(screen.getByText("Needs a person: not recorded").className).toBe("muted");
  });
});
