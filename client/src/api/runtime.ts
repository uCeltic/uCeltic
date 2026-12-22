const API_BASE = import.meta.env.VITE_API_BASE ?? "/api";
const HEALTH_URL = `${API_BASE}/health/`;

export interface RuntimeConfig {
  desktopMode: boolean;
}

/**
 * Ask the backend whether we are running inside the offline standalone desktop
 * app (`GET /api/health/` returning `desktop_mode: true`, #229/#230).
 *
 * Never throws: an unreachable, non-200, or malformed response defaults safely
 * to `{ desktopMode: false }` so web mode and existing tests stay unaffected.
 */
export async function fetchRuntimeConfig(): Promise<RuntimeConfig> {
  try {
    const response = await fetch(HEALTH_URL, { credentials: "same-origin" });
    if (!response.ok) return { desktopMode: false };
    const body: unknown = await response.json();
    const desktopMode =
      typeof body === "object" &&
      body !== null &&
      "desktop_mode" in body &&
      (body as { desktop_mode?: unknown }).desktop_mode === true;
    return { desktopMode };
  } catch {
    return { desktopMode: false };
  }
}
