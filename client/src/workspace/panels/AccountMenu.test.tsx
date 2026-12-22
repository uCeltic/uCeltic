import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import AccountMenu from "./AccountMenu";
import { useAuthStore } from "../../store/authStore";
import { useRuntimeStore } from "../../store/runtimeStore";
import { useDocumentStore } from "../../store/documentStore";
import { useSearchStore } from "../../store/searchStore";
import * as auth from "../../api/auth";
import type { TEIDoc } from "../../types/tei";

const USER = { id: 1, email: "visitor@example.com" };

// AccountMenu now renders as flat menu items inside the hamburger menu — it no
// longer owns a trigger or a dropdown of its own (#123).
function renderMenu() {
  return render(
    <MemoryRouter>
      <AccountMenu />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  useRuntimeStore.setState({ desktopMode: false, resolved: false });
  useAuthStore.setState({ status: "anonymous", user: null });
});

afterEach(() => {
  useRuntimeStore.setState({ desktopMode: false, resolved: false });
  vi.restoreAllMocks();
});

describe("AccountMenu", () => {
  it("offers a signed-out visitor a way in", () => {
    renderMenu();

    expect(screen.getByRole("menuitem", { name: /sign in/i })).toHaveAttribute(
      "href",
      "/account/login",
    );
  });

  it("shows nothing until the session probe answers", () => {
    useAuthStore.setState({ status: "unknown", user: null });

    const { container } = renderMenu();

    expect(container).toBeEmptyDOMElement();
  });

  it("shows the signed-in user's email", () => {
    useAuthStore.setState({ status: "authenticated", user: USER });

    renderMenu();

    expect(screen.getByText(/visitor@example\.com/)).toBeInTheDocument();
  });

  it("reaches the profile from the menu", () => {
    useAuthStore.setState({ status: "authenticated", user: USER });

    renderMenu();

    expect(screen.getByRole("menuitem", { name: /profile/i })).toHaveAttribute(
      "href",
      "/account/profile",
    );
  });

  it("signs out from the menu and drops back to anonymous", async () => {
    useAuthStore.setState({ status: "authenticated", user: USER });
    vi.spyOn(auth, "logOut").mockResolvedValue(undefined);

    renderMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: /sign out/i }));

    await waitFor(() => expect(useAuthStore.getState().status).toBe("anonymous"));
    expect(auth.logOut).toHaveBeenCalled();
    expect(
      await screen.findByRole("menuitem", { name: /sign in/i }),
    ).toBeInTheDocument();
  });

  it("closes open user-uploaded columns and clears their search results on sign-out (#227)", async () => {
    const makeTei = (id: number, title: string, isUpload: boolean): TEIDoc => ({
      id,
      title,
      language: "ga",
      work: null,
      is_user_upload: isUpload,
      parsed_json: { tag: "TEI", children: [] },
      created_at: "",
      meta: { title, author: "", language: "ga", pbCount: 0 },
      anchors: [],
      word_array: [],
      name_index: null,
    });
    useAuthStore.setState({ status: "authenticated", user: USER });
    useDocumentStore.setState({
      openDocuments: [],
      openManuscripts: [],
      visibleDocumentIds: [],
      activeDocumentId: null,
    });
    useDocumentStore.getState().addTEIDocument(makeTei(1, "Built-in", false));
    useDocumentStore.getState().addTEIDocument(makeTei(99, "Private Upload", true));
    useSearchStore.setState({
      resultsByDocument: {
        "doc-tei-99": [
          {
            score: 0.1,
            snippet: "secret",
            word_start: 0,
            word_end: 1,
            anchor_id: 0,
            anchor_tag: "p",
            line_no: null,
          },
        ],
      },
    });
    vi.spyOn(auth, "logOut").mockResolvedValue(undefined);

    renderMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: /sign out/i }));

    await waitFor(() =>
      expect(useDocumentStore.getState().openDocuments.map((d) => d.id)).toEqual([
        "doc-tei-1",
      ]),
    );
    expect(useSearchStore.getState().resultsByDocument["doc-tei-99"]).toBeUndefined();
  });

  it("hides sign-in, email, profile, and sign-out and links directly to Search History in desktop mode (#230)", () => {
    useRuntimeStore.setState({ desktopMode: true, resolved: true });
    useAuthStore.setState({
      status: "authenticated",
      user: { id: 1, email: "local_researcher@uceltic.local" },
    });

    renderMenu();

    expect(
      screen.getByRole("menuitem", { name: /search history/i }),
    ).toHaveAttribute("href", "/history");
    expect(screen.queryByText(/local_researcher/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: /profile/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: /sign out/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: /sign in/i })).not.toBeInTheDocument();
  });
});
