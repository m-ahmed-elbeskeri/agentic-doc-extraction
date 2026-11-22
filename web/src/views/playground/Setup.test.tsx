import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { createJobs } from "@/session/jobs";
import { createPlaygroundStore } from "@/session/playgroundStore";
import { makeMeta } from "@/test/fixtures";

import { playgroundPage } from "./playground.test-utils";

const noSamples = makeMeta({ samples: [], default_sample: null });
const picker = () => screen.queryByRole("combobox", { name: "or use a sample" });
const drop = (name: string) =>
  fireEvent.drop(screen.getByRole("button", { name: /Drop a PDF/ }), {
    dataTransfer: { files: [new File(["%PDF"], name, { type: "application/pdf" })] },
  });

beforeEach(() => history.replaceState(null, "", "/#/playground"));

describe("Setup, the document", () => {
  it("offers the server's samples to pick from, and the sample back once a PDF is dropped", () => {
    const meta = makeMeta();
    render(playgroundPage(meta, createJobs(), createPlaygroundStore()));
    expect(picker()).toBeTruthy();
    drop("mine.pdf");
    expect(screen.getByRole("button", { name: "Remove mine.pdf and use the sample" })).toBeTruthy();
  });

  it("shows no sample picker when the server has no samples, nor offers one back", () => {
    render(playgroundPage(noSamples, createJobs(), createPlaygroundStore()));
    expect(picker()).toBeNull();
    expect(screen.queryByText("or use a sample")).toBeNull();
    drop("mine.pdf");
    fireEvent.click(screen.getByRole("button", { name: "Remove mine.pdf" }));
    expect(screen.getByText(/this server has no samples/)).toBeTruthy();
  });

  it("asks for a PDF lost on reload without pointing at samples the server does not have", () => {
    createPlaygroundStore().writeSetup({
      file: new File(["%PDF"], "lost.pdf"),
      sample: "",
      profile: "offline.yaml",
      overrides: {},
    });
    render(playgroundPage(noSamples, createJobs(), createPlaygroundStore())); // a new store: the page reloaded
    const status = screen.getByText(/lost\.pdf was chosen before the page reloaded/);
    expect(status.textContent).toMatch(/drop it again\.$/);
  });

  it("points at the samples for a lost PDF when the server has some", () => {
    createPlaygroundStore().writeSetup({
      file: new File(["%PDF"], "lost.pdf"),
      sample: "",
      profile: "offline.yaml",
      overrides: {},
    });
    render(playgroundPage(makeMeta(), createJobs(), createPlaygroundStore()));
    expect(screen.getByText(/lost\.pdf was chosen/).textContent).toMatch(/drop it again, or use a sample\.$/);
  });
});
