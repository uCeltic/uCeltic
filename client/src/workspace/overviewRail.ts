/**
 * The Overview Rail (CONTEXT.md → Overview Rail, #221): a short line on a TEI
 * column's scrollbar for every Print-Edition Locator, at its place in the whole
 * column. This is the arithmetic, kept apart from the component because it is
 * the part with the edge cases.
 *
 * A native scrollbar maps the column's text onto its track proportionally: the
 * thumb's top sits at `scrollTop / scrollHeight` of the track. A line drawn at
 * `offset / scrollHeight` of the track is therefore exactly where the thumb's
 * top lands when that page is at the top of the column, which is where a click
 * on the line takes it.
 *
 * The track is taken to be the column's whole visible height. That is true of
 * macOS's scrollbars, overlay or always shown; a scrollbar with arrow buttons at
 * its ends (Windows) has a slightly shorter track, and the lines sit a few
 * pixels off it there.
 */

/** How tall a drawn line is. */
export const MARK_LINE_PX = 2;

/**
 * The least width the rail covers. macOS's default overlay scrollbars report a
 * width of 0 (`offsetWidth === clientWidth`) but still draw a thumb about 10 px
 * wide over the column's right edge, so the rail covers at least that much. The
 * text pane's right padding is wider than this, so text never sits under it.
 */
export const RAIL_MIN_WIDTH_PX = 10;

export interface ScrollExtent {
  /** The height of the column's whole text: the element's `scrollHeight`. */
  scrollHeight: number;
  /** The height of the part on screen, which is also the track's. */
  clientHeight: number;
}

/**
 * Where each line goes on the track, in pixels from its top, given how far
 * down the column's text each locator sits (`offsets`, in the same order).
 *
 * A column that has nothing to scroll has no scrollbar to mark, and gets no
 * lines: all of it is on screen already.
 */
export function placeRailMarks(offsets: number[], { scrollHeight, clientHeight }: ScrollExtent): number[] {
  if (scrollHeight <= clientHeight || clientHeight <= 0) return [];
  // Held at 0 on a track too short to fit even one line.
  const last = Math.max(clientHeight - MARK_LINE_PX, 0);
  return offsets.map((offset) =>
    Math.min(Math.max((offset / scrollHeight) * clientHeight, 0), last),
  );
}

/**
 * How wide the rail is: the scrollbar's own width where it reports one, and at
 * least the width of the thumb an overlay scrollbar draws.
 */
export function railWidth({ offsetWidth, clientWidth }: { offsetWidth: number; clientWidth: number }): number {
  return Math.max(offsetWidth - clientWidth, RAIL_MIN_WIDTH_PX);
}

/** How many pixels one line of a line-mode wheel event (Firefox's mouse wheel) scrolls. */
export const WHEEL_LINE_PX = 16;

/**
 * How far a wheel event asks to scroll, in pixels. Browsers count a wheel's
 * turn in pixels, in lines (`deltaMode` 1, Firefox's mouse wheel) or in pages
 * (`deltaMode` 2), and a page here is the column's visible height.
 */
export function wheelPixels(
  { deltaY, deltaMode }: { deltaY: number; deltaMode: number },
  pageHeight: number,
): number {
  if (deltaMode === 1) return deltaY * WHEEL_LINE_PX;
  if (deltaMode === 2) return deltaY * pageHeight;
  return deltaY;
}
