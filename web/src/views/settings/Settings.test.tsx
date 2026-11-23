import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { api } from "@/api/client";
import type { EnvState, ProfileInfo, Strategy } from "@/api/types";
import { makeMeta, makeProfile } from "@/test/fixtures";

import { SettingsPage } from ".";

const profile = (file: string, name: string, strategy: Strategy, tracing = false): ProfileInfo =>
  makeProfile({
    file,
    name,
    description: "",
    strategy,
    model: "claude-x",
    tracing,
    values: {},
  });
const meta = makeMeta({
  profiles: [
    profile("vlm.yaml", "Vision", "vlm"),
    profile("offline.yaml", "Offline", "rules"),
    profile("tracing-phoenix.yaml", "Tracing to Phoenix", "rules", true),
  ],
  tracing: { enabled: false, endpoint: "http://localhost:6006" },
});
const env: EnvState = {
  editable: false,
  dotenv: ".env",
  root: "agentic-doc-extraction", // the project folder's name, not its path
  vars: [
    {
      name: "ANTHROPIC_API_KEY",
      group: "Model providers",
      secret: true,
      editable: true,
      help: "",
      set: true,
      preview: "sk-…12",
      source: ".env",
    },
    {
      name: "AGX_CONFIGS_DIR",
      group: "Folders",
      secret: false,
      editable: true,
      help: "",
      set: false,
      preview: null,
      source: null,
      kind: "dir",
    },
  ],
};

describe("Settings", () => {
  it("lists the keys by group, the folders, the profiles in picker order and the tracing destinations", async () => {
    vi.spyOn(api, "env").mockResolvedValue(env);
    render(<SettingsPage meta={meta} />);
    expect(await screen.findByRole("heading", { name: "Model providers" })).toBeTruthy();
    expect(screen.getByText(/Read only/)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Folders" })).toBeTruthy();
    expect(
      screen.getByText((_text, el) => el?.tagName === "SPAN" && el.textContent?.startsWith("Relative paths") === true)
        .textContent,
    ).toBe(
      "Relative paths are relative to the project folder (agentic-doc-extraction). A change applies to the next request.",
    );
    const [profiles, destinations] = screen.getAllByRole("table");
    if (!profiles || !destinations) throw new Error("expected the profiles and tracing tables");
    const names = within(profiles)
      .getAllByRole("row")
      .slice(1)
      .map((r) => r.firstElementChild?.textContent);
    expect(names).toEqual(["Offline", "Vision"]); // offline first, tracing profiles apart
    expect(within(destinations).getByText("Phoenix")).toBeTruthy();
  });

  it("names the keys the tracing destinations read, as the server explains them", async () => {
    const langsmith = {
      ...env.vars[0]!,
      name: "LANGSMITH_API_KEY",
      group: "Tracing",
      help: "Read by tracing-langsmith.yaml.",
    };
    vi.spyOn(api, "env").mockResolvedValue({ ...env, vars: [...env.vars, langsmith] });
    render(<SettingsPage meta={meta} />);
    const tracing = (await screen.findByRole("heading", { name: "Tracing", level: 2 })).closest("section")!;
    expect(within(tracing).getByRole("listitem").textContent).toBe(
      "LANGSMITH_API_KEY: Read by tracing-langsmith.yaml.",
    );
  });

  it("says why the environment could not be read", async () => {
    vi.spyOn(api, "env").mockRejectedValue(new Error("403 Forbidden"));
    render(<SettingsPage meta={meta} />);
    expect((await screen.findByText("403 Forbidden")).className).toBe("alert");
  });

  it("shows the server's answer to the save, without asking for the environment again", async () => {
    const key = (preview: string | null) => ({ ...env.vars[0]!, set: preview !== null, preview });
    const before: EnvState = { ...env, editable: true, vars: [key(null)] };
    const getEnv = vi.spyOn(api, "env").mockResolvedValue(before);
    render(<SettingsPage meta={meta} />);
    fireEvent.change(await screen.findByLabelText("ANTHROPIC_API_KEY value"), { target: { value: "sk-new" } });
    vi.spyOn(api, "setEnv").mockResolvedValue({ ...before, vars: [key("sk-…ew")] });
    fireEvent.click(screen.getByRole("button", { name: "Save for this session" }));
    expect(await screen.findByText("sk-…ew, from .env")).toBeTruthy();
    await new Promise((r) => setTimeout(r, 0));
    expect(getEnv).toHaveBeenCalledTimes(1); // the PUT's answer is the new environment
  });
});
