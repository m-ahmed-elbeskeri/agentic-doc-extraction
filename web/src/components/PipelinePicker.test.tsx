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
    profile("tracing-x.yaml", "rules", { tracing: true }),
  ],
  profile_order: ["offline.yaml"],
  tunables: [
    { key: "ocr.dpi", label: "DPI", type: "number", group: "OCR" },
    { key: "vlm.model", label: "Model", type: "text", group: "Model", model_only: true },
  ],
});

function Picker() {
  const [overrides, setOverrides] = useState<TunableValues>({});
  return (
    <>
      <PipelinePicker
        meta={meta}
        profile="offline.yaml"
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
});
