import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import SearchHistoryPage from "./SearchHistoryPage";
import { useRuntimeStore } from "../store/runtimeStore";
import * as searchHistoryApi from "../api/searchHistory";

beforeEach(() => {
  useRuntimeStore.setState({ desktopMode: true, resolved: true });
});

afterEach(() => {
  useRuntimeStore.setState({ desktopMode: false, resolved: false });
  vi.restoreAllMocks();
});

function renderHistoryPage() {
  return render(
    <MemoryRouter initialEntries={["/history"]}>
      <Routes>
        <Route path="/history" element={<SearchHistoryPage />} />
        <Route path="/workspace" element={<h1>Workspace</h1>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("SearchHistoryPage (desktop mode, #230)", () => {
  it("shows Search History and .docx export without any email, password, or logout UI", async () => {
    vi.spyOn(searchHistoryApi, "fetchSearchHistory").mockResolvedValue([
      {
        id: 42,
        query: "ro gab in ri",
        query_origin: "typed",
        window_size_ratio: 1.3,
        step_size: 1,
        dissimilarity_threshold: 0.5,
        top_k: 10,
        created_at: "2026-09-01T10:00:00Z",
        versions: [
          {
            title: "Lebor na hUidre",
            hits: [{ snippet: "ro gab in ri cetus", score: 0.12 }],
          },
        ],
      },
    ]);
    const exportSpy = vi
      .spyOn(searchHistoryApi, "exportSearchHistoryEntry")
      .mockResolvedValue();

    renderHistoryPage();

    expect(
      screen.getByRole("link", { name: /back to workspace/i }),
    ).toHaveAttribute("href", "/workspace");

    const exportBtn = await screen.findByRole("button", {
      name: /export .*ro gab in ri/i,
    });
    fireEvent.click(exportBtn);

    await waitFor(() => expect(exportSpy).toHaveBeenCalledWith(42));

    // Must not contain any account/password/sign-out controls.
    expect(screen.queryByLabelText(/display name/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/current password/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/new password/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /sign out/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /sign in/i })).not.toBeInTheDocument();
  });

  it("uses local-only empty-state wording without mentioning sign-in", async () => {
    vi.spyOn(searchHistoryApi, "fetchSearchHistory").mockResolvedValue([]);

    renderHistoryPage();

    expect(
      await screen.findByText(/searches you run will appear here/i),
    ).toBeInTheDocument();
    expect(screen.queryByText(/while signed in/i)).not.toBeInTheDocument();
  });
});
