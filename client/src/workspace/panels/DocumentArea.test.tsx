import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import DocumentArea from "./DocumentArea";
import {
    computeDragEndReorder,
    DRAG_REORDER_HINT_DISMISSED_KEY,
    markDragReorderHintDismissed,
} from "./dragReorderHint";
import { useTourStore } from "../../store/tourStore";
import { manuscriptColumnId, useDocumentStore } from "../../store/documentStore";
import { useSearchStore } from "../../store/searchStore";
import { useWorkspaceStore } from "../../store/workspaceStore";
import { COLUMN_MIN_WIDTH_PX } from "../responsive";
import { PAGE_JUMP_FLASH_MS } from "../pageJump";
import { HOVER_TIP_DELAY_MS } from "../../components/useHoverTip";
import { searchDocument } from "../../api/search";
import type { SearchResult } from "../../types/search";
import type { Document } from "../../types/document";
import type { TEIDoc, TEINode } from "../../types/tei";
import type { EntityMenuEntry } from "../../tei/entityMenu";

vi.mock("../../api/search", () => ({ searchDocument: vi.fn() }));

// OpenSeadragon needs a real canvas; the viewer has its own tests. Here it only
// has to say which book it was handed.
vi.mock("./ManuscriptViewer", () => ({
    default: ({ manuscript }: { manuscript: { id: string } }) => (
        <div data-testid="manuscript-viewer">{manuscript.id}</div>
    ),
}));
const mockedSearch = vi.mocked(searchDocument);

// The Tag Filter's menu, mocked at the seam DocumentArea reads it from. The
// real hook offers nothing on the current corpus (#162); these tests are about
// what a column does with a menu, not about where the menu comes from. The
// default is the real hook's current answer, so every other test in this file
// sees exactly what the app sees.
const entityMenu = vi.hoisted(() => ({
    current: {
        entries: [] as EntityMenuEntry[],
        columnIndexById: new Map<string, number>(),
        columnsWithNameIndex: new Set<string>(),
    },
}));
vi.mock("../../tei/useEntityMenu", () => ({
    useEntityMenu: () => entityMenu.current,
}));

// The default column these tests search in. It is TEI because a search card is
// a TEI column's furniture: a Local Document is never searched, so it never
// shows one (#175).
const doc: Document = {
    id: "doc-1",
    title: "Acallam",
    format: "tei",
    content: twoWordTei(1, "hound", "culann"),
};

// A Local Document — a `.txt` a visitor opened from their own machine. Not
// searchable, and the workspace has to say so rather than let a column report
// on a search it never ran (#175).
const localDoc: Document = {
    id: "doc-local",
    title: "My Notes",
    format: "txt",
    content: "the hound of culann hunts",
};

// A hit in `doc`, anchored on the <p> it renders (word_array.a=1), so a column
// showing it scrolls the way the app does rather than down the no-anchor path.
const result: SearchResult = {
    score: 0.1,
    snippet: "the hound of culann",
    word_start: 0,
    word_end: 2,
    anchor_id: 1,
    anchor_tag: "p",
    line_no: null,
};

// A one-paragraph TEI doc. Pre-order DFS ids: body=0, p=1 — so the <p> the two
// words live in renders with data-tei-anchor-id="1", matching word_array.a=1.
function twoWordTei(id: number, w0: string, w1: string): TEIDoc {
    const parsed_json: TEINode = {
        tag: "body",
        children: [
            {
                tag: "p",
                children: [
                    {
                        type: "text",
                        segments: [
                            { kind: "word", text: w0, idx: 0 },
                            { kind: "sep", text: " " },
                            { kind: "word", text: w1, idx: 1 },
                        ],
                    },
                ],
            },
        ],
    };
    return {
        id,
        title: `tei-${id}`,
        language: "ga",
        work: null,
        parsed_json,
        created_at: "",
        meta: { title: "", author: "", language: "", pbCount: 0 },
        anchors: [
            {
                id: 1,
                tag: "p",
                word_char_offsets: [
                    [0, 0, w0.length],
                    [1, w0.length + 1, w0.length + 1 + w1.length],
                ],
            },
        ],
        word_array: [
            { w: w0, a: 1, sep: " " },
            { w: w1, a: 1, sep: "" },
        ],
        name_index: null,
    };
}
const teiDocA: Document = { id: "doc-a", title: "A", format: "tei", content: twoWordTei(1, "hello", "world") };
const teiDocB: Document = { id: "doc-b", title: "B", format: "tei", content: twoWordTei(2, "foo", "bar") };
const span = (word_start: number, word_end: number): SearchResult => ({
    score: 0.1,
    snippet: "",
    word_start,
    word_end,
    anchor_id: 1, // the <p> anchor — scrollToResult scrolls to it (scrollIntoView)
    anchor_tag: "p",
    line_no: null,
});

const doc2: Document = {
    id: "doc-2",
    title: "Cattle Raid",
    format: "txt",
    content: "the morrigan watches",
};

beforeEach(() => {
    mockedSearch.mockReset();
    localStorage.clear();
    useTourStore.setState({ isOpen: false, manualIndex: 0, latched: [] });
    useDocumentStore.setState({
        openDocuments: [doc],
        openManuscripts: [],
        visibleDocumentIds: ["doc-1"],
        activeDocumentId: "doc-1",
    });
    useSearchStore.setState({
        query: "",
        resultsByDocument: {},
        activeResultIndexByDocument: {},
        isSearchingByDocument: {},
        searchErrorByDocument: {},
        lastAttemptByDocument: {},
    });
});

describe("DocumentArea search flow", () => {
    it("renders the result snippet after a search resolves", async () => {
        mockedSearch.mockResolvedValue([result]);
        render(<DocumentArea />);

        // Before searching, the column shows no result card at all (#214).
        expect(screen.queryByText("No search results")).not.toBeInTheDocument();

        //"act" means there will be updates to the DOM, so we need to wait for the next tick
        await act(async () => {
            useSearchStore.getState().setQuery("hound");
            await useSearchStore.getState().runSearch(1, "doc-1");
        });

        expect(screen.getByText("the hound of culann")).toBeInTheDocument();
        expect(screen.getByText("Result 1 / 1")).toBeInTheDocument();
        expect(mockedSearch).toHaveBeenCalledOnce();
    });

    it("displays positive {N}% match instead of raw dissimilarity Score (#233)", () => {
        useSearchStore.setState({
            resultsByDocument: {
                "doc-1": [{ ...result, score: 0.12 }],
            },
            activeResultIndexByDocument: { "doc-1": 0 },
        });

        render(<DocumentArea />);

        expect(screen.getByText("88% match")).toBeInTheDocument();
        expect(screen.queryByText(/Score:/i)).not.toBeInTheDocument();
    });

    // #214 — "No search results" says a search ran here and found nothing. A
    // column no search has reached, or one Clear emptied, says nothing at all.
    it("shows no result card in a column that has never been searched", () => {
        render(<DocumentArea />);

        expect(screen.queryByText("No search results")).not.toBeInTheDocument();
        expect(screen.queryByText("Searching…")).not.toBeInTheDocument();
        expect(screen.queryByText("Search failed")).not.toBeInTheDocument();
    });

    it("shows No search results once a search has come back empty", async () => {
        mockedSearch.mockResolvedValue([]);
        render(<DocumentArea />);

        await act(async () => {
            useSearchStore.getState().setQuery("morrigan");
            await useSearchStore.getState().runSearch(1, "doc-1");
        });

        expect(screen.getByText("No search results")).toBeInTheDocument();
    });

    it("drops every result card once Clear empties the search", async () => {
        mockedSearch.mockResolvedValue([]);
        render(<DocumentArea />);
        await act(async () => {
            useSearchStore.getState().setQuery("morrigan");
            await useSearchStore.getState().runSearch(1, "doc-1");
        });

        act(() => useSearchStore.getState().clearSearchResults());

        expect(screen.queryByText("No search results")).not.toBeInTheDocument();
    });

    it("shows Searching… and hides ←/→ even when stale results exist", () => {
        // a column mid-search: it still has old results in the store, but the
        // searching flag must take precedence over rendering them.
        useSearchStore.setState({
            resultsByDocument: { "doc-1": [result] },
            activeResultIndexByDocument: { "doc-1": 0 },
            isSearchingByDocument: { "doc-1": true },
        });

        render(<DocumentArea />);

        expect(screen.getByText("Searching…")).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "←" })).not.toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "→" })).not.toBeInTheDocument();
        expect(screen.queryByText(result.snippet)).not.toBeInTheDocument();
    });

    it("shows Search failed and a Retry button when the column's search errored", () => {
        useSearchStore.setState({
            searchErrorByDocument: { "doc-1": true },
        });

        render(<DocumentArea />);

        expect(screen.getByText("Search failed")).toBeInTheDocument();
        expect(
            screen.getByRole("button", { name: "Retry search in Acallam" }),
        ).toBeInTheDocument();
        expect(screen.queryByText("No search results")).not.toBeInTheDocument();
    });

    //Test (#133): the nav row is ←/→ only. Jump was redundant — the text already
    //scrolls to the active match on arrival and on every arrow step.
    it("navigates results with ←/→ alone, without a Jump button", () => {
        useSearchStore.setState({
            resultsByDocument: { "doc-1": [result] },
            activeResultIndexByDocument: { "doc-1": 0 },
        });

        render(<DocumentArea />);

        expect(screen.getByRole("button", { name: "←" })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "→" })).toBeInTheDocument();
        expect(
            screen.queryByRole("button", { name: "Jump" }),
        ).not.toBeInTheDocument();
    });

    //Test: the retry affordance belongs to the failure state alone — the empty,
    //loading and results states each have their own controls.
    it("offers no Retry button unless the column errored", () => {
        useSearchStore.setState({
            resultsByDocument: { "doc-1": [result] },
        });

        render(<DocumentArea />);

        expect(
            screen.queryByRole("button", { name: /^Retry search/ }),
        ).not.toBeInTheDocument();
    });

    //Test: one click, one search, on that column only
    it("re-runs only the failed column's search when Retry is clicked", async () => {
        const doc2: Document = {
            id: "doc-2",
            title: "Cattle Raid",
            format: "txt",
            content: "the morrigan watches",
        };
        useDocumentStore.setState({
            openDocuments: [doc, doc2],
            visibleDocumentIds: ["doc-1", "doc-2"],
            activeDocumentId: "doc-1",
        });
        mockedSearch.mockRejectedValueOnce(new Error("network down"));
        await act(async () => {
            useSearchStore.getState().setQuery("hound");
            await useSearchStore.getState().runSearch(1, "doc-1");
        });
        useSearchStore.setState({ resultsByDocument: { "doc-2": [result] } });
        mockedSearch.mockReset();
        mockedSearch.mockResolvedValue([result]);

        render(<DocumentArea />);
        await act(async () => {
            fireEvent.click(
                screen.getByRole("button", { name: "Retry search in Acallam" }),
            );
        });

        expect(mockedSearch).toHaveBeenCalledOnce();
        expect(mockedSearch).toHaveBeenCalledWith(
            expect.objectContaining({ docId: 1, query: "hound" }),
        );
        const state = useSearchStore.getState();
        expect(state.searchErrorByDocument["doc-1"]).toBe(false);
        expect(state.isSearchingByDocument["doc-2"]).toBeUndefined();
        expect(state.resultsByDocument["doc-2"]).toEqual([result]);
    });

    //Test: a selection search's query lives nowhere but the recorded attempt
    //(ADR-0008), so retrying one must not fall back to the search bar.
    it("retries a failed selection search with the selected text", async () => {
        mockedSearch.mockRejectedValueOnce(new Error("network down"));
        await act(async () => {
            useSearchStore.getState().setQuery("search bar text");
            await useSearchStore.getState().runSearch(1, "doc-1", {
                query: "selected text",
                origin: "selection",
            });
        });
        mockedSearch.mockReset();
        mockedSearch.mockResolvedValue([]);

        render(<DocumentArea />);
        await act(async () => {
            fireEvent.click(
                screen.getByRole("button", { name: "Retry search in Acallam" }),
            );
        });

        expect(mockedSearch).toHaveBeenCalledWith(
            expect.objectContaining({ query: "selected text" }),
        );
    });

    //Test: the column swaps its failure state for its loading state, which is
    //what takes the button away — a second click has nothing to hit.
    it("replaces the Retry button with the loading state while the retry is in flight", async () => {
        mockedSearch.mockRejectedValueOnce(new Error("network down"));
        await act(async () => {
            useSearchStore.getState().setQuery("hound");
            await useSearchStore.getState().runSearch(1, "doc-1");
        });
        mockedSearch.mockReset();
        mockedSearch.mockReturnValue(new Promise<SearchResult[]>(() => {}));

        render(<DocumentArea />);
        await act(async () => {
            fireEvent.click(
                screen.getByRole("button", { name: "Retry search in Acallam" }),
            );
        });

        expect(screen.getByText("Searching…")).toBeInTheDocument();
        expect(
            screen.queryByRole("button", { name: /^Retry search/ }),
        ).not.toBeInTheDocument();
        expect(mockedSearch).toHaveBeenCalledOnce();
    });

    //Test: TEI columns get a deterministic id from the document they show, so
    //a closed column's search state would otherwise be inherited by the next
    //column opened on the same document — handing it a Retry that re-runs a
    //query from before the close.
    it("clears the column's search state when it is closed", async () => {
        const confirmSpy = vi
            .spyOn(window, "confirm")
            .mockReturnValue(true);
        mockedSearch.mockRejectedValueOnce(new Error("network down"));
        await act(async () => {
            useSearchStore.getState().setQuery("hound");
            await useSearchStore.getState().runSearch(1, "doc-1");
        });

        render(<DocumentArea />);
        await act(async () => {
            fireEvent.click(screen.getByRole("button", { name: "✕" }));
        });

        const state = useSearchStore.getState();
        expect(state.searchErrorByDocument["doc-1"]).toBeUndefined();
        expect(state.lastAttemptByDocument["doc-1"]).toBeUndefined();
        expect(state.resultsByDocument["doc-1"]).toBeUndefined();
        confirmSpy.mockRestore();
    });

    //Test: a failure that repeats leaves the user with the same way out
    it("keeps the Retry button available when the retry fails too", async () => {
        mockedSearch.mockRejectedValue(new Error("network down"));
        await act(async () => {
            useSearchStore.getState().setQuery("hound");
            await useSearchStore.getState().runSearch(1, "doc-1");
        });

        render(<DocumentArea />);
        await act(async () => {
            fireEvent.click(
                screen.getByRole("button", { name: "Retry search in Acallam" }),
            );
        });

        expect(
            screen.getByRole("button", { name: "Retry search in Acallam" }),
        ).toBeInTheDocument();
    });

    it("renders columns independently: one Searching… while another shows its result", () => {
        useDocumentStore.setState({
            openDocuments: [doc, teiDocB],
            visibleDocumentIds: ["doc-1", "doc-b"],
            activeDocumentId: "doc-1",
        });
        useSearchStore.setState({
            isSearchingByDocument: { "doc-1": true }, // doc-1 still loading
            resultsByDocument: { "doc-b": [result] }, // doc-b already resolved
            activeResultIndexByDocument: { "doc-b": 0 },
        });

        render(<DocumentArea />);

        // both states are visible at the same time, each in its own column
        expect(screen.getByText("Searching…")).toBeInTheDocument();
        expect(screen.getByText(result.snippet)).toBeInTheDocument();
        expect(screen.getByText("Result 1 / 1")).toBeInTheDocument();
    });

    it("highlights all columns at once and navigation never clears another column's highlights", () => {
        useDocumentStore.setState({
            openDocuments: [teiDocA, teiDocB],
            visibleDocumentIds: ["doc-a", "doc-b"],
            activeDocumentId: "doc-a",
        });
        useSearchStore.setState({
            resultsByDocument: { "doc-a": [span(0, 1), span(1, 2)], "doc-b": [span(0, 1)] },
            activeResultIndexByDocument: { "doc-a": 0, "doc-b": 0 },
        });

        render(<DocumentArea />);

        const match = () => [...(CSS.highlights.get("search-match") ?? [])].map((r) => r.toString()).sort();
        const active = () => [...(CSS.highlights.get("search-match-active") ?? [])].map((r) => r.toString()).sort();

        // each column's CURRENT result is highlighted (orange) — both columns at once
        expect(active()).toEqual(["foo", "hello"]);
        expect(match()).toEqual([]); // the all-matches highlight is gone

        // navigate column A forward (→)
        fireEvent.click(screen.getAllByRole("button", { name: "→" })[0]);

        // A's current moved hello -> world; B's "foo" highlight is untouched
        expect(active()).toEqual(["foo", "world"]);
        expect(match()).toEqual([]);
    });
});

describe("drag-handle icon", () => {
    it("shows the grip icon and never the old dropdown chevron", () => {
        render(<DocumentArea />);

        expect(screen.getByText("⋮⋮")).toBeInTheDocument();
        expect(screen.queryByText(/▾/)).not.toBeInTheDocument();
    });
});

describe("drag-reorder discovery hint", () => {
    it("stays hidden while only one column is visible", () => {
        render(<DocumentArea />);

        expect(screen.queryByText("Drag to reorder columns")).not.toBeInTheDocument();
    });

    it("appears the first time a second column becomes visible, anchored to that column", () => {
        render(<DocumentArea />);

        act(() => {
            useDocumentStore.setState({
                openDocuments: [doc, doc2],
                visibleDocumentIds: ["doc-1", "doc-2"],
            });
        });

        const hint = screen.getByText("Drag to reorder columns");
        expect(hint).toBeInTheDocument();
        // anchored under doc-2's column, not doc-1's
        expect(
            screen.getByText("Cattle Raid").closest("article")?.contains(hint),
        ).toBe(true);
    });

    it("does not reappear on a later 1->2 transition once dismissed via ✕, and records the dismissal", () => {
        render(<DocumentArea />);

        act(() => {
            useDocumentStore.setState({
                openDocuments: [doc, doc2],
                visibleDocumentIds: ["doc-1", "doc-2"],
            });
        });
        fireEvent.click(screen.getByRole("button", { name: /dismiss/i }));

        expect(screen.queryByText("Drag to reorder columns")).not.toBeInTheDocument();
        expect(localStorage.getItem(DRAG_REORDER_HINT_DISMISSED_KEY)).toBe("1");

        // drop back to one column, then back up to two — still shouldn't reappear
        act(() => {
            useDocumentStore.setState({
                openDocuments: [doc],
                visibleDocumentIds: ["doc-1"],
            });
        });
        act(() => {
            useDocumentStore.setState({
                openDocuments: [doc, doc2],
                visibleDocumentIds: ["doc-1", "doc-2"],
            });
        });
        expect(screen.queryByText("Drag to reorder columns")).not.toBeInTheDocument();
    });

    it("stays out of the way while the guided tour is running", () => {
        // The tour teaches dragging at its own step, five steps after the second
        // column appears; two things teaching it at once teaches neither (#178).
        useTourStore.setState({ isOpen: true });
        render(<DocumentArea />);

        act(() => {
            useDocumentStore.setState({
                openDocuments: [doc, doc2],
                visibleDocumentIds: ["doc-1", "doc-2"],
            });
        });

        expect(screen.queryByText("Drag to reorder columns")).not.toBeInTheDocument();
    });

    it("appears after a tour that was skipped before it taught dragging", () => {
        useTourStore.setState({ isOpen: true });
        render(<DocumentArea />);

        act(() => {
            useDocumentStore.setState({
                openDocuments: [doc, doc2],
                visibleDocumentIds: ["doc-1", "doc-2"],
            });
        });
        // Skip: the tour records its own dismissal, and nothing about the hint.
        act(() => {
            useTourStore.setState({ isOpen: false });
        });

        expect(screen.getByText("Drag to reorder columns")).toBeInTheDocument();
    });

    it("does not appear after a tour that taught dragging itself", () => {
        useTourStore.setState({ isOpen: true });
        render(<DocumentArea />);

        act(() => {
            useDocumentStore.setState({
                openDocuments: [doc, doc2],
                visibleDocumentIds: ["doc-1", "doc-2"],
            });
        });
        // What the overlay does once its reorder step is passed (#178).
        act(() => {
            markDragReorderHintDismissed();
            useTourStore.setState({ isOpen: false });
        });

        expect(screen.queryByText("Drag to reorder columns")).not.toBeInTheDocument();
    });

    it("never shows if a past session already recorded the dismissal", () => {
        localStorage.setItem(DRAG_REORDER_HINT_DISMISSED_KEY, "1");
        render(<DocumentArea />);

        act(() => {
            useDocumentStore.setState({
                openDocuments: [doc, doc2],
                visibleDocumentIds: ["doc-1", "doc-2"],
            });
        });

        expect(screen.queryByText("Drag to reorder columns")).not.toBeInTheDocument();
    });
});

// A shrunk window (or a split screen) is the case these cover: the columns
// hold a readable width and the strip scrolls, instead of every column
// shrinking until its own controls fall off the edge (#159, ADR-0019).
describe("narrow window: columns keep their width and the strip scrolls", () => {
    function openThreeColumns() {
        useDocumentStore.setState({
            openDocuments: [doc, doc2, teiDocA],
            visibleDocumentIds: ["doc-1", "doc-2", "doc-a"],
        });
    }

    it("floors every column at the readable minimum width", () => {
        openThreeColumns();
        render(<DocumentArea />);

        const columns = document.querySelectorAll<HTMLElement>(
            "[data-doc-column-id]",
        );
        expect(columns).toHaveLength(3);
        for (const column of columns) {
            expect(column.style.minWidth).toBe(`${COLUMN_MIN_WIDTH_PX}px`);
        }
    });

    // jsdom lays nothing out, so these three assert the rules the browser then
    // applies, not the widths it arrives at: the strip's overflow, and the
    // `shrink-0` on the two controls a squeezed column used to lose.
    it("wraps the columns in a strip that scrolls sideways and not down", () => {
        openThreeColumns();
        render(<DocumentArea />);

        const strip = document.querySelector<HTMLElement>("[data-column-strip]")!;
        expect(strip.className).toContain("overflow-x-auto");
        // Vertical overflow is pinned: each column scrolls its own text, so the
        // strip must never grow a second, outer vertical scrollbar.
        expect(strip.className).toContain("overflow-y-hidden");
    });

    it("exempts the close button from shrinking with its header", () => {
        openThreeColumns();
        render(<DocumentArea />);

        for (const close of screen.getAllByRole("button", { name: "✕" })) {
            expect(close.className).toContain("shrink-0");
        }
    });

    it("exempts the result card's prev/next arrows, truncating the metadata instead", () => {
        openThreeColumns();
        useSearchStore.setState({
            resultsByDocument: { "doc-1": [result] },
            activeResultIndexByDocument: { "doc-1": 0 },
        });
        render(<DocumentArea />);

        const nav = document.querySelector<HTMLElement>(
            '[data-tour="result-nav"]',
        )!;
        expect(nav.className).toContain("shrink-0");
        // The line/score metadata is what gives way. `truncate` has to sit on
        // the spans themselves — `text-overflow` does nothing to a box whose
        // children are flex items, and it is what lets them shrink at all.
        const metadata = [...nav.previousElementSibling!.children];
        expect(metadata).toHaveLength(2);
        for (const span of metadata) {
            expect(span.className).toContain("truncate");
        }
    });

    // The drag gesture itself needs layout, which jsdom has none of, so what is
    // pinned here is its outcome: the strip renders in the order a reorder
    // leaves behind. `computeDragEndReorder` covers the arithmetic below.
    it("renders the columns in the order a reorder leaves them in", () => {
        openThreeColumns();
        render(<DocumentArea />);

        act(() => {
            useDocumentStore
                .getState()
                .setVisibleDocumentIds(
                    computeDragEndReorder(
                        { active: { id: "doc-1" }, over: { id: "doc-2" } } as never,
                        useDocumentStore.getState().visibleDocumentIds,
                    )!,
                );
        });

        expect(
            [...document.querySelectorAll("[data-doc-column-id]")].map((c) =>
                c.getAttribute("data-doc-column-id"),
            ),
        ).toEqual(["doc-2", "doc-1", "doc-a"]);
    });
});

describe("computeDragEndReorder", () => {
    it("returns the reordered id list when dropped on a different column", () => {
        const result = computeDragEndReorder(
            { active: { id: "doc-1" }, over: { id: "doc-2" } } as never,
            ["doc-1", "doc-2", "doc-3"],
        );

        expect(result).toEqual(["doc-2", "doc-1", "doc-3"]);
    });

    it("returns null when dropped on itself or outside any droppable", () => {
        expect(
            computeDragEndReorder(
                { active: { id: "doc-1" }, over: { id: "doc-1" } } as never,
                ["doc-1", "doc-2"],
            ),
        ).toBeNull();
        expect(
            computeDragEndReorder(
                { active: { id: "doc-1" }, over: null } as never,
                ["doc-1", "doc-2"],
            ),
        ).toBeNull();
    });
});

/**
 * #147, #162 — the Tag Filter's per-column navigation.
 *
 * Each visible column finds its own occurrences of the selected entity and
 * navigates them alone, so a person named 12 times in one manuscript and 111
 * times in another is two independent readings of the same selection.
 *
 * The menu is mocked here, and deliberately: on the current corpus the real one
 * is empty (#162), because the re-cut witnesses group their names by a
 * `@nymRef` id no file explains and the registry that resolves it is the next
 * slice. What these tests are about is the other half — given a menu and a
 * selection, does a column count, navigate and paint *its own* occurrences —
 * and that half is unchanged by where the entries came from. Mocking the seam
 * keeps it covered across the swap instead of dropping it and rediscovering it.
 *
 * The documents are not mocked. They carry the markup the shipped corpus
 * carries, so the selector that finds an occurrence is tested against the real
 * thing.
 */
describe("Tag Filter entity navigation", () => {
    // Two witnesses grouping their names the same way — the same `@nymRef`
    // across files, which is what makes a single selection resolve in both.
    function nymRefTei(id: number, spellings: string[]): TEIDoc {
        const parsed_json: TEINode = {
            tag: "TEI",
            children: [
                {
                    tag: "text",
                    children: [{
                        tag: "body",
                        children: spellings.map((spelling) => ({
                            tag: "name",
                            attrs: { type: "person", nymRef: "F64" },
                            children: [{
                                type: "text",
                                segments: [{ kind: "word", text: spelling, idx: 0 }],
                            }],
                        })),
                    }],
                },
            ],
        };
        return {
            id,
            title: `tei-${id}`,
            language: "ga",
            work: null,
            parsed_json,
            created_at: "",
            meta: { title: "", author: "", language: "", pbCount: 0 },
            anchors: [],
            word_array: [],
            name_index: null,
        };
    }

    const laud610: Document = {
        id: "doc-a", title: "Laud Misc. 610", format: "tei",
        content: nymRefTei(1, ["Find", "Ḟinn"]),
    };
    const lis204: Document = {
        id: "doc-b", title: "Book of Lismore", format: "tei",
        content: nymRefTei(2, ["Fionn", "Fhionn", "Finn"]),
    };
    // shakespear.xml's shape: text with no marked-up named entity in it at all
    const noEntities: Document = {
        id: "doc-c", title: "Shakespeare", format: "tei",
        content: twoWordTei(3, "hello", "world"),
    };

    // A manuscript that groups its names but never writes this one — the Táin
    // column has Cú Chulainn in it and no Find.
    const noFind: Document = {
        id: "doc-d", title: "Book of Leinster", format: "tei",
        content: twoWordTei(4, "Cú", "Chulainn"),
    };

    // What the registry slice will build: one entry for Find, carrying each
    // column's own count of him. Counts are per column of the menu, in the
    // order the columns were given to it — a column the menu does not cover is
    // simply absent, not a zero.
    //
    // A `null` count is the other silence: that column's document carries no
    // `@nymRef` at all, so it is not among the columns naming entities and has
    // no answer to give about anybody.
    function menuFor(...columns: [docId: string, count: number | null][]) {
        return {
            entries: [{
                id: "F64",
                kind: "person" as const,
                headword: "Find mac Cumaill",
                counts: columns.map(([, count]) => count ?? 0),
            }],
            columnIndexById: new Map(columns.map(([id], i) => [id, i])),
            columnsWithNameIndex: new Set(
                columns.filter(([, count]) => count !== null).map(([id]) => id),
            ),
        };
    }

    function show(...docs: Document[]) {
        useDocumentStore.setState({
            openDocuments: docs,
            visibleDocumentIds: docs.map((d) => d.id),
            activeDocumentId: docs[0]?.id ?? null,
        });
    }

    beforeEach(() => {
        useWorkspaceStore.setState({
            selectedEntityId: null,
            entityIndexByDocument: {},
        });
    });

    it("shows no navigation card until an entity is selected", () => {
        show(laud610);
        entityMenu.current = menuFor(["doc-a", 2]);
        render(<DocumentArea />);

        expect(screen.queryByText("Find mac Cumaill")).not.toBeInTheDocument();
    });

    //Test: each column counts its own occurrences of the same person, found by
    //the group id rather than by any one spelling of the name
    it("gives each column its own count of the selected entity", () => {
        show(laud610, lis204);
        entityMenu.current = menuFor(["doc-a", 2], ["doc-b", 3]);
        render(<DocumentArea />);

        act(() => useWorkspaceStore.getState().setSelectedEntityId("F64"));

        expect(screen.getByText("1 / 2")).toBeInTheDocument();
        expect(screen.getByText("1 / 3")).toBeInTheDocument();
    });

    //Test: → moves this column alone, and never the other
    it("navigates one column's occurrences without moving another's", () => {
        show(laud610, lis204);
        entityMenu.current = menuFor(["doc-a", 2], ["doc-b", 3]);
        render(<DocumentArea />);
        act(() => useWorkspaceStore.getState().setSelectedEntityId("F64"));

        fireEvent.click(screen.getAllByLabelText("Next occurrence")[0]);

        expect(screen.getByText("2 / 2")).toBeInTheDocument();
        expect(screen.getByText("1 / 3")).toBeInTheDocument();
    });

    //Test: a column the menu says nothing about degrades to no card and no
    //error — no fallback to matching by element name, which is #147's removal
    it("shows no card for a column the menu does not cover", () => {
        show(laud610, noEntities);
        entityMenu.current = menuFor(["doc-a", 2]);
        render(<DocumentArea />);

        act(() => useWorkspaceStore.getState().setSelectedEntityId("F64"));

        expect(screen.getAllByLabelText("Next occurrence")).toHaveLength(1);
    });

    //Test: a document with no `@nymRef` in it was never asked the question, so
    //it gets no card rather than a card saying nobody is in it
    it("shows no card for a column whose document declares no @nymRef", () => {
        show(laud610, noEntities);
        entityMenu.current = menuFor(["doc-a", 2], ["doc-c", null]);
        render(<DocumentArea />);

        act(() => useWorkspaceStore.getState().setSelectedEntityId("F64"));

        expect(screen.getAllByLabelText("Next occurrence")).toHaveLength(1);
    });

    //Test: a manuscript that groups names and never writes this one says so —
    //an absence a researcher comparing witnesses came to find, not a column
    //that quietly drops out of the comparison
    it("says a column names the entity nowhere, rather than dropping its card", () => {
        show(laud610, noFind);
        entityMenu.current = menuFor(["doc-a", 2], ["doc-d", 0]);
        render(<DocumentArea />);

        act(() => useWorkspaceStore.getState().setSelectedEntityId("F64"));

        expect(screen.getAllByText("Find mac Cumaill")).toHaveLength(2);
        expect(screen.getByText("none here")).toBeInTheDocument();
    });

    //Test: and offers no navigation there — there is nothing to step through
    it("disables the arrows on a column that never names the entity", () => {
        show(laud610, noFind);
        entityMenu.current = menuFor(["doc-a", 2], ["doc-d", 0]);
        render(<DocumentArea />);

        act(() => useWorkspaceStore.getState().setSelectedEntityId("F64"));

        expect(screen.getAllByLabelText("Next occurrence")[1]).toBeDisabled();
        expect(screen.getAllByLabelText("Previous occurrence")[1]).toBeDisabled();
    });

    //Test: stepping a column brings the occurrence it landed on into view, in
    //that column — the spans are already rendered, so this is the whole of
    //"go to the next one"
    it("scrolls the column to the occurrence it steps onto", () => {
        show(laud610);
        entityMenu.current = menuFor(["doc-a", 2]);
        const scrollIntoView = vi.spyOn(Element.prototype, "scrollIntoView");
        render(<DocumentArea />);
        act(() => useWorkspaceStore.getState().setSelectedEntityId("F64"));

        fireEvent.click(screen.getByLabelText("Next occurrence"));

        const scrolledTo = scrollIntoView.mock.contexts.at(-1) as Element;
        expect(scrolledTo.textContent).toBe("Ḟinn");
        scrollIntoView.mockRestore();
    });

    //Test: every spelling of one person highlights, the current one apart from
    //the rest, and no other named entity is touched
    it("paints the current occurrence and its siblings in separate tiers", () => {
        show(laud610);
        entityMenu.current = menuFor(["doc-a", 2]);
        render(<DocumentArea />);

        act(() => useWorkspaceStore.getState().setSelectedEntityId("F64"));

        const painted = (name: string) =>
            [...(CSS.highlights.get(name) ?? [])].map((r) => r.toString());
        expect(painted("tag-entity-active")).toEqual(["Find"]);
        expect(painted("tag-entity-other")).toEqual(["Ḟinn"]);
    });

    //Test: the two features share the screen — neither repaint clears the other
    it("keeps the search highlight while an entity is selected", async () => {
        show(teiDocA);
        entityMenu.current = menuFor(["doc-a", 2]);
        mockedSearch.mockResolvedValue([span(0, 1)]);
        render(<DocumentArea />);
        await act(async () => {
            useSearchStore.getState().setQuery("hello");
            await useSearchStore.getState().runSearch(1, "doc-a");
        });

        act(() => useWorkspaceStore.getState().setSelectedEntityId("F64"));

        expect([...(CSS.highlights.get("search-match-active") ?? [])]
            .map((r) => r.toString())).toEqual(["hello"]);
    });
});

// The other two of the three places a Local Document's limit is stated (#175).
// Search runs against TEI only, so a `.txt`/`.docx` column is filtered out
// before the request is built — and a column that was never asked the question
// must not print an answer to it. This is the distinction #164 already settled
// on the entity side, applied to search.
describe("a Local Document says it is reading-only (#175)", () => {
    const READING_ONLY = "Reading only";

    function openLocalColumn() {
        useDocumentStore.setState({
            openDocuments: [localDoc],
            visibleDocumentIds: ["doc-local"],
            activeDocumentId: "doc-local",
        });
    }

    //Test: the chip is a property of the Document, true from the moment it
    //opens — before any search has been attempted.
    it("marks the column Reading only in its header, from the moment it opens", () => {
        openLocalColumn();
        render(<DocumentArea />);

        const chip = screen.getByText(READING_ONLY);
        expect(chip).toBeInTheDocument();
        expect(
            chip.closest("header")?.contains(screen.getByText("My Notes")),
        ).toBe(true);
    });

    //Test: the chip is the only thing the column says about itself, and at the
    //column's floor width its two words can clip — so it carries the whole
    //sentence, the way the truncating title button carries its own.
    it("explains itself in a tooltip that never calls the file an upload", () => {
        openLocalColumn();
        render(<DocumentArea />);

        const tooltip = screen.getByText(READING_ONLY).getAttribute("title")!;
        expect(tooltip).toMatch(/not searchable/i);
        expect(tooltip).toMatch(/stay in your browser/i);
        expect(tooltip).not.toMatch(/upload/i);
    });

    //Test: "No search results" is a claim about the file's text; the truth is
    //that the file was never searched. The column stays silent instead.
    it("renders no result card at all, not an empty one", () => {
        openLocalColumn();
        render(<DocumentArea />);

        expect(screen.queryByText("No search results")).not.toBeInTheDocument();
        expect(screen.queryByText("Searching…")).not.toBeInTheDocument();
        expect(screen.queryByText(/^Result \d/)).not.toBeInTheDocument();
    });

    //Test: a search the visitor runs from the toolbar reaches every TEI column
    //and skips this one — so the silence has to survive that search, not just
    //the state before it.
    it("keeps its silence while a search of the other columns is in flight", () => {
        useDocumentStore.setState({
            openDocuments: [localDoc, doc],
            visibleDocumentIds: ["doc-local", "doc-1"],
            activeDocumentId: "doc-1",
        });
        useSearchStore.setState({
            isSearchingByDocument: { "doc-1": true },
        });

        render(<DocumentArea />);

        const localColumn = screen.getByText("My Notes").closest("article")!;
        expect(localColumn.textContent).not.toMatch(/Searching|search results/i);
        // ...while the TEI column beside it reports on the search it is running
        expect(screen.getByText("Searching…")).toBeInTheDocument();
    });

    //Test: the chip belongs to the Local Document alone — a TEI column is
    //searchable and must not be labelled as if it were not.
    it("leaves a TEI column unmarked and keeps its result card", () => {
        useSearchStore.setState({
            resultsByDocument: { "doc-1": [result] },
            activeResultIndexByDocument: { "doc-1": 0 },
        });

        render(<DocumentArea />);

        expect(screen.queryByText(READING_ONLY)).not.toBeInTheDocument();
        expect(screen.getByText("Result 1 / 1")).toBeInTheDocument();
    });

    //Test: a Local Document is never uploaded and never stored (CONTEXT.md), so
    //nothing the column says may suggest the file left the machine.
    it("never calls the file an upload", () => {
        openLocalColumn();
        render(<DocumentArea />);

        expect(document.body.textContent).not.toMatch(/upload/i);
    });
});

// A Manuscript opens as a Column in the same strip as the Documents (ADR-0025):
// the same header, its page images inside, and none of a text's furniture.
describe("Manuscript Columns (#201)", () => {
    const lismore = manuscriptColumnId("book-of-lismore");
    const ucd = manuscriptColumnId("ucd-ms-a-4");

    function openWithManuscripts() {
        useDocumentStore.setState({
            openDocuments: [doc, localDoc],
            openManuscripts: ["book-of-lismore", "ucd-ms-a-4"],
            visibleDocumentIds: ["doc-1", lismore, "doc-local", ucd],
        });
    }

    const manuscriptColumn = (id: string) =>
        document.querySelector<HTMLElement>(`[data-manuscript-column-id="${id}"]`)!;

    it("renders each open manuscript as its own column, with its viewer", () => {
        openWithManuscripts();
        render(<DocumentArea />);

        expect(
            screen.getAllByTestId("manuscript-viewer").map((v) => v.textContent),
        ).toEqual(["book-of-lismore", "ucd-ms-a-4"]);
        expect(manuscriptColumn(lismore)).toHaveTextContent("Book of Lismore (UCC)");
    });

    it("gives it a Document Column's header: grip title button and ✕", () => {
        openWithManuscripts();
        render(<DocumentArea />);

        const header = manuscriptColumn(lismore).querySelector("header")!;
        expect(header.querySelector('[data-tour="column-grip"]')).toHaveTextContent(
            "Book of Lismore (UCC)",
        );
        expect(header).toHaveTextContent("✕");
    });

    it("sits in the strip in reading order, among the document columns", () => {
        openWithManuscripts();
        render(<DocumentArea />);

        const strip = document.querySelector("[data-column-strip]")!;
        expect(
            [...strip.children].map(
                (c) =>
                    c.getAttribute("data-doc-column-id") ??
                    c.getAttribute("data-manuscript-column-id"),
            ),
        ).toEqual(["doc-1", lismore, "doc-local", ucd]);
    });

    it("follows a drag like any other column", () => {
        openWithManuscripts();
        render(<DocumentArea />);

        act(() => {
            useDocumentStore
                .getState()
                .setVisibleDocumentIds(
                    computeDragEndReorder(
                        { active: { id: ucd }, over: { id: "doc-1" } } as never,
                        useDocumentStore.getState().visibleDocumentIds,
                    )!,
                );
        });

        const strip = document.querySelector("[data-column-strip]")!;
        expect(strip.firstElementChild).toBe(manuscriptColumn(ucd));
        // the viewer moved with it rather than being swapped for another book
        expect(manuscriptColumn(ucd)).toHaveTextContent("ucd-ms-a-4");
    });

    it("keeps the readable minimum width, like every column (ADR-0019)", () => {
        openWithManuscripts();
        render(<DocumentArea />);

        expect(manuscriptColumn(lismore).style.minWidth).toBe(`${COLUMN_MIN_WIDTH_PX}px`);
    });

    // Page images are self-evidently not searchable text; a chip saying so
    // would be noise, and a result card would be a claim about a search that
    // never ran against it (CONTEXT.md → Column).
    it("carries no Reading only chip and no result card, even mid-search", () => {
        openWithManuscripts();
        useSearchStore.setState({ isSearchingByDocument: { "doc-1": true } });
        render(<DocumentArea />);

        const column = manuscriptColumn(lismore);
        expect(column).not.toHaveTextContent("Reading only");
        expect(column.textContent).not.toMatch(/Searching|search results|Result \d/);
    });

    it("closes with its ✕ and leaves the other columns alone", () => {
        vi.spyOn(window, "confirm").mockReturnValue(true);
        openWithManuscripts();
        render(<DocumentArea />);

        const close = manuscriptColumn(lismore).querySelector("header")!
            .lastElementChild as HTMLElement;
        fireEvent.click(close);

        const s = useDocumentStore.getState();
        expect(s.openManuscripts).toEqual(["ucd-ms-a-4"]);
        expect(s.visibleDocumentIds).toEqual(["doc-1", "doc-local", ucd]);
        expect(document.querySelector(`[data-manuscript-column-id="${lismore}"]`)).toBeNull();
    });
});

describe("Page Jump (#198)", () => {
    const acallam = { id: 1, name: "Acallam na Senórach", slug: "acallam" };
    const otherWork = { id: 2, name: "Another Work", slug: "another" };

    // A page break as a test document carries one: a page of Stokes's printed
    // edition (`pb xml:id`) or a page of the manuscript (`pb n`).
    type PageMark = { stokes: string } | { folio: string };

    // A TEI document whose one paragraph carries the given print-edition pages
    // (`pb xml:id`) and manuscript pages (`pb n`), each between two words — the
    // way every `pb` in the corpus sits mid-sentence.
    function pagedTei(
        id: number,
        work: TEIDoc["work"],
        pages: PageMark[],
    ): TEIDoc {
        const word = (text: string): TEINode => ({
            type: "text",
            segments: [{ kind: "word", text, idx: 0 }],
        });
        const children: TEINode[] = [word("prima")];
        for (const page of pages) {
            children.push({
                tag: "pb",
                attrs: "stokes" in page ? { id: page.stokes } : { edRef: "X", n: page.folio },
            });
            children.push(word("uerbum"));
        }
        return {
            ...twoWordTei(id, "a", "b"),
            work,
            parsed_json: { tag: "body", children: [{ tag: "p", children }] },
        };
    }

    const column = (
        id: string,
        work: TEIDoc["work"],
        pages: PageMark[],
        backendId: number,
    ): Document => ({ id, title: id, format: "tei", content: pagedTei(backendId, work, pages) });

    const laud = column("doc-laud", acallam, [{ stokes: "Stokes_p.69" }, { stokes: "Stokes_p.70" }], 10);
    const lis = column("doc-lis", acallam, [{ stokes: "Stokes_p.69" }, { stokes: "Stokes_p.70" }], 11);
    const fran = column("doc-fran", acallam, [{ stokes: "Stokes_p.70" }], 12);

    function openColumns(...docs: Document[]) {
        useDocumentStore.setState({
            openDocuments: docs,
            openManuscripts: [],
            visibleDocumentIds: docs.map((d) => d.id),
            activeDocumentId: docs[0].id,
        });
        render(<DocumentArea />);
    }

    const columnEl = (id: string) =>
        document.querySelector<HTMLElement>(`[data-doc-column-id="${id}"]`)!;
    // The pane that scrolls a column's text, inside its header and cards.
    const pane = (id: string) =>
        columnEl(id).querySelector<HTMLElement>("[data-column-text-pane]")!;
    const locator = (id: string, label: string) =>
        [...columnEl(id).querySelectorAll<HTMLElement>('[data-tei-tag="pb"]')].find(
            (pb) => pb.textContent === label,
        )!;

    // jsdom lays nothing out, so every box is at 0. An element is "at" an
    // on-screen height by being told so; which elements are read, and what is
    // done with the difference, is the code under test.
    function placeAt(el: Element, top: number) {
        el.getBoundingClientRect = () =>
            ({ top, bottom: top + 16, left: 0, right: 0, width: 0, height: 16, x: 0, y: top }) as DOMRect;
    }

    it("brings every other column of the Work to the same page, lined up at the clicked locator's height", () => {
        openColumns(laud, lis, fran);
        pane("doc-laud").scrollTop = 100;
        pane("doc-lis").scrollTop = 250;
        pane("doc-fran").scrollTop = 400;
        // The strip is scrolled sideways: FranA4 is out of view to the right.
        const strip = document.querySelector<HTMLElement>("[data-column-strip]")!;
        strip.scrollLeft = 640;

        placeAt(locator("doc-lis", "Stokes_p.70"), 300);
        placeAt(locator("doc-laud", "Stokes_p.70"), 900); // 600px below the click
        placeAt(locator("doc-fran", "Stokes_p.70"), 200); // 100px above it

        fireEvent.click(locator("doc-lis", "Stokes_p.70"));

        expect(pane("doc-laud").scrollTop).toBe(700);
        expect(pane("doc-fran").scrollTop).toBe(300);
        // The clicked column is where the reader already is.
        expect(pane("doc-lis").scrollTop).toBe(250);
        // Each column scrolls itself; the strip is not brought round to them.
        expect(strip.scrollLeft).toBe(640);
    });

    it("leaves a column of a different Work, an unassigned document and a Local Document where they are", () => {
        const elsewhere = column("doc-other", otherWork, [{ stokes: "Stokes_p.70" }], 20);
        // `shakespear.xml` and the serafin samples belong to no Work: having no
        // Work is not the same Work as another document that has none.
        const unassigned = column("doc-unassigned", null, [{ stokes: "Stokes_p.70" }], 21);
        const unassigned2 = column("doc-unassigned-2", null, [{ stokes: "Stokes_p.70" }], 22);
        openColumns(lis, elsewhere, unassigned, unassigned2, localDoc);
        for (const id of ["doc-other", "doc-unassigned", "doc-unassigned-2", "doc-local"]) {
            pane(id).scrollTop = 100;
        }
        placeAt(locator("doc-lis", "Stokes_p.70"), 300);
        placeAt(locator("doc-other", "Stokes_p.70"), 900);
        placeAt(locator("doc-unassigned", "Stokes_p.70"), 900);
        placeAt(locator("doc-unassigned-2", "Stokes_p.70"), 900);

        fireEvent.click(locator("doc-lis", "Stokes_p.70"));
        fireEvent.click(locator("doc-unassigned", "Stokes_p.70"));

        for (const id of ["doc-other", "doc-unassigned", "doc-unassigned-2", "doc-local"]) {
            expect(pane(id).scrollTop).toBe(100);
        }
    });

    it("matches the locator verbatim, and goes to the first occurrence of it", () => {
        // `Stokes_p.700` and `Stokes_p.7` share a prefix with the clicked page
        // and are not it; nothing is parsed out of the id to find a "nearest".
        const nearMisses = column(
            "doc-near",
            acallam,
            [{ stokes: "Stokes_p.700" }, { stokes: "Stokes_p.7" }, { stokes: "stokes_p.70" }],
            30,
        );
        const twice = column(
            "doc-twice",
            acallam,
            [{ stokes: "Stokes_p.69" }, { stokes: "Stokes_p.70" }, { stokes: "Stokes_p.70" }],
            31,
        );
        openColumns(lis, nearMisses, twice);
        pane("doc-near").scrollTop = 100;
        pane("doc-twice").scrollTop = 100;
        placeAt(locator("doc-lis", "Stokes_p.70"), 300);
        for (const pb of columnEl("doc-near").querySelectorAll('[data-tei-tag="pb"]')) placeAt(pb, 900);
        const [first, second] = [...columnEl("doc-twice").querySelectorAll<HTMLElement>('[data-tei-tag="pb"]')]
            .filter((pb) => pb.textContent === "Stokes_p.70");
        placeAt(first, 500);
        placeAt(second, 1500);

        fireEvent.click(locator("doc-lis", "Stokes_p.70"));

        expect(pane("doc-near").scrollTop).toBe(100);
        expect(pane("doc-twice").scrollTop).toBe(300);
    });

    // #218 — the locator says it is a control in a hover tip, which lives
    // outside the column so neither the column's edges nor the strip's sideways
    // scroll can clip it.
    describe("hover tip (#218)", () => {
        const hoverTip = () => document.querySelector<HTMLElement>("[data-hover-tip]");

        function hover(el: HTMLElement) {
            fireEvent.pointerEnter(el);
            act(() => vi.advanceTimersByTime(HOVER_TIP_DELAY_MS));
        }

        it("shows over the column, outside it, and goes when the column scrolls", () => {
            vi.useFakeTimers();
            try {
                openColumns(laud, lis);
                hover(locator("doc-lis", "Stokes_p.70"));

                expect(hoverTip()).toHaveTextContent("Stokes_p.70");
                expect(hoverTip()).toHaveTextContent("Click to line up the other columns");
                expect(columnEl("doc-lis")).not.toContainElement(hoverTip());

                fireEvent.scroll(pane("doc-lis"));
                expect(hoverTip()).toBeNull();
            } finally {
                vi.useRealTimers();
            }
        });

        it("goes on mouse down, and the click still jumps", () => {
            vi.useFakeTimers();
            try {
                openColumns(laud, lis);
                pane("doc-laud").scrollTop = 0;
                placeAt(locator("doc-lis", "Stokes_p.70"), 300);
                placeAt(locator("doc-laud", "Stokes_p.70"), 900);
                const clicked = locator("doc-lis", "Stokes_p.70");
                hover(clicked);

                fireEvent.pointerDown(clicked);
                expect(hoverTip()).toBeNull();
                fireEvent.click(clicked);
                expect(pane("doc-laud").scrollTop).toBe(600);
            } finally {
                vi.useRealTimers();
            }
        });

        it("leaves the search hits either side of the locator highlighting exactly their own words", () => {
            // `ante <pb Stokes_p.70/> post`, both words in the <p> (anchor 1).
            // Highlighting counts a word's characters against the text nodes
            // whose parent is that <p>, so a single character of the tip landing
            // in the pane would shift `post` and paint the wrong letters.
            const word = (text: string, idx: number): TEINode => ({
                type: "text",
                segments: [{ kind: "word", text, idx }],
            });
            const beside: TEIDoc = {
                ...twoWordTei(30, "ante", "post"),
                parsed_json: {
                    tag: "body",
                    children: [
                        {
                            tag: "p",
                            children: [
                                { type: "text", segments: [{ kind: "word", text: "ante", idx: 0 }, { kind: "sep", text: " " }] },
                                { tag: "pb", attrs: { id: "Stokes_p.70" } },
                                word("post", 1),
                            ],
                        },
                    ],
                },
                anchors: [{ id: 1, tag: "p", word_char_offsets: [[0, 0, 4], [1, 5, 9]] }],
            };
            const active = () =>
                [...(CSS.highlights.get("search-match-active") ?? [])].map((r) => r.toString());

            vi.useFakeTimers();
            try {
                openColumns({ id: "doc-beside", title: "Beside", format: "tei", content: beside });
                hover(locator("doc-beside", "Stokes_p.70"));
                expect(hoverTip()).not.toBeNull();

                act(() => {
                    useSearchStore.setState({
                        resultsByDocument: { "doc-beside": [span(0, 1), span(1, 2)] },
                        activeResultIndexByDocument: { "doc-beside": 0 },
                    });
                });
                expect(active()).toEqual(["ante"]);

                act(() => {
                    useSearchStore.setState({ activeResultIndexByDocument: { "doc-beside": 1 } });
                });
                expect(active()).toEqual(["post"]);
            } finally {
                vi.useRealTimers();
            }
        });
    });

    it("flashes the found locator in each column that jumped, briefly", () => {
        vi.useFakeTimers();
        try {
            openColumns(laud, lis);
            fireEvent.click(locator("doc-lis", "Stokes_p.70"));

            expect(locator("doc-laud", "Stokes_p.70")).toHaveAttribute("data-page-jump-flash");
            // Only the found locator: not the clicked one, not another page.
            expect(locator("doc-lis", "Stokes_p.70")).not.toHaveAttribute("data-page-jump-flash");
            expect(locator("doc-laud", "Stokes_p.69")).not.toHaveAttribute("data-page-jump-flash");

            act(() => vi.advanceTimersByTime(PAGE_JUMP_FLASH_MS - 100));
            expect(locator("doc-laud", "Stokes_p.70")).toHaveAttribute("data-page-jump-flash");
            act(() => vi.advanceTimersByTime(200));
            expect(locator("doc-laud", "Stokes_p.70")).not.toHaveAttribute("data-page-jump-flash");
        } finally {
            vi.useRealTimers();
        }
    });

    it("does nothing new for a Manuscript Locator", () => {
        const laudFolio = column("doc-laud-f", acallam, [{ folio: "fol.124" }], 40);
        const lisFolio = column("doc-lis-f", acallam, [{ folio: "fol.124" }], 41);
        openColumns(laudFolio, lisFolio);
        pane("doc-laud-f").scrollTop = 100;
        placeAt(locator("doc-lis-f", "[fol.124]"), 300);
        placeAt(locator("doc-laud-f", "[fol.124]"), 900);

        fireEvent.click(locator("doc-lis-f", "[fol.124]"));

        expect(pane("doc-laud-f").scrollTop).toBe(100);
        expect(locator("doc-laud-f", "[fol.124]")).not.toHaveAttribute("data-page-jump-flash");
    });

    it("only moves the columns: each keeps its search result and Tag Filter occurrence", () => {
        openColumns(laud, lis);
        useSearchStore.setState({
            query: "Oisín",
            resultsByDocument: { "doc-laud": [span(0, 0), span(1, 1), span(0, 1)] },
            activeResultIndexByDocument: { "doc-laud": 2 },
        });
        useWorkspaceStore.setState({ entityIndexByDocument: { "doc-laud": 4, "doc-lis": 1 } });
        const searchBefore = useSearchStore.getState();

        fireEvent.click(locator("doc-lis", "Stokes_p.70"));

        expect(useSearchStore.getState().activeResultIndexByDocument).toEqual({ "doc-laud": 2 });
        expect(useSearchStore.getState().query).toBe("Oisín");
        expect(useWorkspaceStore.getState().entityIndexByDocument).toEqual({ "doc-laud": 4, "doc-lis": 1 });
        // Not a search: nothing ran, so nothing could reach Search History.
        expect(mockedSearch).not.toHaveBeenCalled();
        expect(useSearchStore.getState()).toBe(searchBefore);
    });

    it("jumps from the keyboard too, since the locator is a button", () => {
        openColumns(laud, lis);
        pane("doc-laud").scrollTop = 100;
        placeAt(locator("doc-lis", "Stokes_p.70"), 300);
        placeAt(locator("doc-laud", "Stokes_p.70"), 900);

        fireEvent.keyDown(locator("doc-lis", "Stokes_p.70"), { key: "Enter" });

        expect(pane("doc-laud").scrollTop).toBe(700);
    });
    describe("notices (#199)", () => {
        // The three Versions the issue reads from: G126 has no p.73.
        const laud610 = column("doc-laud", acallam, [{ stokes: "Stokes_p.70" }, { stokes: "Stokes_p.73" }], 10);
        const franA4 = column("doc-fran", acallam, [{ stokes: "Stokes_p.70" }, { stokes: "Stokes_p.73" }], 12);
        const g126 = column("doc-g126", acallam, [{ stokes: "Stokes_p.70" }], 13);
        const inColumn = (id: string) => within(columnEl(id));

        it("a Version without the page stays put and says so; the others jump", () => {
            openColumns(laud610, franA4, g126);
            pane("doc-fran").scrollTop = 100;
            pane("doc-g126").scrollTop = 100;
            placeAt(locator("doc-laud", "Stokes_p.73"), 0);
            placeAt(locator("doc-fran", "Stokes_p.73"), 500);

            fireEvent.click(locator("doc-laud", "Stokes_p.73"));

            expect(pane("doc-fran").scrollTop).toBe(600);
            expect(pane("doc-g126").scrollTop).toBe(100);
            expect(inColumn("doc-g126").getByRole("status")).toHaveTextContent(
                "Stokes_p.73 not found in this Version",
            );
            expect(inColumn("doc-fran").queryByRole("status")).not.toBeInTheDocument();
            expect(inColumn("doc-laud").queryByRole("status")).not.toBeInTheDocument();
        });

        it("the next Page Jump clears a notice where the page is found, and renames it where it misses again", () => {
            const onlyP74 = column("doc-p74", acallam, [{ stokes: "Stokes_p.74" }], 15);
            openColumns(laud610, franA4, g126, onlyP74);
            fireEvent.click(locator("doc-laud", "Stokes_p.73"));
            expect(inColumn("doc-g126").getByRole("status")).toHaveTextContent("Stokes_p.73 not found");
            expect(inColumn("doc-p74").getByRole("status")).toHaveTextContent("Stokes_p.73 not found");

            pane("doc-g126").scrollTop = 100;
            placeAt(locator("doc-laud", "Stokes_p.70"), 0);
            placeAt(locator("doc-g126", "Stokes_p.70"), 400);
            fireEvent.click(locator("doc-laud", "Stokes_p.70"));

            expect(pane("doc-g126").scrollTop).toBe(500);
            expect(inColumn("doc-g126").queryByRole("status")).not.toBeInTheDocument();
            expect(inColumn("doc-p74").getByRole("status")).toHaveTextContent(
                "Stokes_p.70 not found in this Version",
            );
        });

        it("with no other Version of the Work open, the clicked column says where to go", () => {
            const elsewhere = column("doc-other", otherWork, [{ stokes: "Stokes_p.70" }], 20);
            openColumns(lis, elsewhere);

            fireEvent.click(locator("doc-lis", "Stokes_p.70"));

            expect(inColumn("doc-lis").getByRole("status")).toHaveTextContent(
                "Open another Version of this Work to jump to Stokes_p.70",
            );
            expect(inColumn("doc-other").queryByRole("status")).not.toBeInTheDocument();
        });

        it("an Unassigned document has nowhere to jump either, even beside another Unassigned one", () => {
            const unassigned = column("doc-unassigned", null, [{ stokes: "Stokes_p.70" }], 21);
            const unassigned2 = column("doc-unassigned-2", null, [{ stokes: "Stokes_p.70" }], 22);
            openColumns(unassigned, unassigned2);

            fireEvent.click(locator("doc-unassigned", "Stokes_p.70"));

            expect(inColumn("doc-unassigned").getByRole("status")).toHaveTextContent(
                "Open another Version of this Work to jump to Stokes_p.70",
            );
            expect(inColumn("doc-unassigned-2").queryByRole("status")).not.toBeInTheDocument();
        });

        it("✕ dismisses a notice", () => {
            openColumns(laud610, franA4, g126);
            fireEvent.click(locator("doc-laud", "Stokes_p.73"));

            fireEvent.click(inColumn("doc-g126").getByRole("button", { name: "Dismiss Page Jump notice" }));

            expect(inColumn("doc-g126").queryByRole("status")).not.toBeInTheDocument();
        });

        it("closing a column takes its notice with it, so reopening the document starts clean", () => {
            vi.spyOn(window, "confirm").mockReturnValue(true);
            openColumns(laud610, franA4, g126);
            fireEvent.click(locator("doc-laud", "Stokes_p.73"));

            const close = columnEl("doc-g126").querySelector("header")!.lastElementChild as HTMLElement;
            fireEvent.click(close);
            expect(columnEl("doc-g126")).toBeNull();
            act(() => {
                useDocumentStore.setState({
                    openDocuments: [laud610, franA4, g126],
                    visibleDocumentIds: ["doc-laud", "doc-fran", "doc-g126"],
                });
            });

            expect(inColumn("doc-g126").queryByRole("status")).not.toBeInTheDocument();
        });
    });

    // #221 — a short line on the column's scrollbar for every page of Stokes,
    // at its place in the whole column.
    describe("Overview Rail (#221)", () => {
        // jsdom lays nothing out and never calls a ResizeObserver. The rail
        // measures whenever one fires; `relayout` fires them all, the way a
        // font size change or a column resize would.
        let observers: Array<() => void> = [];
        const RealResizeObserver = globalThis.ResizeObserver;
        beforeEach(() => {
            observers = [];
            globalThis.ResizeObserver = class {
                private readonly fire: () => void;
                constructor(callback: ResizeObserverCallback) {
                    this.fire = () => callback([], this as unknown as ResizeObserver);
                }
                observe() {
                    observers.push(this.fire);
                }
                unobserve() {}
                disconnect() {
                    observers = observers.filter((fire) => fire !== this.fire);
                }
            } as unknown as typeof ResizeObserver;
            return () => {
                globalThis.ResizeObserver = RealResizeObserver;
            };
        });
        const relayout = () => act(() => observers.forEach((fire) => fire()));

        // A column whose text is `scrollHeight` tall in a pane `clientHeight` tall.
        function sizePane(id: string, scrollHeight: number, clientHeight: number) {
            Object.defineProperty(pane(id), "scrollHeight", { configurable: true, value: scrollHeight });
            Object.defineProperty(pane(id), "clientHeight", { configurable: true, value: clientHeight });
        }
        const marks = (id: string) =>
            [...columnEl(id).querySelectorAll<HTMLElement>("[data-rail-mark]")];
        // Where each line is drawn on the track: its own `top`.
        const markTops = (id: string) => marks(id).map((m) => m.style.top);

        it("draws one line per page of Stokes, at its place in the whole column", () => {
            const three = column(
                "doc-three",
                acallam,
                [{ stokes: "Stokes_p.69" }, { folio: "fol.124" }, { stokes: "Stokes_p.70" }, { stokes: "Stokes_p.71" }],
                50,
            );
            openColumns(three);
            sizePane("doc-three", 4000, 500);
            placeAt(locator("doc-three", "Stokes_p.69"), 0);
            placeAt(locator("doc-three", "Stokes_p.70"), 800);
            placeAt(locator("doc-three", "Stokes_p.71"), 2000);
            relayout();

            // 4000px of text on a 500px track; the manuscript's folio is not a
            // page of Stokes and gets no line.
            expect(markTops("doc-three")).toEqual(["0px", "100px", "250px"]);

            // A bigger font pushes the pages down: the lines follow.
            sizePane("doc-three", 8000, 500);
            placeAt(locator("doc-three", "Stokes_p.70"), 1600);
            placeAt(locator("doc-three", "Stokes_p.71"), 4000);
            relayout();
            expect(markTops("doc-three")).toEqual(["0px", "100px", "250px"]);

            // A narrower pane once a Manuscript column opens beside it.
            sizePane("doc-three", 8000, 400);
            relayout();
            expect(markTops("doc-three")).toEqual(["0px", "80px", "200px"]);
        });

        it("leaves a Manuscript column, and a column with nothing to scroll, without lines", () => {
            useDocumentStore.setState({
                openDocuments: [laud],
                openManuscripts: ["book-of-lismore"],
                visibleDocumentIds: ["doc-laud", manuscriptColumnId("book-of-lismore")],
                activeDocumentId: "doc-laud",
            });
            render(<DocumentArea />);
            sizePane("doc-laud", 500, 500);
            relayout();

            expect(marks("doc-laud")).toEqual([]);
            expect(document.querySelectorAll("[data-rail-mark]")).toHaveLength(0);
        });

        // Two columns of the Work, each with both pages, laid out and measured.
        function openRailed() {
            openColumns(laud, lis);
            for (const id of ["doc-laud", "doc-lis"]) {
                sizePane(id, 4000, 500);
                placeAt(locator(id, "Stokes_p.69"), 400);
                placeAt(locator(id, "Stokes_p.70"), 2400);
            }
            relayout();
        }
        const mark = (id: string, pageId: string) =>
            marks(id).find((m) => m.dataset.pageId === pageId)!;

        it("names the page in a one-line hover tip", () => {
            vi.useFakeTimers();
            try {
                openRailed();
                fireEvent.pointerEnter(mark("doc-lis", "Stokes_p.70"));
                act(() => vi.advanceTimersByTime(HOVER_TIP_DELAY_MS));

                const tip = document.querySelector<HTMLElement>("[data-hover-tip]")!;
                expect(tip.textContent).toBe("Stokes_p.70");
                expect(columnEl("doc-lis")).not.toContainElement(tip);
            } finally {
                vi.useRealTimers();
            }
        });

        it("brings the page to the top of its own column on a click, and moves no other column", () => {
            openRailed();
            pane("doc-laud").scrollTop = 100;
            pane("doc-lis").scrollTop = 100;
            // On screen, 100px scrolled: the page is 2300px below the pane's top.
            placeAt(locator("doc-lis", "Stokes_p.70"), 2300);

            fireEvent.click(mark("doc-lis", "Stokes_p.70"));

            expect(pane("doc-lis").scrollTop).toBe(2400);
            expect(locator("doc-lis", "Stokes_p.70")).toHaveAttribute("data-page-jump-flash");
            expect(pane("doc-laud").scrollTop).toBe(100);
            expect(columnEl("doc-laud").querySelector("[data-page-jump-flash]")).toBeNull();
        });

        it("passes everything but its lines through to the native scrollbar, and hands a wheel over a line to the column", () => {
            openRailed();
            const rail = columnEl("doc-lis").querySelector<HTMLElement>("[data-overview-rail]")!;
            // Drag, track clicks and the wheel reach the scrollbar under the
            // rail; only the lines take the pointer.
            expect(rail).toHaveClass("pointer-events-none");
            expect(mark("doc-lis", "Stokes_p.69")).toHaveClass("pointer-events-auto");

            pane("doc-lis").scrollTop = 100;
            fireEvent.wheel(mark("doc-lis", "Stokes_p.69"), { deltaY: 120, deltaMode: 0 });
            expect(pane("doc-lis").scrollTop).toBe(220);
            // Firefox's mouse wheel counts in lines.
            fireEvent.wheel(mark("doc-lis", "Stokes_p.69"), { deltaY: -3, deltaMode: 1 });
            expect(pane("doc-lis").scrollTop).toBe(172);
            // A pinch is a wheel with Ctrl held: it zooms the page, never scrolls.
            fireEvent.wheel(mark("doc-lis", "Stokes_p.69"), { deltaY: 40, deltaMode: 0, ctrlKey: true });
            expect(pane("doc-lis").scrollTop).toBe(172);
        });
    });
});

describe("Skipped-images dismissible banner (#227)", () => {
    it("shows a 1-line dismissible banner when a TEI upload has skipped images", () => {
        const teiWithSkippedImages: Document = {
            id: "doc-tei-99",
            title: "Illustrated Upload",
            format: "tei",
            content: {
                ...doc.content,
                id: 99,
                title: "Illustrated Upload",
                has_skipped_images: true,
            },
        };
        useDocumentStore.setState({
            openDocuments: [teiWithSkippedImages],
            openManuscripts: [],
            visibleDocumentIds: ["doc-tei-99"],
            activeDocumentId: "doc-tei-99",
        });

        render(<DocumentArea />);

        expect(
            screen.getByText("Text loaded. Images in this file are hidden."),
        ).toBeInTheDocument();

        fireEvent.click(screen.getByRole("button", { name: "Dismiss image notice" }));

        expect(
            screen.queryByText("Text loaded. Images in this file are hidden."),
        ).not.toBeInTheDocument();
    });

    it("shows the dismissible banner for a local Reading only document with skipped images", () => {
        const localWithImages: Document = {
            id: "doc-local-img",
            title: "Local Illustrated",
            format: "txt",
            content: "Some extracted text",
            hasSkippedImages: true,
        };
        useDocumentStore.setState({
            openDocuments: [localWithImages],
            openManuscripts: [],
            visibleDocumentIds: ["doc-local-img"],
            activeDocumentId: "doc-local-img",
        });

        render(<DocumentArea />);

        expect(
            screen.getByText("Text loaded. Images in this file are hidden."),
        ).toBeInTheDocument();
    });
});
