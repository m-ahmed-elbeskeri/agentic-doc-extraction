import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { makeMeta } from "../../../test/fixtures";
import { PipelineDiagram } from "./PipelineDiagram";

const planOf = (file: string) => makeMeta().profiles.find((p) => p.file === file)?.plan;
const offline = planOf("offline.yaml");
const hybrid = planOf("hybrid-cascade.yaml");

const agents = () => [...document.querySelectorAll<SVGGElement>("[data-agent]")];
const stops = () => agents().filter((a) => a.getAttribute("tabindex") === "0");

describe("PipelineDiagram", () => {
  it("is one Tab stop that the arrow keys move through, following focus", () => {
    render(<PipelineDiagram strategy="hybrid" plan={hybrid} />);
    const [first, second] = agents();
    expect(stops()).toEqual([first]);
    first!.focus();
    fireEvent.keyDown(first!, { key: "ArrowRight" });
    expect(document.activeElement).toBe(second);
    expect(stops()).toEqual([second]);
    fireEvent.keyDown(second!, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(first);
  });

  it("starts on the selected agent, and selects with Enter", () => {
    const onSelect = vi.fn();
    render(<PipelineDiagram strategy="rules" plan={offline} selected="layout" onSelect={onSelect} />);
    const [stop] = stops();
    expect(stop?.dataset.agent).toBe("layout");
    fireEvent.keyDown(stop!, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledWith(null); // the selected one: Enter clears it
    expect(agents().some((a) => a.dataset.agent === "vlm_extractor")).toBe(false); // off the offline path
  });

  it("says what an agent does in the server's own words, from the profile's plan", () => {
    render(<PipelineDiagram strategy="rules" plan={offline} selected="reconciler" />);
    const role = offline?.steps.find((s) => s.name === "reconciler")?.role;
    expect(role).toBeTruthy();
    expect(screen.getByText(role!, { selector: "p" })).toBeTruthy(); // the panel's, not the node's description
    // The steps as a list, which narrow screens show instead of the diagram (hidden here).
    expect(screen.getAllByRole("listitem", { hidden: true }).map((li) => li.textContent)).toEqual([
      "PDF",
      "OCR",
      "Layout",
      "Rules extractor",
      "Normalizer",
      "Reconciler",
      "Validator",
      "Synthesizer",
      "JSON",
    ]);
  });
});

describe("PipelineDiagram, an agent it has no place for", () => {
  it("draws it as a plain node, named and with its role, rather than leaving it out", () => {
    const plan = offline && {
      ...offline,
      steps: [...offline.steps, { name: "signature_checker", role: "Checks each signature against the register" }],
    };
    render(<PipelineDiagram strategy="rules" plan={plan} />);
    const node = screen.getByLabelText(/^Signature checker/);
    expect(node?.getAttribute("aria-label")).toBe("Signature checker: Checks each signature against the register");
    expect(node?.textContent).toContain("Signature checker");
  });
});
