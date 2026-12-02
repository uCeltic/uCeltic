import { create } from "zustand";
import type { WorkspaceStatus } from "../types/panel";
import type { DocumentId } from "../types/document";
import { logEvent } from "../api/log";

// no-op guards, mirroring searchStore's logParamChange — skip logging when
// the value didn't actually change (clamped font size, same scope)
function logFontSizeChanged(from: number, to: number): void {
  if (to === from) return;
  logEvent("font_size_changed", { from, to });
}


/**
 * The reading text's size before anybody touches it. Exported because the tour
 * asks "has the reader changed the text size?" and has to compare against
 * something (#177).
 */
export const DEFAULT_FONT_SIZE = 14;

interface WorkspaceStore {
  // status
  status: WorkspaceStatus;
  statusText: string;
  setStatus: (status: WorkspaceStatus, statusText?: string) => void;
  setStatusText: (text: string) => void;

  // font size
  fontSize: number
  increaseFontSize: () => void;
  decreaseFontSize: () => void;

  // The Work whose manuscripts the opener is showing (#152). Single-select:
  // the menu shows one work's manuscripts expanded at a time, and the same
  // choice narrows the Tag Filter, which can only narrow to one work.
  // `null` is "no work chosen" — every work is listed, nothing is narrowed.
  //
  // Not a search scope: search runs over the open columns (ADR-0015). This
  // says which documents are on offer, not which are searched.
  selectedWorkId: number | null;
  setSelectedWorkId: (id: number | null) => void;

  // Tag Filter — the id of the one person or place the reader is following, as
  // the open documents' own markup groups them (#147, #162). Single-select:
  // the navigation below is over one entity's occurrences, so there is nothing
  // for a second selection to mean. `null` is "not following anyone".
  selectedEntityId: string | null;
  setSelectedEntityId: (id: string | null) => void;
  // Clear's "Clear tags" (#214): the same "not following anyone" as
  // deselecting in the menu, but unlogged — Clear records no Behavior Event.
  stopFollowing: () => void;

  // Which occurrence of that entity each column is sitting on. Per document,
  // because the three manuscripts share the entity but not its 12 / 111 / 72
  // occurrences — one column's `→` must never move another's.
  entityIndexByDocument: Record<DocumentId, number>;
  nextEntityOccurrence: (documentId: DocumentId, total: number) => void;
  prevEntityOccurrence: (documentId: DocumentId) => void;
}

export const useWorkspaceStore = create<WorkspaceStore>((set, get) => ({
  status: "ready",
  statusText: "Ready",
  fontSize: DEFAULT_FONT_SIZE,
  selectedWorkId: null,
  selectedEntityId: null,
  entityIndexByDocument: {},

  setStatus: (status, statusText) =>
    set({
      status,
      statusText: statusText ?? status,
    }),

  setStatusText: (text) =>
    set({
      statusText: text,
    }),
  increaseFontSize: () =>
    set((state) => {
      const fontSize = Math.min(state.fontSize + 2, 24);
      logFontSizeChanged(state.fontSize, fontSize);
      return { fontSize };
    }),
  decreaseFontSize: () =>
    set((state) => {
      const fontSize = Math.max(state.fontSize - 2, 10);
      logFontSizeChanged(state.fontSize, fontSize);
      return { fontSize };
    }),
  setSelectedEntityId: (id) => {
    if (get().selectedEntityId === id) return;
    logEvent("tag_entity_selected", { entity_id: id });
    // A different person is a different set of occurrences, so every column
    // starts again at its own first one rather than keeping a position that
    // belonged to somebody else.
    set({ selectedEntityId: id, entityIndexByDocument: {} });
  },

  stopFollowing: () => set({ selectedEntityId: null, entityIndexByDocument: {} }),

  nextEntityOccurrence: (documentId, total) =>
    set((state) => {
      const current = state.entityIndexByDocument[documentId] ?? 0;
      // Clamp rather than wrap, the same way search result navigation does.
      const next = Math.min(current + 1, Math.max(total - 1, 0));
      return {
        entityIndexByDocument: {
          ...state.entityIndexByDocument,
          [documentId]: next,
        },
      };
    }),

  prevEntityOccurrence: (documentId) =>
    set((state) => {
      const current = state.entityIndexByDocument[documentId] ?? 0;
      return {
        entityIndexByDocument: {
          ...state.entityIndexByDocument,
          [documentId]: Math.max(current - 1, 0),
        },
      };
    }),

  setSelectedWorkId: (id) => {
    if (get().selectedWorkId === id) return;
    // Still `scope_changed` with a `selected_work_ids` list: the taxonomy is
    // closed (ADR-0003) and this is the same signal it always recorded — which
    // work the reader is working on — so historical rows stay comparable.
    logEvent("scope_changed", { selected_work_ids: id === null ? [] : [id] });
    // A different work is a different set of documents, so the entity the Tag
    // Filter was following may no longer be on offer; drop it rather than leave
    // a selection the narrowed menu cannot show.
    set({ selectedWorkId: id, selectedEntityId: null, entityIndexByDocument: {} });
  },
}));
