import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "@/api/client";
import { makeDatasetInfo } from "@/test/fixtures";

import { useDataset } from "./useDataset";

beforeEach(() => history.replaceState(null, "", "/#/evaluate"));

const info = (file: string, isDefault = false) => makeDatasetInfo({ file, name: file, default: isDefault });

describe("useDataset", () => {
  it("chooses the default dataset unless the address names a known one", async () => {
    vi.spyOn(api, "datasets").mockResolvedValue([info("a.yaml", true), info("b.yaml")]);
    history.replaceState(null, "", "/#/evaluate?dataset_file=b.yaml");
    const { result } = renderHook(() => useDataset());
    await waitFor(() => expect(result.current.file).toBe("b.yaml"));
    expect(result.current.error).toBeNull();
  });

  it("follows the address while shown: Back, Forward or a pasted link change the dataset", async () => {
    vi.spyOn(api, "datasets").mockResolvedValue([info("a.yaml", true), info("b.yaml")]);
    history.replaceState(null, "", "/#/evaluate?dataset_file=b.yaml");
    const { result } = renderHook(() => useDataset());
    await waitFor(() => expect(result.current.file).toBe("b.yaml"));
    act(() => {
      history.pushState(null, "", "/#/evaluate?dataset_file=a.yaml");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(result.current.file).toBe("a.yaml");
  });

  it("adds a history entry for each choice, so Back returns to the dataset before", async () => {
    vi.spyOn(api, "datasets").mockResolvedValue([info("a.yaml", true), info("b.yaml")]);
    const { result } = renderHook(() => useDataset());
    await waitFor(() => expect(result.current.file).toBe("a.yaml"));
    act(() => result.current.choose("b.yaml"));
    expect(result.current.file).toBe("b.yaml");
    expect(window.location.hash).toBe("#/evaluate?dataset_file=b.yaml");
    act(() => history.back());
    await waitFor(() => expect(result.current.file).toBe("a.yaml"));
  });

  it("falls back to the one last chosen in this browser when the address names none", async () => {
    vi.spyOn(api, "datasets").mockResolvedValue([info("a.yaml", true), info("b.yaml")]);
    localStorage.setItem("agx.dataset", "b.yaml");
    const { result } = renderHook(() => useDataset());
    await waitFor(() => expect(result.current.file).toBe("b.yaml"));
  });

  it("reports a failed list instead of loading forever", async () => {
    vi.spyOn(api, "datasets").mockRejectedValue(new Error("502 Bad Gateway"));
    const { result } = renderHook(() => useDataset());
    expect(result.current.list).toBeNull(); // loading
    await waitFor(() => expect(result.current.error).toBe("502 Bad Gateway"));
    expect(result.current.list).toEqual([]);
    expect(result.current.file).toBeNull();
  });
});
