import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import AdvancedSearchPopover from "./AdvancedSearchPopover";
import { useRuntimeStore } from "../../store/runtimeStore";
import { useSearchStore } from "../../store/searchStore";
import { logEvent } from "../../api/log";

vi.mock("../../api/log", () => ({ logEvent: vi.fn() }));
const mockedLogEvent = vi.mocked(logEvent);

// The backend rejects a window_size_ratio outside 0.1–10.0
// (backend/apps/search/serializers.py), and the store sends
// `matchLength / 100` — so the slider is where that floor has to hold.
const MIN_WINDOW_SIZE_RATIO = 0.1;

beforeEach(() => {
  mockedLogEvent.mockReset();
  useRuntimeStore.setState({ desktopMode: false, resolved: false });
  useSearchStore.setState({
    matchLength: 130,
    precision: 1,
    dissimilarityScore: 0.5,
    topK: 10,
  });
});

afterEach(() => {
  useRuntimeStore.setState({ desktopMode: false, resolved: false });
});

// The popover only renders its presets and sliders once opened.
function openPopover() {
  render(<AdvancedSearchPopover />);
  fireEvent.click(screen.getByRole("button", { name: "Advanced" }));
}

describe("AdvancedSearchPopover — presets & renamed parameters", () => {
  it("renders the top question, three preset cards, and four renamed sliders with no Apply button", () => {
    openPopover();

    expect(
      screen.getByText("How closely should results match?"),
    ).toBeInTheDocument();

    expect(screen.getByRole("radio", { name: /Strict/i })).toHaveAttribute(
      "aria-checked",
      "false",
    );
    expect(screen.getByRole("radio", { name: /Balanced/i })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(screen.getByRole("radio", { name: /Flexible/i })).toHaveAttribute(
      "aria-checked",
      "false",
    );
    expect(screen.getByText("Default")).toBeInTheDocument();

    // All four sliders are directly visible without expanding a nested section.
    expect(
      screen.getByRole("slider", { name: "Minimum Similarity" }),
    ).toHaveValue("50");
    expect(screen.getByRole("slider", { name: "Window Length" })).toHaveValue(
      "130",
    );
    expect(screen.getByRole("slider", { name: "Scan Step" })).toHaveValue("1");
    expect(
      screen.getByRole("slider", { name: "Max Results per Text" }),
    ).toHaveValue("10");

    expect(screen.getByText("Every 1 word")).toBeInTheDocument();
    expect(screen.queryByText("Custom")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /apply/i }),
    ).not.toBeInTheDocument();
  });

  it("applies Strict, Balanced, and Flexible presets to both sliders and wire store values", () => {
    openPopover();

    fireEvent.click(screen.getByRole("radio", { name: /Strict/i }));
    expect(useSearchStore.getState()).toMatchObject({
      dissimilarityScore: 0.2,
      matchLength: 100,
      precision: 1,
      topK: 10,
    });
    expect(
      screen.getByRole("slider", { name: "Minimum Similarity" }),
    ).toHaveValue("80");
    expect(screen.getByRole("slider", { name: "Window Length" })).toHaveValue(
      "100",
    );
    expect(screen.getByRole("radio", { name: /Strict/i })).toHaveAttribute(
      "aria-checked",
      "true",
    );

    fireEvent.click(screen.getByRole("radio", { name: /Flexible/i }));
    expect(useSearchStore.getState()).toMatchObject({
      dissimilarityScore: 0.6,
      matchLength: 160,
      precision: 1,
      topK: 10,
    });
    expect(
      screen.getByRole("slider", { name: "Minimum Similarity" }),
    ).toHaveValue("40");
    expect(screen.getByRole("slider", { name: "Window Length" })).toHaveValue(
      "160",
    );
    expect(screen.getByRole("radio", { name: /Flexible/i })).toHaveAttribute(
      "aria-checked",
      "true",
    );

    fireEvent.click(screen.getByRole("radio", { name: /Balanced/i }));
    expect(useSearchStore.getState()).toMatchObject({
      dissimilarityScore: 0.5,
      matchLength: 130,
      precision: 1,
      topK: 10,
    });
    expect(screen.getByRole("radio", { name: /Balanced/i })).toHaveAttribute(
      "aria-checked",
      "true",
    );
  });

  it("shows Custom pill when a slider moves away from presets, and re-selects preset when moved back", () => {
    openPopover();

    fireEvent.change(
      screen.getByRole("slider", { name: "Minimum Similarity" }),
      { target: { value: "65" } },
    );

    expect(useSearchStore.getState().dissimilarityScore).toBe(0.35);
    expect(screen.getByText("Custom")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Balanced/i })).toHaveAttribute(
      "aria-checked",
      "false",
    );

    // Dragging Minimum Similarity back to 50% restores the Balanced preset automatically.
    fireEvent.change(
      screen.getByRole("slider", { name: "Minimum Similarity" }),
      { target: { value: "50" } },
    );

    expect(useSearchStore.getState().dissimilarityScore).toBe(0.5);
    expect(screen.queryByText("Custom")).not.toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Balanced/i })).toHaveAttribute(
      "aria-checked",
      "true",
    );
  });

  it("formats Scan Step as plural when greater than 1", () => {
    openPopover();

    fireEvent.change(screen.getByRole("slider", { name: "Scan Step" }), {
      target: { value: "3" },
    });

    expect(useSearchStore.getState().precision).toBe(3);
    expect(screen.getByText("Every 3 words")).toBeInTheDocument();
  });

  it("resets directly to Balanced including topK === 10 without calling window.confirm", () => {
    const confirmSpy = vi.spyOn(window, "confirm");
    useSearchStore.setState({
      dissimilarityScore: 0.25,
      matchLength: 200,
      precision: 4,
      topK: 3,
    });

    openPopover();
    expect(screen.getByText("Custom")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Reset to Default" }));

    expect(confirmSpy).not.toHaveBeenCalled();
    expect(useSearchStore.getState()).toMatchObject({
      dissimilarityScore: 0.5,
      matchLength: 130,
      precision: 1,
      topK: 10,
    });
    expect(screen.queryByText("Custom")).not.toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Balanced/i })).toHaveAttribute(
      "aria-checked",
      "true",
    );

    confirmSpy.mockRestore();
  });

  it("preserves the search_param_changed telemetry contract when switching presets", () => {
    openPopover();

    fireEvent.click(screen.getByRole("radio", { name: /Strict/i }));

    // Only changed params emit search_param_changed; no undocumented event names.
    expect(mockedLogEvent).toHaveBeenCalledWith("search_param_changed", {
      param: "dissimilarity_score",
      from: 0.5,
      to: 0.2,
    });
    expect(mockedLogEvent).toHaveBeenCalledWith("search_param_changed", {
      param: "match_length",
      from: 130,
      to: 100,
    });
    expect(mockedLogEvent).toHaveBeenCalledTimes(2);
  });

  it("links How does search work? to /guide in a new tab safely", () => {
    openPopover();

    const guideLink = screen.getByRole("link", {
      name: /How does search work\?/i,
    });
    expect(guideLink).toHaveAttribute("href", "/guide");
    expect(guideLink).toHaveAttribute("target", "_blank");
    expect(guideLink).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("cannot drag Window Length to a ratio the search API would reject (#120)", () => {
    openPopover();

    fireEvent.change(screen.getByRole("slider", { name: "Window Length" }), {
      target: { value: "0" },
    });

    expect(useSearchStore.getState().matchLength / 100).toBeGreaterThanOrEqual(
      MIN_WINDOW_SIZE_RATIO,
    );
  });

  it("navigates to /guide in the same window in desktop mode without target=_blank (#230)", () => {
    useRuntimeStore.setState({ desktopMode: true, resolved: true });
    render(
      <MemoryRouter>
        <AdvancedSearchPopover />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Advanced" }));

    const guideLink = screen.getByRole("link", {
      name: /How does search work\?/i,
    });
    expect(guideLink).toHaveAttribute("href", "/guide");
    expect(guideLink).not.toHaveAttribute("target", "_blank");
  });
});
