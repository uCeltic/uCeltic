import { create } from "zustand";
import { fetchRuntimeConfig } from "../api/runtime";

interface RuntimeStore {
  /**
   * True only when the backend explicitly reports `desktop_mode: true` via
   * `GET /api/health/` (#229/#230). Defaults to `false` so web mode and unit
   * tests that never probe runtime keep full web behavior.
   */
  desktopMode: boolean;
  resolved: boolean;
  probe: () => Promise<void>;
}

export const useRuntimeStore = create<RuntimeStore>((set) => ({
  desktopMode: false,
  resolved: false,

  probe: async () => {
    const { desktopMode } = await fetchRuntimeConfig();
    set({ desktopMode, resolved: true });
  },
}));
