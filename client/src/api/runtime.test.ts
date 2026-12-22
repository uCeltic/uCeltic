import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchRuntimeConfig } from "./runtime";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("fetchRuntimeConfig", () => {
  it("detects desktop mode when /api/health/ returns desktop_mode: true", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ status: "ok", desktop_mode: true }),
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchRuntimeConfig()).resolves.toEqual({ desktopMode: true });
    expect(fetchMock).toHaveBeenCalledWith("/api/health/", {
      credentials: "same-origin",
    });
  });

  it("reports web mode when /api/health/ returns desktop_mode: false", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ status: "ok", desktop_mode: false }),
      }),
    );

    await expect(fetchRuntimeConfig()).resolves.toEqual({ desktopMode: false });
  });

  it("defaults safely to desktopMode: false when the request fails or returns non-200", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network down")));
    await expect(fetchRuntimeConfig()).resolves.toEqual({ desktopMode: false });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 503,
        json: async () => ({ desktop_mode: true }),
      }),
    );
    await expect(fetchRuntimeConfig()).resolves.toEqual({ desktopMode: false });
  });

  it("defaults safely to desktopMode: false on malformed JSON or non-boolean desktop_mode", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => {
          throw new SyntaxError("invalid json");
        },
      }),
    );
    await expect(fetchRuntimeConfig()).resolves.toEqual({ desktopMode: false });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ status: "ok", desktop_mode: "true" }),
      }),
    );
    await expect(fetchRuntimeConfig()).resolves.toEqual({ desktopMode: false });
  });
});
