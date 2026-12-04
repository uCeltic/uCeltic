import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { HOVER_TIP_DELAY_MS, useHoverTip, type HoverTipOptions } from "./useHoverTip";

function Target(options: HoverTipOptions) {
  const { targetProps, tip } = useHoverTip(options);
  return (
    <div data-testid="pane" style={{ overflow: "auto" }}>
      <span tabIndex={0} data-testid="target" {...targetProps}>
        target
        {tip}
      </span>
    </div>
  );
}

function tipEl(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-hover-tip]");
}

function hoverAndWait(delay = HOVER_TIP_DELAY_MS) {
  fireEvent.pointerEnter(screen.getByTestId("target"));
  act(() => vi.advanceTimersByTime(delay));
}

describe("useHoverTip (#218)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("shows after the pointer rests for the delay, not before", () => {
    render(<Target title="Stokes_p.70" />);

    fireEvent.pointerEnter(screen.getByTestId("target"));
    act(() => vi.advanceTimersByTime(HOVER_TIP_DELAY_MS - 1));
    expect(tipEl()).toBeNull();

    act(() => vi.advanceTimersByTime(1));
    expect(tipEl()).toHaveTextContent("Stokes_p.70");
  });

  it("waits about a tenth of a second by default", () => {
    expect(HOVER_TIP_DELAY_MS).toBe(100);
  });

  it("takes a per-target delay", () => {
    render(<Target title="Only in FranA4" delayMs={450} />);

    hoverAndWait(HOVER_TIP_DELAY_MS);
    expect(tipEl()).toBeNull();

    act(() => vi.advanceTimersByTime(350));
    expect(tipEl()).not.toBeNull();
  });

  it("says what this is in bold, and what a click does on a lighter second line", () => {
    render(<Target title="Stokes_p.70" action="Click to line up the other columns" />);
    hoverAndWait();

    const lines = tipEl()!.querySelectorAll("div");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toHaveTextContent("Stokes_p.70");
    expect(lines[0].className).toContain("font-semibold");
    expect(lines[1]).toHaveTextContent("Click to line up the other columns");
  });

  it("is one line when there is no action", () => {
    render(<Target title="Stokes_p.71" />);
    hoverAndWait();

    expect(tipEl()!.querySelectorAll("div")).toHaveLength(1);
  });

  it("is a tooltip the target is described by while it shows", () => {
    render(<Target title="Stokes_p.70" />);
    const target = screen.getByTestId("target");
    expect(target).not.toHaveAttribute("aria-describedby");

    hoverAndWait();
    expect(screen.getByRole("tooltip")).toBe(tipEl());
    expect(target.getAttribute("aria-describedby")).toBe(tipEl()!.id);
  });

  it("lives outside the target and its pane, and never takes the pointer", () => {
    render(<Target title="Stokes_p.70" />);
    hoverAndWait();

    expect(screen.getByTestId("pane")).not.toContainElement(tipEl());
    expect(screen.getByTestId("target")).toHaveTextContent(/^target$/);
    expect(tipEl()!.parentElement).toBe(document.body);
    expect(tipEl()!.className).toContain("pointer-events-none");
    expect(tipEl()!.className).toContain("fixed");
  });

  it("shows on keyboard focus too", () => {
    render(<Target title="Stokes_p.70" />);

    fireEvent.focus(screen.getByTestId("target"));
    act(() => vi.advanceTimersByTime(HOVER_TIP_DELAY_MS));
    expect(tipEl()).not.toBeNull();
  });

  it.each([
    ["pointer leave", (t: HTMLElement) => fireEvent.pointerLeave(t)],
    ["blur", (t: HTMLElement) => fireEvent.blur(t)],
    ["mouse down", (t: HTMLElement) => fireEvent.pointerDown(t)],
    ["Escape", (t: HTMLElement) => fireEvent.keyDown(t, { key: "Escape" })],
    ["a column scrolling", () => fireEvent.scroll(screen.getByTestId("pane"))],
    ["the window scrolling", () => fireEvent.scroll(window)],
    ["the window resizing", () => fireEvent(window, new Event("resize"))],
  ])("goes on %s", (_, dismiss) => {
    render(<Target title="Stokes_p.70" />);
    hoverAndWait();
    expect(tipEl()).not.toBeNull();

    act(() => dismiss(screen.getByTestId("target")));
    expect(tipEl()).toBeNull();
  });

  it("never shows if the pointer leaves before the delay", () => {
    render(<Target title="Stokes_p.70" />);
    const target = screen.getByTestId("target");

    fireEvent.pointerEnter(target);
    fireEvent.pointerLeave(target);
    act(() => vi.advanceTimersByTime(HOVER_TIP_DELAY_MS * 5));
    expect(tipEl()).toBeNull();
  });

  it("stays away after a click, even though the click focuses the target, until the pointer leaves", () => {
    render(<Target title="Stokes_p.70" />);
    const target = screen.getByTestId("target");
    hoverAndWait();

    fireEvent.pointerDown(target);
    fireEvent.focus(target);
    act(() => vi.advanceTimersByTime(HOVER_TIP_DELAY_MS * 5));
    expect(tipEl()).toBeNull();

    fireEvent.pointerLeave(target);
    hoverAndWait();
    expect(tipEl()).not.toBeNull();
  });

  it("stays away after a tap, though the finger leaves before the tap focuses the target", () => {
    render(<Target title="Stokes_p.70" />);
    const target = screen.getByTestId("target");
    const touch = { pointerType: "touch" };

    // The order a browser sends for a tap: the finger arrives, presses, lifts
    // and leaves, and only then does the compatibility mouse down focus it.
    fireEvent.pointerEnter(target, touch);
    fireEvent.pointerDown(target, touch);
    fireEvent.pointerLeave(target, touch);
    fireEvent.focus(target);
    act(() => vi.advanceTimersByTime(HOVER_TIP_DELAY_MS * 5));
    expect(tipEl()).toBeNull();

    // Once focus has gone, the press is forgotten: Tab back and it shows.
    fireEvent.blur(target);
    fireEvent.focus(target);
    act(() => vi.advanceTimersByTime(HOVER_TIP_DELAY_MS));
    expect(tipEl()).not.toBeNull();
  });

  it("never shows if a column scrolls while the pointer is still waiting on it", () => {
    render(<Target title="Stokes_p.70" />);

    fireEvent.pointerEnter(screen.getByTestId("target"));
    fireEvent.scroll(screen.getByTestId("pane"));
    act(() => vi.advanceTimersByTime(HOVER_TIP_DELAY_MS * 5));
    expect(tipEl()).toBeNull();
  });

  it("still shows when focus scrolls its target into view while it waits", () => {
    render(<Target title="Stokes_p.70" />);

    fireEvent.focus(screen.getByTestId("target"));
    fireEvent.scroll(screen.getByTestId("pane"));
    act(() => vi.advanceTimersByTime(HOVER_TIP_DELAY_MS));
    expect(tipEl()).not.toBeNull();

    // Once it shows, a scroll takes it down like any other.
    fireEvent.scroll(screen.getByTestId("pane"));
    expect(tipEl()).toBeNull();
  });

  it("renders nothing and adds no handlers when not enabled", () => {
    render(<Target title="Stokes_p.70" enabled={false} />);
    hoverAndWait();
    fireEvent.focus(screen.getByTestId("target"));
    act(() => vi.advanceTimersByTime(HOVER_TIP_DELAY_MS));

    expect(tipEl()).toBeNull();
  });

  it("puts the arrow on the side facing the target", () => {
    render(<Target title="Stokes_p.70" />);
    hoverAndWait();

    // jsdom lays nothing out, so the target sits at the window's top and the
    // tip goes below it, its arrow on its top edge pointing up at the target.
    const arrow = tipEl()!.querySelector<HTMLElement>("[aria-hidden]")!;
    expect(arrow.style.top).toBe("-4px");
  });
});
