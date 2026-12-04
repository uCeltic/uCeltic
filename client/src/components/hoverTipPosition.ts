/**
 * Where a hover tip goes on the screen (#218).
 *
 * The tip is portalled to `document.body` and positioned `fixed`, like an open
 * note panel (notePanelPosition.ts), so the viewport is the only box that can
 * clip it — not the column it describes, and not the strip that scrolls the
 * columns sideways. This is the arithmetic that keeps it inside that box, and
 * the part with the edge cases, so it is kept apart from the component.
 */
import { clamp, GAP_PX, MARGIN_PX, type Size } from "./viewportFit";

export { GAP_PX, MARGIN_PX, type Size };

/**
 * Where the tip sits relative to what it describes.
 *
 * - `above`: above the target, centred on it; below it when there is no room.
 * - `left`: left of the target, centred on it; for marks on a column's right
 *   edge (#221), where above would cover the mark's neighbours. Right of it
 *   when there is no room.
 * - `pointer`: above the pointer, following it; for a long passage of text
 *   (#220), where the target's own box is the wrong thing to point at.
 */
export type HoverTipPlacement = "above" | "left" | "pointer";

/** The side of its target the tip ended up on; the arrow is on the other. */
export type HoverTipSide = "above" | "below" | "left" | "right";

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}


export interface Point {
  x: number;
  y: number;
}

export interface HoverTipPosition {
  left: number;
  top: number;
  side: HoverTipSide;
  /**
   * Where the arrow sits along the tip's edge facing the target, from the
   * tip's own left (above/below) or top (left/right). It points at the
   * target's centre even when the tip had to slide to stay on screen.
   */
  arrow: number;
}

/**
 * The gap above the pointer. Larger than `GAP_PX` because the pointer is a
 * point: the cursor drawn at it would otherwise touch the tip's arrow.
 */
export const POINTER_GAP_PX = 12;

/** The least distance from the arrow to the tip's corner, so it stays on the edge. */
export const ARROW_INSET_PX = 8;

export function placeHoverTip(
  placement: HoverTipPlacement,
  target: Box,
  tip: Size,
  viewport: Size,
  pointer?: Point,
): HoverTipPosition {
  if (placement === "left") return beside(target, tip, viewport);
  if (placement === "pointer" && pointer) {
    const point = { left: pointer.x, right: pointer.x, top: pointer.y, bottom: pointer.y };
    return aboveOrBelow(point, tip, viewport, POINTER_GAP_PX);
  }
  return aboveOrBelow(target, tip, viewport, GAP_PX);
}

function aboveOrBelow(target: Box, tip: Size, viewport: Size, gap: number): HoverTipPosition {
  const centre = (target.left + target.right) / 2;
  const left = clamp(centre - tip.width / 2, MARGIN_PX, viewport.width - tip.width - MARGIN_PX);

  const above = target.top - gap - tip.height;
  const below = target.bottom + gap;
  // Above by preference: the eye reads down to the line it is on, and the line
  // below is the one it reads next. Below only when above would leave the
  // window and below would not — failing both, above, clamped, is still better
  // than a tip hanging off the bottom.
  const fitsAbove = above >= MARGIN_PX;
  const fitsBelow = below + tip.height <= viewport.height - MARGIN_PX;
  const side: HoverTipSide = !fitsAbove && fitsBelow ? "below" : "above";
  const top = side === "above" ? Math.max(above, MARGIN_PX) : below;

  return { left, top, side, arrow: arrowAt(centre - left, tip.width) };
}

function beside(target: Box, tip: Size, viewport: Size): HoverTipPosition {
  const middle = (target.top + target.bottom) / 2;
  const top = clamp(middle - tip.height / 2, MARGIN_PX, viewport.height - tip.height - MARGIN_PX);

  const leftOf = target.left - GAP_PX - tip.width;
  const rightOf = target.right + GAP_PX;
  const fitsLeft = leftOf >= MARGIN_PX;
  const fitsRight = rightOf + tip.width <= viewport.width - MARGIN_PX;
  const side: HoverTipSide = !fitsLeft && fitsRight ? "right" : "left";
  const left = side === "left" ? Math.max(leftOf, MARGIN_PX) : rightOf;

  return { left, top, side, arrow: arrowAt(middle - top, tip.height) };
}

function arrowAt(offset: number, length: number): number {
  // A tip too short to inset the arrow from both corners gets it in the middle.
  if (length < 2 * ARROW_INSET_PX) return length / 2;
  return clamp(offset, ARROW_INSET_PX, length - ARROW_INSET_PX);
}
