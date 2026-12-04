import { describe, expect, it } from "vitest";
import {
  ARROW_INSET_PX,
  GAP_PX,
  MARGIN_PX,
  POINTER_GAP_PX,
  placeHoverTip,
  type Box,
} from "./hoverTipPosition";

const VIEWPORT = { width: 1200, height: 800 };
const TIP = { width: 200, height: 40 };

/** A 60×20 target whose top-left corner is at (x, y). */
function target(x: number, y: number): Box {
  return { left: x, top: y, right: x + 60, bottom: y + 20 };
}

describe("placeHoverTip — above (#218)", () => {
  it("sits above the target, centred on it, with the arrow at the target's centre", () => {
    const at = placeHoverTip("above", target(500, 400), TIP, VIEWPORT);

    expect(at.side).toBe("above");
    expect(at.top).toBe(400 - GAP_PX - TIP.height);
    expect(at.left).toBe(530 - TIP.width / 2);
    expect(at.arrow).toBe(TIP.width / 2);
  });

  it("goes below a target at the top of the window", () => {
    const at = placeHoverTip("above", target(500, 20), TIP, VIEWPORT);

    expect(at.side).toBe("below");
    expect(at.top).toBe(20 + 20 + GAP_PX);
  });

  it("stays above, inside the window, when neither side has room", () => {
    const at = placeHoverTip("above", target(500, 30), TIP, { width: 1200, height: 80 });

    expect(at.side).toBe("above");
    expect(at.top).toBe(MARGIN_PX);
  });

  it("slides in from the right edge, and the arrow still points at the target", () => {
    const at = placeHoverTip("above", target(1130, 400), TIP, VIEWPORT);

    expect(at.left).toBe(VIEWPORT.width - TIP.width - MARGIN_PX);
    // The target's centre is x=1160; the tip starts at 992.
    expect(at.arrow).toBe(1160 - at.left);
  });

  it("slides in from the left edge", () => {
    const at = placeHoverTip("above", target(0, 400), TIP, VIEWPORT);

    expect(at.left).toBe(MARGIN_PX);
    expect(at.arrow).toBe(30 - MARGIN_PX);
  });

  it("keeps the arrow on the edge when the target is off the tip's end", () => {
    const at = placeHoverTip("above", { left: -100, top: 400, right: -90, bottom: 420 }, TIP, VIEWPORT);

    expect(at.arrow).toBe(ARROW_INSET_PX);
  });

  it("pins to the left margin in a window narrower than the tip", () => {
    const at = placeHoverTip("above", target(50, 400), TIP, { width: 150, height: 800 });

    expect(at.left).toBe(MARGIN_PX);
  });
});

describe("placeHoverTip — left (#218)", () => {
  it("sits left of the target, centred on it", () => {
    const at = placeHoverTip("left", target(1100, 400), TIP, VIEWPORT);

    expect(at.side).toBe("left");
    expect(at.left).toBe(1100 - GAP_PX - TIP.width);
    expect(at.top).toBe(410 - TIP.height / 2);
    expect(at.arrow).toBe(TIP.height / 2);
  });

  it("goes right of a target at the window's left edge", () => {
    const at = placeHoverTip("left", target(10, 400), TIP, VIEWPORT);

    expect(at.side).toBe("right");
    expect(at.left).toBe(70 + GAP_PX);
  });

  it("stays inside the window at its top and bottom", () => {
    expect(placeHoverTip("left", target(1100, 0), TIP, VIEWPORT).top).toBe(MARGIN_PX);
    expect(placeHoverTip("left", target(1100, 790), TIP, VIEWPORT).top).toBe(
      VIEWPORT.height - TIP.height - MARGIN_PX,
    );
  });
});

describe("placeHoverTip — pointer (#218)", () => {
  it("sits above the pointer rather than the target", () => {
    const passage = { left: 100, top: 100, right: 600, bottom: 700 };
    const at = placeHoverTip("pointer", passage, TIP, VIEWPORT, { x: 300, y: 450 });

    expect(at.side).toBe("above");
    expect(at.top).toBe(450 - POINTER_GAP_PX - TIP.height);
    expect(at.left).toBe(300 - TIP.width / 2);
  });

  it("goes below the pointer at the top of the window", () => {
    const at = placeHoverTip("pointer", target(0, 0), TIP, VIEWPORT, { x: 300, y: 20 });

    expect(at.side).toBe("below");
    expect(at.top).toBe(20 + POINTER_GAP_PX);
  });

  it("falls back to above the target when there is no pointer yet (keyboard focus)", () => {
    const at = placeHoverTip("pointer", target(500, 400), TIP, VIEWPORT);

    expect(at.top).toBe(400 - GAP_PX - TIP.height);
  });
});
