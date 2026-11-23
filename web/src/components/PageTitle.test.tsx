import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { APP_NAME } from "@/hooks/titleFocus";

import { PageTitle } from "./PageTitle";

describe("PageTitle", () => {
  it("names the browser tab after the page, and follows it when it changes", () => {
    const { rerender } = render(<PageTitle>Runs</PageTitle>);
    expect(document.title).toBe(`Runs · ${APP_NAME}`);
    rerender(<PageTitle>Haiku review, threshold 0.9</PageTitle>);
    expect(document.title).toBe("Haiku review, threshold 0.9 · Agentic Extractor");
  });
});
