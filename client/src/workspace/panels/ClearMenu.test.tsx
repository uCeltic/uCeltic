/**
 * #214 — Clear: one toolbar menu that takes the marks off the page.
 *
 * Readers do not sort the colours on screen by which feature painted them, so
 * there is one control with a choice inside it — search results, tags, or
 * both — rather than a ✕ on each feature. Choosing is the
 * confirmation: everything Clear removes comes back by searching or following
 * again.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import ClearMenu from "./ClearMenu";
import { toolbarLabelFirstToGo } from "./buttonStyles";
import { useSearchStore } from "../../store/searchStore";
import { useWorkspaceStore } from "../../store/workspaceStore";
import { logEvent } from "../../api/log";
vi.mock("../../api/log", () => ({ logEvent: vi.fn() }));
const mockedLogEvent = vi.mocked(logEvent);

const result = {
    score: 0.1,
    snippet: "the hound",
    word_start: 0,
    word_end: 1,
    anchor_id: 1,
    anchor_tag: "p",
    line_no: null,
};

beforeEach(() => {
    mockedLogEvent.mockReset();
    useSearchStore.getState().clearSearchResults();
    useSearchStore.setState({ matchLength: 130, precision: 1, dissimilarityScore: 0.5, topK: 10 });
    useWorkspaceStore.setState({ selectedWorkId: 3, selectedEntityId: null, entityIndexByDocument: {} });
});

const trigger = () => screen.getByRole("button", { name: "Clear" });
const item = (name: RegExp | string) => screen.getByRole("menuitem", { name });

function withSearchResults() {
    useSearchStore.setState({
        query: "hound",
        resultsByDocument: { "doc-a": [result], "doc-b": [] },
        activeResultIndexByDocument: { "doc-a": 0, "doc-b": 0 },
        searchErrorByDocument: { "doc-c": true },
    });
}

function following(id = "O12") {
    useWorkspaceStore.setState({ selectedEntityId: id, entityIndexByDocument: { "doc-a": 2 } });
}

describe("Clear ▾ trigger", () => {
    it("is a secondary button with a ✕ glyph, the word Clear and its tooltip", () => {
        withSearchResults();
        render(<ClearMenu />);

        expect(trigger()).toHaveAttribute("title", "Clear search results and tag highlights");
        expect(trigger().querySelector("svg")).not.toBeNull();
        expect(trigger()).toHaveClass("bg-white");
        expect(screen.getByText("Clear ▾")).toHaveClass(...toolbarLabelFirstToGo.split(" "));
    });

    it("is disabled when there is nothing to clear", () => {
        render(<ClearMenu />);
        expect(trigger()).toBeDisabled();
    });

    it("is enabled by words in the search bar alone", () => {
        useSearchStore.setState({ query: "hou" });
        render(<ClearMenu />);
        expect(trigger()).toBeEnabled();
    });

    it("is disabled while a Search Run is in progress, the Tag item included", () => {
        following();
        useSearchStore.setState({ query: "hound", isSearchingByDocument: { "doc-a": true } });
        render(<ClearMenu />);
        expect(trigger()).toBeDisabled();
    });
});

describe("Clear ▾ menu", () => {
    it("opens on click and closes on Escape or a click away", () => {
        withSearchResults();
        render(<ClearMenu />);

        fireEvent.click(trigger());
        expect(screen.getByRole("menu")).toBeInTheDocument();
        fireEvent.keyDown(document, { key: "Escape" });
        expect(screen.queryByRole("menu")).not.toBeInTheDocument();

        fireEvent.click(trigger());
        fireEvent.mouseDown(document.body);
        expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    });

    it("offers three plain items, and Clear tags only while an entity is followed", () => {
        withSearchResults();
        const { unmount } = render(<ClearMenu />);
        fireEvent.click(trigger());
        expect(screen.getAllByRole("menuitem").map((el) => el.textContent)).toEqual([
            "Clear search results",
            "Clear tags",
            "Clear both",
        ]);
        expect(item("Clear tags")).toBeDisabled();
        expect(item("Clear search results")).toBeEnabled();
        expect(item("Clear both")).toBeEnabled();
        unmount();

        useSearchStore.getState().clearSearchResults();
        following();
        render(<ClearMenu />);
        fireEvent.click(trigger());
        expect(item("Clear tags")).toBeEnabled();
        expect(item("Clear search results")).toBeDisabled();
        expect(item("Clear both")).toBeEnabled();
    });
});

describe("choosing an item clears at once and closes the menu, with no confirm", () => {
    it("Clear search results empties every column and the search bar, and leaves the Tag Filter alone", () => {
        const confirm = vi.spyOn(window, "confirm");
        withSearchResults();
        following();
        render(<ClearMenu />);

        fireEvent.click(trigger());
        fireEvent.click(item("Clear search results"));

        const search = useSearchStore.getState();
        expect(search.query).toBe("");
        expect(search.resultsByDocument).toEqual({});
        expect(search.searchErrorByDocument).toEqual({});
        expect(useWorkspaceStore.getState().selectedEntityId).toBe("O12");
        expect(screen.queryByRole("menu")).not.toBeInTheDocument();
        expect(confirm).not.toHaveBeenCalled();
        confirm.mockRestore();
    });

    it("Clear tags drops the followed entity and leaves the search alone", () => {
        withSearchResults();
        following();
        render(<ClearMenu />);

        fireEvent.click(trigger());
        fireEvent.click(item("Clear tags"));

        expect(useWorkspaceStore.getState().selectedEntityId).toBeNull();
        expect(useSearchStore.getState().resultsByDocument["doc-a"]).toEqual([result]);
        expect(useSearchStore.getState().query).toBe("hound");
        expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    });

    it("Clear both does both, and leaves the parameters and the Work alone", () => {
        withSearchResults();
        following();
        useSearchStore.setState({ topK: 4 });
        render(<ClearMenu />);

        fireEvent.click(trigger());
        fireEvent.click(item("Clear both"));

        expect(useSearchStore.getState().resultsByDocument).toEqual({});
        expect(useSearchStore.getState().query).toBe("");
        expect(useSearchStore.getState().topK).toBe(4);
        expect(useWorkspaceStore.getState().selectedEntityId).toBeNull();
        expect(useWorkspaceStore.getState().selectedWorkId).toBe(3);
        // nothing is left, so the trigger stands down
        expect(trigger()).toBeDisabled();
    });

    it("logs no Behavior Event", () => {
        withSearchResults();
        following();
        render(<ClearMenu />);

        fireEvent.click(trigger());
        fireEvent.click(item("Clear both"));

        expect(mockedLogEvent).not.toHaveBeenCalled();
    });

    it("closes the menu if a search starts while it is open", () => {
        withSearchResults();
        render(<ClearMenu />);
        fireEvent.click(trigger());

        act(() => useSearchStore.setState({ isSearchingByDocument: { "doc-a": true } }));

        expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    });
});
