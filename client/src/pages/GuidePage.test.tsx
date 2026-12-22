import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import GuidePage from "./GuidePage";

function renderGuide() {
  return render(
    <MemoryRouter initialEntries={["/guide"]}>
      <Routes>
        <Route path="/guide" element={<GuidePage />} />
        <Route path="/workspace" element={<h1>Workspace</h1>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("GuidePage (/guide)", () => {
  it("provides a top navigation link back to /workspace", () => {
    renderGuide();

    const workspaceLinks = screen.getAllByRole("link", {
      name: /workspace|uCeltic/i,
    });
    expect(
      workspaceLinks.some((el) => el.getAttribute("href") === "/workspace"),
    ).toBe(true);
  });

  it("explains Window Length with the query vs inserted-word manuscript visual example", () => {
    renderGuide();

    expect(
      screen.getByRole("heading", { name: /Window Length/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/At 100%, uCeltic compares chunks/i),
    ).toBeInTheDocument();
    expect(screen.getByText("[trá]")).toBeInTheDocument();
    expect(screen.getByText("trá")).toBeInTheDocument();
    expect(screen.getAllByText("ráidh").length).toBeGreaterThanOrEqual(1);
  });

  it("explains Scan Step with an interactive Step 1 / Step 3 toggle showing Step 3 stepping past a match", () => {
    renderGuide();

    expect(
      screen.getByRole("heading", { name: /Scan Step/i }),
    ).toBeInTheDocument();

    const step1Btn = screen.getByRole("button", {
      name: /Step 1: every word/i,
    });
    const step3Btn = screen.getByRole("button", {
      name: /Step 3: faster, jumps 3/i,
    });

    expect(step1Btn).toHaveAttribute("aria-pressed", "true");
    expect(step3Btn).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText(/lands directly on the match/i)).toBeInTheDocument();

    fireEvent.click(step3Btn);

    expect(step1Btn).toHaveAttribute("aria-pressed", "false");
    expect(step3Btn).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(/steps right past the match/i)).toBeInTheDocument();
  });

  it("includes concise summaries for Minimum Similarity and Max Results per Text without a preset table", () => {
    const { container } = renderGuide();

    expect(screen.getByText("Minimum Similarity")).toBeInTheDocument();
    expect(screen.getByText("Max Results per Text")).toBeInTheDocument();
    expect(container.querySelector("table")).toBeNull();
  });
});
