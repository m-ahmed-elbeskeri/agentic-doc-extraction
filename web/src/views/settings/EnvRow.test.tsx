import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { EnvVar } from "@/api/types";
import { FoldersProvider } from "@/hooks/useFolders";
import { makeEnvVar } from "@/test/fixtures";

import { EnvRow } from "./EnvRow";

const key = (extra: Partial<EnvVar> = {}): EnvVar =>
  makeEnvVar({ name: "OPENAI_API_KEY", group: "Model providers", secret: true, editable: true, help: "", ...extra });
const input = () => screen.getByLabelText<HTMLInputElement>("OPENAI_API_KEY value");

describe("EnvRow", () => {
  it("saves a value for the session, or also to .env, then clears the box", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<EnvRow v={key()} editable dotenv=".env" onSave={onSave} profiles={[]} />);
    expect(screen.queryByRole("button", { name: /Save/ })).toBeNull(); // nothing typed yet
    fireEvent.change(input(), { target: { value: "sk-123" } });
    fireEvent.click(screen.getByLabelText("Also write OPENAI_API_KEY to .env"));
    fireEvent.click(screen.getByRole("button", { name: "Save and write to .env" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Saved to .env."));
    expect(screen.getByRole("status").className).toContain("muted");
    expect(onSave).toHaveBeenCalledWith("OPENAI_API_KEY", "sk-123", true);
    expect(input().value).toBe("");
    // The next value starts for this session only again.
    fireEvent.change(input(), { target: { value: "sk-456" } });
    expect(screen.getByLabelText<HTMLInputElement>("Also write OPENAI_API_KEY to .env").checked).toBe(false);
  });

  it("shows the server's objection beside the field and keeps the value", async () => {
    const onSave = vi.fn().mockRejectedValue(new Error("the key is malformed"));
    render(<EnvRow v={key()} editable dotenv=".env" onSave={onSave} profiles={[]} />);
    fireEvent.change(input(), { target: { value: "nope" } });
    fireEvent.click(screen.getByRole("button", { name: "Save for this session" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("the key is malformed"));
    expect(screen.getByRole("status").className).toContain("tone-bad"); // an error reads as one
    expect(onSave).toHaveBeenCalledWith("OPENAI_API_KEY", "nope", false);
    expect(input().value).toBe("nope");
  });

  it("turns its buttons off while a save is on its way, so it is sent once, keeping focus", async () => {
    let answer!: () => void;
    const onSave = vi.fn(() => new Promise<void>((resolve) => (answer = () => resolve())));
    render(
      <EnvRow
        v={key({ set: true, preview: "sk-1", source: "environment" })}
        editable
        dotenv=".env"
        onSave={onSave}
        profiles={[]}
      />,
    );
    const user = userEvent.setup();
    await user.type(input(), "sk-2");
    await user.click(screen.getByRole("button", { name: "Save for this session" }));
    const saving = screen.getByRole<HTMLButtonElement>("button", { name: "Saving" });
    expect(saving.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(saving); // off, but still focused
    expect(screen.getByRole("button", { name: "Clear" }).getAttribute("aria-disabled")).toBe("true");
    await user.click(saving);
    await user.click(screen.getByRole("button", { name: "Clear" }));
    fireEvent.submit(saving.closest("form")!); // Enter in the box, mid-save
    expect(onSave).toHaveBeenCalledTimes(1);
    answer();
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Set for this server session."));
    expect(screen.getByRole("button", { name: "Clear" }).getAttribute("aria-disabled")).toBeNull();
    // The Save button went with the value it saved: focus is in the box, not on the page.
    expect(screen.queryByRole("button", { name: /Save/ })).toBeNull();
    expect(document.activeElement).toBe(input());
  });

  it("asks before a clear rewrites .env, sends nothing on Cancel, and clears it there on Confirm", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(
      <EnvRow
        v={key({ set: true, preview: "sk-1...23", source: ".env" })}
        editable
        dotenv=".env"
        onSave={onSave}
        profiles={[]}
      />,
    );
    expect(screen.getByText("sk-1...23, from .env")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    const question = screen.getByRole("alertdialog", { name: "Remove OPENAI_API_KEY from .env?" });
    expect(question.textContent).toMatch(/deletes OPENAI_API_KEY from the .env file on disk/);
    expect(document.activeElement).toBe(within(question).getByRole("button", { name: "Cancel" })); // the safe answer
    fireEvent.click(within(question).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Cleared."));
    expect(onSave).toHaveBeenCalledWith("OPENAI_API_KEY", null, true);
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("clears a value not from .env (the environment, or set this session) without asking", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(
      <EnvRow
        v={key({ set: true, preview: "sk-1...23", source: "environment" })}
        editable
        dotenv=".env"
        onSave={onSave}
        profiles={[]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Cleared."));
    expect(onSave).toHaveBeenCalledWith("OPENAI_API_KEY", null, false);
  });

  it("has its status region in place before there is anything to say", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<EnvRow v={key()} editable dotenv=".env" onSave={onSave} profiles={[]} />);
    expect(screen.getByRole("status").textContent).toBe("");
    fireEvent.change(input(), { target: { value: "sk-123" } });
    fireEvent.click(screen.getByRole("button", { name: "Save for this session" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Set for this server session."));
  });

  it("keeps focus in the row when a clear takes the Clear button away", async () => {
    const v = key({ set: true, preview: "sk-1...23", source: ".env" });
    const onSave = vi.fn().mockResolvedValue(undefined);
    const { rerender } = render(<EnvRow v={v} editable dotenv=".env" onSave={onSave} profiles={[]} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Clear" }));
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Cleared."));
    rerender(<EnvRow v={{ ...v, set: false }} editable dotenv=".env" onSave={onSave} profiles={[]} />);
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
    expect(document.activeElement).toBe(input());
  });

  it("offers the default profile from the configs folder the server uses now", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    const profile = key({ name: "AGX_CONFIG", secret: false });
    render(
      <FoldersProvider value={{ configs_dir: "profiles", suite_dir: "evals", reports_dir: "evals/reports" }}>
        <EnvRow v={profile} editable dotenv=".env" onSave={onSave} profiles={["offline.yaml"]} />
      </FoldersProvider>,
    );
    fireEvent.change(screen.getByLabelText("AGX_CONFIG value"), { target: { value: "profiles/offline.yaml" } });
    fireEvent.click(screen.getByRole("button", { name: "Save for this session" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith("AGX_CONFIG", "profiles/offline.yaml", false));
  });

  it("drops the last save's outcome when another profile is chosen, as typing does", async () => {
    const onSave = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("no such profile"));
    const profile = key({ name: "AGX_CONFIG", secret: false });
    render(
      <FoldersProvider value={{ configs_dir: "profiles", suite_dir: "evals", reports_dir: "evals/reports" }}>
        <EnvRow v={profile} editable dotenv=".env" onSave={onSave} profiles={["offline.yaml", "cloud.yaml"]} />
      </FoldersProvider>,
    );
    const select = () => screen.getByLabelText("AGX_CONFIG value");
    fireEvent.change(select(), { target: { value: "profiles/offline.yaml" } });
    fireEvent.click(screen.getByRole("button", { name: "Save for this session" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Set for this server session."));
    fireEvent.change(select(), { target: { value: "profiles/cloud.yaml" } });
    expect(screen.getByRole("status").textContent).toBe(""); // the "done" was about the other profile
    fireEvent.click(screen.getByRole("button", { name: "Save for this session" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("no such profile"));
    fireEvent.change(select(), { target: { value: "profiles/offline.yaml" } });
    expect(screen.getByRole("status").textContent).toBe(""); // nor does the refusal stay
  });
});

describe("Settings and the API token", () => {
  it("shows whether it is set, but never offers to change it", () => {
    const v = makeEnvVar({
      name: "AGX_API_TOKEN",
      secret: true,
      editable: false,
      set: true,
      preview: "s3...t",
      source: "environment",
    });
    render(<EnvRow v={v} editable dotenv=".env" onSave={() => Promise.resolve()} profiles={[]} />);
    expect(screen.getByText("set")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByLabelText("AGX_API_TOKEN value")).toBeNull();
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
  });
});
