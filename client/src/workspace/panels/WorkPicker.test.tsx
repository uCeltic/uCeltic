/**
 * #152 — one control replaces "All Works" (a hard-coded, fictional list) and
 * "Open TEI" (a flat list of every document): works, then their manuscripts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import WorkPicker from "./WorkPicker";
import { toolbarLabelLastToGo } from "./buttonStyles";
import { useDocumentStore, MAX_OPEN_COLUMNS } from "../../store/documentStore";
import { useRuntimeStore } from "../../store/runtimeStore";
import { useSearchStore } from "../../store/searchStore";
import { useWorkspaceStore } from "../../store/workspaceStore";
import { useAuthStore } from "../../store/authStore";
import type { TEICatalogEntry, TEIDoc, TEIWork } from "../../types/tei";

vi.mock("../../api/tei", () => ({
    listTEIDocs: vi.fn(),
    fetchTEIDoc: vi.fn(),
    uploadTEIDoc: vi.fn(),
    deleteTEIDoc: vi.fn(),
}));
import { listTEIDocs, fetchTEIDoc, uploadTEIDoc, deleteTEIDoc } from "../../api/tei";
const mockedList = vi.mocked(listTEIDocs);
const mockedFetch = vi.mocked(fetchTEIDoc);
const mockedUpload = vi.mocked(uploadTEIDoc);
const mockedDelete = vi.mocked(deleteTEIDoc);

const acallam: TEIWork = { id: 1, name: "Acallam na Senórach", slug: "acallam" };
const tain: TEIWork = { id: 2, name: "Táin Bó Cúailnge", slug: "tain" };

function entry(id: number, title: string, work: TEIWork | null): TEICatalogEntry {
    return { id, title, language: "ga", work, created_at: "" };
}

const catalogue = [
    entry(1, "Laud Misc. 610", acallam),
    entry(2, "Franciscan A 4", acallam),
    entry(3, "G 126", acallam),
    entry(4, "Book of Leinster", tain),
    entry(5, "Shakespeare", null),
];

function doc(id: number, title: string): TEIDoc {
    return {
        id,
        title,
        language: "ga",
        work: null,
        parsed_json: { tag: "TEI", children: [] },
        created_at: "",
        meta: { title, author: "", language: "ga", pbCount: 0 },
        anchors: [],
        word_array: [],
        name_index: null,
    };
}

// Occupy n columns, so the cap can be reached without opening real documents.
function fillWith(n: number) {
    useDocumentStore.setState({
        openDocuments: Array.from({ length: n }, (_, i) => ({
            id: `doc-filler-${i}`,
            title: `doc ${i}`,
            format: "txt" as const,
            content: "x",
        })),
    });
}

beforeEach(() => {
    mockedList.mockReset().mockResolvedValue(catalogue);
    mockedFetch.mockReset().mockImplementation(async (id: number) => doc(id, `Doc ${id}`));
    mockedUpload.mockReset();
    mockedDelete.mockReset().mockResolvedValue(undefined);
    useRuntimeStore.setState({ desktopMode: false, resolved: false });
    useAuthStore.setState({ status: "anonymous", user: null });
    useDocumentStore.setState({
        openDocuments: [],
        openManuscripts: [],
        visibleDocumentIds: [],
        activeDocumentId: null,
    });
    useWorkspaceStore.setState({ selectedWorkId: null, statusText: "Ready" });
});

afterEach(() => {
    useRuntimeStore.setState({ desktopMode: false, resolved: false });
});

// The catalogue is fetched on first open, so every test starts by opening.
async function openMenu() {
    render(<WorkPicker />);
    fireEvent.click(screen.getByRole("button", { name: /works/i }));
    await screen.findByRole("button", { name: /Acallam na Senórach/ });
}

async function expandWork(name: RegExp) {
    fireEvent.click(screen.getByRole("button", { name }));
    await screen.findByRole("button", { name: /open all/i });
}

describe("WorkPicker", () => {
    //Test: the branches are the corpus's own works — the fictional hard-coded
    //list ("The Finn Cycle", "Saltair na Rann") is gone
    it("lists the works the catalogue declares", async () => {
        await openMenu();

        expect(screen.getByRole("button", { name: /Acallam na Senórach/ })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: /Táin Bó Cúailnge/ })).toBeInTheDocument();
        expect(screen.queryByText("The Finn Cycle")).not.toBeInTheDocument();
    });

    //Test: the manuscripts are the second level, revealed by expanding a work
    it("shows a work's manuscripts when it is expanded", async () => {
        await openMenu();
        expect(screen.queryByLabelText("Laud Misc. 610")).not.toBeInTheDocument();

        await expandWork(/Acallam na Senórach/);

        for (const title of ["Laud Misc. 610", "Franciscan A 4", "G 126"]) {
            expect(screen.getByLabelText(title)).toBeInTheDocument();
        }
        // the other work's manuscript stays behind its own branch
        expect(screen.queryByLabelText("Book of Leinster")).not.toBeInTheDocument();
    });

    //Test: choosing a work is what narrows the Tag Filter (one-way link)
    it("records the chosen work", async () => {
        await openMenu();
        await expandWork(/Acallam na Senórach/);

        expect(useWorkspaceStore.getState().selectedWorkId).toBe(acallam.id);
    });

    //Test: several manuscripts open in one action
    it("opens every ticked manuscript at once", async () => {
        await openMenu();
        await expandWork(/Acallam na Senórach/);

        fireEvent.click(screen.getByLabelText("Laud Misc. 610"));
        fireEvent.click(screen.getByLabelText("G 126"));
        fireEvent.click(screen.getByRole("button", { name: /open selected/i }));

        await waitFor(() =>
            expect(useDocumentStore.getState().openDocuments).toHaveLength(2),
        );
        expect(mockedFetch.mock.calls.map(([id]) => id)).toEqual([1, 3]);
    });

    //Test: "Open all" takes the whole work without ticking anything
    it("opens the whole work at once", async () => {
        await openMenu();
        await expandWork(/Acallam na Senórach/);

        fireEvent.click(screen.getByRole("button", { name: /open all/i }));

        await waitFor(() =>
            expect(useDocumentStore.getState().openDocuments).toHaveLength(3),
        );
    });

    //Test: the cap is answered deliberately — as many as fit, and a status line
    //saying so, never the alert() this control replaces
    it("opens what fits and says what it left out", async () => {
        const alert = vi.spyOn(window, "alert").mockImplementation(() => {});
        fillWith(MAX_OPEN_COLUMNS - 1);

        await openMenu();
        await expandWork(/Acallam na Senórach/);
        fireEvent.click(screen.getByRole("button", { name: /open all/i }));

        await waitFor(() =>
            expect(useWorkspaceStore.getState().statusText).toMatch(/1 of 3/),
        );
        expect(useDocumentStore.getState().openDocuments).toHaveLength(
            MAX_OPEN_COLUMNS,
        );
        expect(alert).not.toHaveBeenCalled();
    });

    //Test: a full workspace opens nothing and says why
    it("opens nothing when every column is taken", async () => {
        fillWith(MAX_OPEN_COLUMNS);

        await openMenu();
        await expandWork(/Acallam na Senórach/);
        fireEvent.click(screen.getByRole("button", { name: /open all/i }));

        await waitFor(() =>
            expect(useWorkspaceStore.getState().statusText).toMatch(/close a column/i),
        );
        expect(mockedFetch).not.toHaveBeenCalled();
    });

    //Test: a manuscript that cannot fit cannot be ticked either
    it("refuses a tick there is no room for", async () => {
        fillWith(MAX_OPEN_COLUMNS - 1);

        await openMenu();
        await expandWork(/Acallam na Senórach/);
        fireEvent.click(screen.getByLabelText("Laud Misc. 610"));

        expect(screen.getByLabelText("G 126")).toBeDisabled();
        expect(screen.getByLabelText("Laud Misc. 610")).toBeEnabled();
    });

    //Test: an open Manuscript is a Column too — it takes a slot from the same
    //cap of eight, so the Works menu must see it (ADR-0025)
    it("counts open manuscripts against the free slots", async () => {
        fillWith(MAX_OPEN_COLUMNS - 2);
        useDocumentStore.getState().openManuscript("book-of-lismore");

        await openMenu();
        await expandWork(/Acallam na Senórach/);
        fireEvent.click(screen.getByLabelText("Laud Misc. 610"));

        expect(screen.getByLabelText("G 126")).toBeDisabled();
    });

    //Test: shakespear.xml and the serafin samples belong to no work and would
    //otherwise be unreachable — the opener is the only way into them
    it("keeps documents with no work openable", async () => {
        await openMenu();
        await expandWork(/Unassigned/);

        fireEvent.click(screen.getByLabelText("Shakespeare"));
        fireEvent.click(screen.getByRole("button", { name: /open selected/i }));

        await waitFor(() =>
            expect(useDocumentStore.getState().openDocuments).toHaveLength(1),
        );
        // "no work" is not a work: nothing for the Tag Filter to narrow to
        expect(useWorkspaceStore.getState().selectedWorkId).toBeNull();
    });

    //Test: a document already on screen is re-focused, not fetched again — and
    //never counted as one this action opened
    it("does not claim to have opened a document that was already open", async () => {
        useDocumentStore.getState().addTEIDocument(doc(1, "Laud Misc. 610"));

        await openMenu();
        await expandWork(/Acallam na Senórach/);
        fireEvent.click(screen.getByLabelText("Laud Misc. 610"));
        fireEvent.click(screen.getByRole("button", { name: /open selected/i }));

        await waitFor(() =>
            expect(useWorkspaceStore.getState().statusText).toBe("Already open."),
        );
        expect(mockedFetch).not.toHaveBeenCalled();
        expect(useDocumentStore.getState().openDocuments).toHaveLength(1);
    });

    //Test: the trigger reports which work is being worked on
    it("labels the trigger with the chosen work", async () => {
        await openMenu();
        expect(screen.getAllByRole("button")[0]).toHaveTextContent("Works");

        await expandWork(/Acallam na Senórach/);
        expect(screen.getAllByRole("button")[0]).toHaveTextContent("Acallam na Senórach");
    });

    //Test: an empty catalogue says so rather than showing an empty panel
    it("says when the catalogue is empty", async () => {
        mockedList.mockResolvedValue([]);
        render(<WorkPicker />);
        fireEvent.click(screen.getByRole("button", { name: /works/i }));

        expect(await screen.findByText(/no documents/i)).toBeInTheDocument();
    });
});

// The trigger names the work being read — the layers icon cannot. So its label is one
// of the two that survive the first collapse, alongside the Tag Filter's (#174).
describe("Works label survives the first collapse (#174)", () => {
    it("keeps its label down to `lg`, not just `xl`", () => {
        render(<WorkPicker />);

        expect(screen.getByText(/Works/, { selector: "span" })).toHaveClass(
            toolbarLabelLastToGo,
        );
    });
});

describe("WorkPicker My Uploads (#227)", () => {
    const savedUpload: TEICatalogEntry = {
        id: 101,
        title: "My Field Notes",
        language: "",
        work: null,
        is_user_upload: true,
        created_at: "",
    };

    function pickFile(file: File) {
        const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
        fireEvent.change(input, { target: { files: [file] } });
    }

    it("renders My Uploads with + Upload File and anonymous hint when signed out", async () => {
        await openMenu();

        expect(screen.getByText("My Uploads")).toBeInTheDocument();
        expect(
            screen.getByRole("button", { name: /\+ Upload File/i }),
        ).toBeInTheDocument();
        expect(screen.getByText(/locally to read/i)).toBeInTheDocument();
        const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
        expect(input).toHaveAttribute("accept", ".txt,.docx,.tei,.xml");
    });

    it("lists saved user uploads for logged-in users with open and delete actions", async () => {
        useAuthStore.setState({
            status: "authenticated",
            user: { id: 1, email: "alice@example.com" },
        });
        mockedList.mockResolvedValue([...catalogue, savedUpload]);

        await openMenu();

        // User uploads live under My Uploads, not inside Unassigned.
        expect(screen.getByRole("button", { name: "My Field Notes" })).toBeInTheDocument();

        // Clicking opens the upload in the workspace.
        fireEvent.click(screen.getByRole("button", { name: "My Field Notes" }));
        await waitFor(() =>
            expect(useDocumentStore.getState().openDocuments).toHaveLength(1),
        );
        expect(mockedFetch).toHaveBeenCalledWith(101);

        // Re-open menu and delete the saved upload.
        fireEvent.click(screen.getByRole("button", { name: /works/i }));
        fireEvent.click(screen.getByRole("button", { name: "Delete My Field Notes" }));

        await waitFor(() => expect(mockedDelete).toHaveBeenCalledWith(101));
        expect(screen.queryByRole("button", { name: "My Field Notes" })).not.toBeInTheDocument();
        // Deleting also closes its open column.
        expect(useDocumentStore.getState().openDocuments).toHaveLength(0);
    });

    it("opens consent modal and loads locally on 'No, read only' without hitting upload API", async () => {
        await openMenu();
        pickFile(new File(["Plain local notes"], "local.txt", { type: "text/plain" }));

        expect(await screen.findByText("Search inside this document?")).toBeInTheDocument();
        fireEvent.click(screen.getByRole("button", { name: /No, read only/i }));

        await waitFor(() =>
            expect(useDocumentStore.getState().openDocuments).toHaveLength(1),
        );
        expect(mockedUpload).not.toHaveBeenCalled();
        const opened = useDocumentStore.getState().openDocuments[0];
        expect(opened.format).toBe("txt");
        expect(opened.title).toBe("local");
    });

    it("prompts sign-in on 'Yes, enable search' while logged out", async () => {
        await openMenu();
        pickFile(new File(["Some text"], "notes.txt", { type: "text/plain" }));

        expect(await screen.findByText("Search inside this document?")).toBeInTheDocument();
        fireEvent.click(screen.getByRole("button", { name: /Yes, enable search/i }));

        expect(mockedUpload).not.toHaveBeenCalled();
        expect(screen.getByRole("link", { name: /Sign in/i })).toHaveAttribute(
            "href",
            "/account/login",
        );
    });

    it("uploads and opens searchable TEI column on 'Yes, enable search' when logged in", async () => {
        useAuthStore.setState({
            status: "authenticated",
            user: { id: 1, email: "alice@example.com" },
        });
        const uploadedDoc: TEIDoc = {
            ...doc(202, "illustrated"),
            is_user_upload: true,
            has_skipped_images: true,
        };
        mockedUpload.mockResolvedValue(uploadedDoc);

        await openMenu();
        pickFile(new File(["word bytes"], "illustrated.docx"));

        expect(await screen.findByText("Search inside this document?")).toBeInTheDocument();
        fireEvent.click(screen.getByRole("button", { name: /Yes, enable search/i }));

        await waitFor(() => expect(mockedUpload).toHaveBeenCalledOnce());
        await waitFor(() =>
            expect(useDocumentStore.getState().openDocuments).toHaveLength(1),
        );
        const opened = useDocumentStore.getState().openDocuments[0];
        expect(opened.format).toBe("tei");
        if (opened.format === "tei") {
            expect(opened.content.has_skipped_images).toBe(true);
        }
    });

    it("shows plain-English error modal for blocked .doc files without opening consent modal", async () => {
        await openMenu();
        pickFile(new File(["old word"], "legacy.doc"));

        expect(
            await screen.findByText(/Please save as \.docx first/i),
        ).toBeInTheDocument();
        expect(
            screen.queryByText("Search inside this document?"),
        ).not.toBeInTheDocument();
    });

    it("closes open user-uploaded columns and clears their search results on sign-out or account switch", async () => {
        useAuthStore.setState({
            status: "authenticated",
            user: { id: 1, email: "alice@example.com" },
        });
        const userDoc: TEIDoc = { ...doc(101, "My Field Notes"), is_user_upload: true };
        const builtinDoc: TEIDoc = { ...doc(1, "Laud Misc. 610"), is_user_upload: false };
        useDocumentStore.getState().addTEIDocument(builtinDoc);
        useDocumentStore.getState().addTEIDocument(userDoc);
        useSearchStore.setState({
            resultsByDocument: {
                "doc-tei-1": [{ score: 0.1, snippet: "corpus hit", word_start: 0, word_end: 1, anchor_id: 0, anchor_tag: "p", line_no: null }],
                "doc-tei-101": [{ score: 0.1, snippet: "private hit", word_start: 0, word_end: 1, anchor_id: 0, anchor_tag: "p", line_no: null }],
            },
        });

        render(<WorkPicker />);

        // Sign out -> private column and its search results disappear immediately; built-in stays.
        useAuthStore.setState({ status: "anonymous", user: null });

        await waitFor(() =>
            expect(useDocumentStore.getState().openDocuments.map((d) => d.id)).toEqual(["doc-tei-1"]),
        );
        expect(useSearchStore.getState().resultsByDocument["doc-tei-101"]).toBeUndefined();
        expect(useSearchStore.getState().resultsByDocument["doc-tei-1"]).toHaveLength(1);
    });

    it("handles transient catalogue fetch errors without throwing unhandled rejections", async () => {
        mockedList.mockRejectedValueOnce(new Error("Network down"));
        render(<WorkPicker />);
        fireEvent.click(screen.getByRole("button", { name: /works/i }));

        await waitFor(() =>
            expect(useWorkspaceStore.getState().statusText).toMatch(/could not load/i),
        );
    });

    it("never prompts to sign in and uses local-only consent copy in desktop mode (#230)", async () => {
        useRuntimeStore.setState({ desktopMode: true, resolved: true });
        useAuthStore.setState({ status: "anonymous", user: null });
        const uploadedDoc: TEIDoc = {
            ...doc(303, "local-notes"),
            is_user_upload: true,
        };
        mockedList.mockResolvedValue([...catalogue, savedUpload]);
        mockedUpload.mockResolvedValue(uploadedDoc);

        await openMenu();

        // Lists saved uploads directly with zero "sign in to save and search" prompt.
        expect(screen.getByRole("button", { name: "My Field Notes" })).toBeInTheDocument();
        expect(screen.queryByText(/sign in/i)).not.toBeInTheDocument();

        // Picking a file shows local-only copy and uploads directly with no sign-in gate.
        pickFile(new File(["Desktop notes"], "local-notes.txt", { type: "text/plain" }));
        expect(await screen.findByText("Search inside this document?")).toBeInTheDocument();
        expect(
            screen.getByText(/saves a searchable copy on this computer/i),
        ).toBeInTheDocument();
        expect(screen.queryByText(/uploads a copy to our server/i)).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole("button", { name: /Yes, enable search/i }));

        await waitFor(() => expect(mockedUpload).toHaveBeenCalledOnce());
        await waitFor(() =>
            expect(useDocumentStore.getState().openDocuments).toHaveLength(1),
        );
    });
});
