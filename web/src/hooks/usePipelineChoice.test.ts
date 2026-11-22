import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { makeMeta, makeProfile } from "@/test/fixtures";

import { usePipelineChoice } from "./usePipelineChoice";

const offline = makeProfile({ file: "offline.yaml", name: "Offline", strategy: "rules", ready: true });
const claude = makeProfile({ file: "vlm-claude.yaml", name: "Claude", strategy: "vlm", ready: false });

describe("usePipelineChoice", () => {
  it("starts on the server's default profile (AGX_CONFIG)", () => {
    const meta = makeMeta({ profiles: [offline, claude], default_profile: "vlm-claude.yaml" });
    expect(renderHook(() => usePipelineChoice(meta)).result.current.profile).toBe("vlm-claude.yaml");
  });

  it("never starts on, or restores, a tracing profile, which the picker does not list", () => {
    const tracing = makeProfile({ file: "tracing-langfuse.yaml", name: "Langfuse", strategy: "rules", tracing: true });
    const meta = makeMeta({ profiles: [tracing, offline], default_profile: "tracing-langfuse.yaml" });
    expect(renderHook(() => usePipelineChoice(meta)).result.current.profile).toBe("offline.yaml");
    const restored = renderHook(() =>
      usePipelineChoice(meta, { profile: "tracing-langfuse.yaml", overrides: { x: 1 } }),
    );
    expect(restored.result.current).toMatchObject({ profile: "offline.yaml", overrides: {} });
    const onlyTracing = makeMeta({ profiles: [tracing, claude], default_profile: null });
    expect(renderHook(() => usePipelineChoice(onlyTracing)).result.current.profile).toBe("vlm-claude.yaml");
  });

  it("starts on the offline profile when the server names no default, with its name and strategy", () => {
    const { result } = renderHook(() =>
      usePipelineChoice(makeMeta({ profiles: [claude, offline], default_profile: null })),
    );
    expect(result.current).toMatchObject({ profile: "offline.yaml", name: "Offline", strategy: "rules" });
    expect(result.current.blocked).toBe(false);
    expect(result.current.overrides).toEqual({});
  });

  it("starts on the first profile when the server has neither its default nor the offline one", () => {
    const { result } = renderHook(() =>
      usePipelineChoice(makeMeta({ profiles: [claude], default_profile: "gone.yaml" })),
    );
    expect(result.current.profile).toBe("vlm-claude.yaml");
  });

  it("is blocked on a profile whose API key is not set, and follows the choice", () => {
    const { result } = renderHook(() => usePipelineChoice(makeMeta({ profiles: [offline, claude] })));
    act(() => result.current.setProfile("vlm-claude.yaml"));
    expect(result.current).toMatchObject({ name: "Claude", strategy: "vlm", blocked: true });
    act(() => result.current.setOverrides({ "ocr.dpi": 300 }));
    expect(result.current.overrides).toEqual({ "ocr.dpi": 300 });
  });

  it("names a profile the server no longer lists by its file, as the offline strategy", () => {
    const { result } = renderHook(() => usePipelineChoice(makeMeta({ profiles: [offline] })));
    act(() => result.current.setProfile("gone.yaml"));
    expect(result.current).toMatchObject({ name: "gone.yaml", strategy: "rules", blocked: false });
    expect(result.current.chosen).toBeUndefined();
  });
});

describe("usePipelineChoice, another profile", () => {
  it("drops the setting changes made against the old profile", () => {
    const { result } = renderHook(() => usePipelineChoice(makeMeta({ profiles: [offline, claude] })));
    act(() => result.current.setOverrides({ "ocr.dpi": 300 }));
    act(() => result.current.setProfile("vlm-claude.yaml"));
    expect(result.current.overrides).toEqual({});
  });

  it("restores an earlier choice, unless the server no longer has its profile", () => {
    const meta = makeMeta({ profiles: [offline, claude] });
    const back = renderHook(() => usePipelineChoice(meta, { profile: "vlm-claude.yaml", overrides: { a: 1 } }));
    expect(back.result.current).toMatchObject({ profile: "vlm-claude.yaml", overrides: { a: 1 } });
    const gone = renderHook(() => usePipelineChoice(meta, { profile: "gone.yaml", overrides: { a: 1 } }));
    expect(gone.result.current).toMatchObject({ profile: "offline.yaml", overrides: {} });
  });
});
