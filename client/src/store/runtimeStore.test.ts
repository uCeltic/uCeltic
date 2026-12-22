import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useRuntimeStore } from "./runtimeStore";
import * as runtimeApi from "../api/runtime";

beforeEach(() => {
  useRuntimeStore.setState({ desktopMode: false, resolved: false });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("useRuntimeStore", () => {
  it("defaults to web mode (desktopMode: false) before probing", () => {
    expect(useRuntimeStore.getState().desktopMode).toBe(false);
    expect(useRuntimeStore.getState().resolved).toBe(false);
  });

  it("sets desktopMode: true and resolved: true when backend reports desktop mode", async () => {
    vi.spyOn(runtimeApi, "fetchRuntimeConfig").mockResolvedValue({ desktopMode: true });

    await useRuntimeStore.getState().probe();

    expect(useRuntimeStore.getState().desktopMode).toBe(true);
    expect(useRuntimeStore.getState().resolved).toBe(true);
  });

  it("sets desktopMode: false and resolved: true when backend reports web mode", async () => {
    vi.spyOn(runtimeApi, "fetchRuntimeConfig").mockResolvedValue({ desktopMode: false });

    await useRuntimeStore.getState().probe();

    expect(useRuntimeStore.getState().desktopMode).toBe(false);
    expect(useRuntimeStore.getState().resolved).toBe(true);
  });
});
