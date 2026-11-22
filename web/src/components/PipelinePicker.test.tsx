import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";

import type { ProfileInfo, TunableValues } from "../api/types";
import { makeMeta, makeProfile } from "../test/fixtures";
import { PipelinePicker } from "./PipelinePicker";

const profile = (file: string, strategy: ProfileInfo["strategy"], extra: Partial<ProfileInfo> = {}): ProfileInfo =>
  makeProfile({
    file,
    name: file.replace(".yaml", ""),
    description: "",
    strategy,
    values: { "ocr.dpi": 200, "vlm.model": "m1" },
    ...extra,
  });

const meta = makeMeta({
  profiles: [
    profile("zeta.yaml", "rules"),
    profile("offline.yaml", "rules"),
    profile("hybrid.yaml", "hybrid", { ready: false }),
    profile("cloud.yaml", "hybrid", {
      values: { "ocr.dpi": 200, "vlm.model": "m1", "ocr.cross_check": false, "vlm.effort": "low" },
    }),
    profile("tracing-x.yaml", "rules", { tracing: true }),
  ],
  profile_order: ["offline.yaml"],
  tunables: [
    { key: "ocr.dpi", label: "DPI", type: "number", group: "OCR" },
    { key: "vlm.model", label: "Model", type: "text", group: "Model", model_only: true },
    { key: "ocr.cross_check", label: "Cross-check", type: "bool", group: "OCR" },
    {
      key: "vlm.effort",
      label: "Effort",
      type: "select",
      group: "Model",
      model_only: true,
      options: ["low", { value: "high", label: "High effort" }],
    },
  ],
});

function Picker({ file = "offline.yaml" }: { file?: string }) {
  const [overrides, setOverrides] = useState<TunableValues>({});
  return (
    <>
      <PipelinePicker
        meta={meta}
        profile={file}
        onProfile={() => {}}
        overrides={overrides}
        onOverrides={setOverrides}
      />
      <output>{JSON.stringify(overrides)}</output>
    </>
  );
}

describe("PipelinePicker", () => {
  it("lets a number be cleared and retyped, committing on blur", () => {
    render(<Picker />);
    const dpi = screen.getByLabelText<HTMLInputElement>("DPI");
    fireEvent.change(dpi, { target: { value: "" } });
    expect(dpi.value).toBe(""); // stays empty while typing, not snapped back to 200
    fireEvent.change(dpi, { target: { value: "300" } });
    expect(screen.getByRole("status").textContent).toBe("{}"); // not committed yet
    fireEvent.blur(dpi);
    expect(screen.getByRole("status").textContent).toBe('{"ocr.dpi":300}');
  });

  it("puts the profile's value back when an empty box is committed", () => {
    render(<Picker />);
    const dpi = screen.getByLabelText<HTMLInputElement>("DPI");
    fireEvent.change(dpi, { target: { value: "300" } });
    fireEvent.keyDown(dpi, { key: "Enter" });
    expect(screen.getByRole("status").textContent).toBe('{"ocr.dpi":300}');
    fireEvent.change(dpi, { target: { value: "" } });
    fireEvent.keyDown(dpi, { key: "Enter" });
    expect(screen.getByRole("status").textContent).toBe("{}");
    expect(dpi.value).toBe("200");
  });

  it("commits a text setting on blur, and a checkbox or a choice at once", () => {
    render(<Picker file="cloud.yaml" />);
    const model = screen.getByLabelText<HTMLInputElement>("Model");
    fireEvent.change(model, { target: { value: "m2" } });
    expect(screen.getByRole("status").textContent).toBe("{}");
    fireEvent.blur(model);
    expect(screen.getByRole("status").textContent).toBe('{"vlm.model":"m2"}');
    fireEvent.click(screen.getByLabelText("Cross-check"));
    fireEvent.change(screen.getByLabelText("Effort"), { target: { value: "high" } });
    expect(JSON.parse(screen.getByRole("status").textContent)).toEqual({
      "vlm.model": "m2",
      "ocr.cross_check": true,
      "vlm.effort": "high",
    });
    expect(screen.getByRole("option", { name: "High effort" })).toBeTruthy();
    expect(screen.getByText("(3 changed)")).toBeTruthy();
    // The model shown with the profile follows the setting.
    expect(screen.getAllByText("m2").length).toBeGreaterThan(0);
  });

  it("drops a setting set back to the profile's value, and resets them all", () => {
    render(<Picker file="cloud.yaml" />);
    const model = screen.getByLabelText<HTMLInputElement>("Model");
    fireEvent.change(model, { target: { value: "m2" } });
    fireEvent.blur(model);
    fireEvent.change(model, { target: { value: "m1" } }); // the profile's own
    fireEvent.blur(model);
    expect(screen.getByRole("status").textContent).toBe("{}");
    fireEvent.click(screen.getByLabelText("Cross-check"));
    fireEvent.click(screen.getByRole("button", { name: "Reset to profile" }));
    expect(screen.getByRole("status").textContent).toBe("{}");
    expect(screen.queryByRole("button", { name: "Reset to profile" })).toBeNull();
  });

  it("hides the model settings for an offline profile, saying why", () => {
    render(<Picker />);
    expect(screen.getByText(/offline pipelines make no model calls/)).toBeTruthy();
    expect(screen.queryByLabelText("Model")).toBeNull();
    expect(screen.queryByLabelText("Effort")).toBeNull();
    expect(screen.getByLabelText("Cross-check")).toBeTruthy();
  });
});
