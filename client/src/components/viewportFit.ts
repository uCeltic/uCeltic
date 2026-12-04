/**
 * What every floating box that is kept inside the window shares: how close to
 * the window's edge it may come, how far it stands off what it points at, and
 * the clamp that holds it there.
 *
 * Two boxes use it: an open note panel (notePanelPosition.ts, #166) and a hover
 * tip (hoverTipPosition.ts, #218). Both are portalled to `document.body` and
 * positioned `fixed`, so the window is the only box left that can clip them,
 * and they keep the same distances from it so the interface reads as one.
 */

/** A width and a height: the window's, or a floating box's own. */
export interface Size {
  width: number;
  height: number;
}

/** How close to the window's edge a floating box may come. */
export const MARGIN_PX = 8;

/** The gap between a floating box and what it points at. */
export const GAP_PX = 6;

/**
 * `value`, held between `min` and `max`.
 *
 * `max < min` is a window narrower or shorter than the box: it is pinned to
 * `min`, the left or top margin, where its start stays readable.
 */
export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(value, max));
}
