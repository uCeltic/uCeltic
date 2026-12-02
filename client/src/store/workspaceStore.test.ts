import { beforeEach, describe, expect, it, vi } from "vitest";
import { useWorkspaceStore } from "./workspaceStore";
import { logEvent } from "../api/log";

// mock the network side effect so tests can assert on emitted events
vi.mock("../api/log", () => ({ logEvent: vi.fn() }));
const mockedLogEvent = vi.mocked(logEvent);

beforeEach(() => {
    mockedLogEvent.mockReset();
    useWorkspaceStore.setState({
        fontSize: 14,
        selectedWorkId: null,
        selectedEntityId: null,
        entityIndexByDocument: {},
    });
});

describe("workspaceStore", () => {
    
    //Test: increaseFontSize steps up but clamps at 24
    it("increaseFontSize steps up but clamps at 24", () => {
        const { increaseFontSize } = useWorkspaceStore.getState();

        increaseFontSize();
        expect(useWorkspaceStore.getState().fontSize).toBe(16);

        useWorkspaceStore.setState({ fontSize: 24 });
        increaseFontSize();
        expect(useWorkspaceStore.getState().fontSize).toBe(24);
    });

    //Test: the Tag Filter starts with nothing selected — every entity reads normally
    it("starts with no entity selected", () => {
        expect(useWorkspaceStore.getState().selectedEntityId).toBeNull();
    });

    //Test: the Tag Filter is single-select — one entity id at a time (#147)
    it("setSelectedEntityId replaces the selection rather than adding to it", () => {
        useWorkspaceStore.getState().setSelectedEntityId("fionn");
        expect(useWorkspaceStore.getState().selectedEntityId).toBe("fionn");

        useWorkspaceStore.getState().setSelectedEntityId("cailte");
        expect(useWorkspaceStore.getState().selectedEntityId).toBe("cailte");

        useWorkspaceStore.getState().setSelectedEntityId(null);
        expect(useWorkspaceStore.getState().selectedEntityId).toBeNull();
    });

    //Test: each column navigates its own occurrences, clamped at both ends —
    //the same shape searchStore's result navigation already has
    it("navigates one column's occurrences without touching another's", () => {
        const { nextEntityOccurrence } = useWorkspaceStore.getState();

        nextEntityOccurrence("doc-a", 12);
        nextEntityOccurrence("doc-a", 12);
        expect(useWorkspaceStore.getState().entityIndexByDocument).toEqual({
            "doc-a": 2,
        });

        nextEntityOccurrence("doc-b", 3);
        expect(useWorkspaceStore.getState().entityIndexByDocument).toEqual({
            "doc-a": 2,
            "doc-b": 1,
        });
    });

    it("clamps at the last occurrence rather than wrapping", () => {
        const { nextEntityOccurrence } = useWorkspaceStore.getState();

        nextEntityOccurrence("doc-a", 2);
        nextEntityOccurrence("doc-a", 2);
        expect(useWorkspaceStore.getState().entityIndexByDocument["doc-a"]).toBe(1);
    });

    it("clamps at the first occurrence rather than wrapping", () => {
        useWorkspaceStore.getState().prevEntityOccurrence("doc-a");
        expect(useWorkspaceStore.getState().entityIndexByDocument["doc-a"]).toBe(0);
    });

    //Test: a new entity starts every column at its own first occurrence
    it("resets every column's position when the selected entity changes", () => {
        useWorkspaceStore.setState({ entityIndexByDocument: { "doc-a": 5 } });

        useWorkspaceStore.getState().setSelectedEntityId("fionn");
        expect(useWorkspaceStore.getState().entityIndexByDocument).toEqual({});
    });
});

describe("workspaceStore analytics", () => {
    //Test: which person or place a reader singles out is the Tag Filter's whole
    //signal, so selecting one emits tag_entity_selected (ADR-0003)
    it("logs tag_entity_selected with the chosen entity", () => {
        useWorkspaceStore.getState().setSelectedEntityId("fionn");
        expect(mockedLogEvent).toHaveBeenCalledOnce();
        expect(mockedLogEvent).toHaveBeenCalledWith("tag_entity_selected", {
            entity_id: "fionn",
        });
    });

    //Test: clearing is a change of intent too — the reader stopped following
    //that person, which is exactly what the study wants to see
    it("logs tag_entity_selected when the selection is cleared", () => {
        useWorkspaceStore.getState().setSelectedEntityId("fionn");
        mockedLogEvent.mockClear();

        useWorkspaceStore.getState().setSelectedEntityId(null);
        expect(mockedLogEvent).toHaveBeenCalledWith("tag_entity_selected", {
            entity_id: null,
        });
    });

    //Test: re-selecting the same entity is a no-op — logs nothing
    it("does not log tag_entity_selected when the selection doesn't change", () => {
        useWorkspaceStore.getState().setSelectedEntityId("fionn");
        mockedLogEvent.mockClear();

        useWorkspaceStore.getState().setSelectedEntityId("fionn");
        expect(mockedLogEvent).not.toHaveBeenCalled();
    });

    //Test: increasing font size logs one font_size_changed event with from/to
    it("logs font_size_changed when increasing", () => {
        useWorkspaceStore.getState().increaseFontSize();
        expect(mockedLogEvent).toHaveBeenCalledOnce();
        expect(mockedLogEvent).toHaveBeenCalledWith("font_size_changed", {
            from: 14,
            to: 16,
        });
    });

    //Test: decreasing font size logs one font_size_changed event with from/to
    it("logs font_size_changed when decreasing", () => {
        useWorkspaceStore.getState().decreaseFontSize();
        expect(mockedLogEvent).toHaveBeenCalledOnce();
        expect(mockedLogEvent).toHaveBeenCalledWith("font_size_changed", {
            from: 14,
            to: 12,
        });
    });

    //Test: hitting the clamp (max or min) is a no-op — logs nothing
    it("does not log font_size_changed when clamped at the max", () => {
        useWorkspaceStore.setState({ fontSize: 24 });
        useWorkspaceStore.getState().increaseFontSize();
        expect(mockedLogEvent).not.toHaveBeenCalled();
    });

    it("does not log font_size_changed when clamped at the min", () => {
        useWorkspaceStore.setState({ fontSize: 10 });
        useWorkspaceStore.getState().decreaseFontSize();
        expect(mockedLogEvent).not.toHaveBeenCalled();
    });

    //Test: choosing a Work logs one scope_changed event carrying that work's id
    it("logs scope_changed with the new selection", () => {
        useWorkspaceStore.getState().setSelectedWorkId(7);
        expect(mockedLogEvent).toHaveBeenCalledOnce();
        expect(mockedLogEvent).toHaveBeenCalledWith("scope_changed", {
            selected_work_ids: [7],
        });
    });

    //Test: clearing the selection is still a scope_changed, with an empty list
    it("logs an empty selection when the work is cleared", () => {
        useWorkspaceStore.getState().setSelectedWorkId(7);
        mockedLogEvent.mockClear();

        useWorkspaceStore.getState().setSelectedWorkId(null);
        expect(mockedLogEvent).toHaveBeenCalledWith("scope_changed", {
            selected_work_ids: [],
        });
    });

    //Test: setting an identical scope again is a no-op — logs nothing
    it("does not log scope_changed when the selection doesn't change", () => {
        useWorkspaceStore.getState().setSelectedWorkId(7);
        mockedLogEvent.mockClear();

        useWorkspaceStore.getState().setSelectedWorkId(7);
        expect(mockedLogEvent).not.toHaveBeenCalled();
    });

    //Test: a new work is a new set of documents, so the followed entity is dropped
    it("clears the followed entity when the work changes", () => {
        useWorkspaceStore.setState({
            selectedEntityId: "fionn",
            entityIndexByDocument: { "doc-tei-1": 3 },
        });

        useWorkspaceStore.getState().setSelectedWorkId(7);

        expect(useWorkspaceStore.getState().selectedEntityId).toBeNull();
        expect(useWorkspaceStore.getState().entityIndexByDocument).toEqual({});
    });
});
// #214 — Clear's "Clear tags" item. The reader is cleaning the page, not
// choosing an entity, so nothing is logged (Clear logs no Behavior Event).
describe("workspaceStore.stopFollowing", () => {
    it("drops the followed entity and every column's place in it, and leaves the Work alone", () => {
        useWorkspaceStore.setState({
            selectedWorkId: 7,
            selectedEntityId: "F64",
            entityIndexByDocument: { "doc-a": 3 },
        });

        useWorkspaceStore.getState().stopFollowing();

        const state = useWorkspaceStore.getState();
        expect(state.selectedEntityId).toBeNull();
        expect(state.entityIndexByDocument).toEqual({});
        expect(state.selectedWorkId).toBe(7);
    });

    it("logs no Behavior Event", () => {
        useWorkspaceStore.setState({ selectedEntityId: "F64" });

        useWorkspaceStore.getState().stopFollowing();

        expect(mockedLogEvent).not.toHaveBeenCalled();
    });
});
