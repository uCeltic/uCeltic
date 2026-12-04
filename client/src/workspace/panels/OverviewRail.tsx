import { useLayoutEffect, useState, type RefObject, type WheelEvent } from "react";
import { useHoverTip } from "../../components/useHoverTip";
import { flashLocator, PRINT_EDITION_LOCATOR_SELECTOR } from "../pageJump";
import { MARK_LINE_PX, placeRailMarks, railWidth, wheelPixels } from "../overviewRail";

/**
 * How tall the part of a line that takes the pointer is. More than the line, so
 * it can be hit; not much more, because a line can sit over the scrollbar's
 * thumb, and wherever it does the thumb can't be grabbed.
 */
const MARK_HIT_PX = 6;

interface RailMark {
  /** The locator as written: `Stokes_p.71`. */
  pageId: string;
  /** Where the line is drawn, in pixels from the top of the track. */
  top: number;
  /** The locator in the text, to scroll to and flash. */
  locator: HTMLElement;
}

interface OverviewRailProps {
  /** The element that scrolls the column's text: its scrollbar is the one marked. */
  paneRef: RefObject<HTMLElement | null>;
  /** The rendered text inside it, whose height changes with the font size. */
  contentRef: RefObject<HTMLElement | null>;
  /** The document shown, so a new one is measured afresh. */
  content: unknown;
}

/**
 * The Overview Rail (CONTEXT.md → Overview Rail, #221): a short line on a TEI
 * column's scrollbar for every Print-Edition Locator, at its place in the whole
 * column, so a reader can see where each page of Stokes falls and get to it in
 * one click.
 *
 * **It is drawn over the native scrollbar, not instead of it.** The rail is a
 * layer exactly over the scrollbar's strip that takes no pointer events, so
 * the scrollbar under it keeps working untouched: dragging the thumb, clicking
 * the track, the wheel, the keyboard, and whatever the reader's OS is set to.
 * Only the lines take the pointer. A wheel turned over a line would otherwise
 * go nowhere — the rail sits beside the pane, not in it — so a line hands it to
 * the pane.
 *
 * It must be rendered as a later sibling of the pane, inside a positioned box
 * the pane fills, so it paints over the pane's scrollbar.
 *
 * The lines are not in the tab order and are hidden from assistive technology:
 * every one stands for a locator in the text that already is a focusable
 * control, and a second stop per page would only double the column's stops.
 */
export default function OverviewRail({ paneRef, contentRef, content }: OverviewRailProps) {
  const [marks, setMarks] = useState<RailMark[]>([]);
  const [width, setWidth] = useState(0);

  // Measured before paint, and again whenever the pane or the text changes
  // size: a font size change, a column resized, a card opening above the
  // pane, or a Manuscript column opening next to it. The rail is laid over the
  // pane, so what it draws never changes either size, and this cannot loop.
  useLayoutEffect(() => {
    const pane = paneRef.current;
    const text = contentRef.current;
    if (!pane || !text) return;

    function measure(pane: HTMLElement, text: HTMLElement) {
      const paneTop = topOfScrolledText(pane);
      const located = [...text.querySelectorAll<HTMLElement>(PRINT_EDITION_LOCATOR_SELECTOR)]
        .map((locator) => ({ locator, box: locator.getBoundingClientRect() }))
        // A locator inside something not shown (a hidden reading) has no box,
        // and no place on the page for a line to point at.
        .filter(({ box }) => box.width > 0 || box.height > 0);
      const tops = placeRailMarks(
        located.map(({ box }) => box.top - paneTop + pane.scrollTop),
        pane,
      );
      setMarks(
        tops.map((top, i) => ({
          pageId: located[i].locator.dataset.teiId ?? "",
          top,
          locator: located[i].locator,
        })),
      );
      setWidth(railWidth(pane));
    }

    measure(pane, text);
    const observer = new ResizeObserver(() => measure(pane, text));
    observer.observe(pane);
    observer.observe(text);
    return () => observer.disconnect();
  }, [paneRef, contentRef, content]);

  if (marks.length === 0) return null;

  // Bring the page to the top of the column, below the pane's own padding, and
  // flash it the way a Page Jump does, so the eye lands on it. Only this column
  // moves: lining up the others is what clicking the locator in the text does.
  function goTo(locator: HTMLElement) {
    const pane = paneRef.current;
    if (!pane || !locator.isConnected) return;
    const paneTop = topOfScrolledText(pane);
    const padding = parseFloat(getComputedStyle(pane).paddingTop) || 0;
    pane.scrollTop += locator.getBoundingClientRect().top - paneTop - padding;
    flashLocator(locator);
  }

  // Only the vertical turn is handed on. A sideways one is left to the browser,
  // which scrolls the strip of columns as it would anywhere else on the column,
  // and so is a pinch (a wheel with Ctrl held), which zooms the page.
  function scrollPaneByWheel(event: WheelEvent<HTMLElement>) {
    const pane = paneRef.current;
    if (!pane || event.ctrlKey) return;
    pane.scrollTop += wheelPixels(event, pane.clientHeight);
  }

  return (
    <div
      aria-hidden
      data-overview-rail=""
      // `z-[1]`: over anything positioned inside the pane, under the Page Jump
      // notice (z-10) that shares this column's stacking context.
      className="pointer-events-none absolute inset-y-0 right-0 z-[1]"
      style={{ width }}
    >
      {marks.map((mark, i) => (
        // The index is the key: a page of Stokes can occur twice in one text.
        <MarkLine key={i} {...mark} onClick={() => goTo(mark.locator)} onWheel={scrollPaneByWheel} />
      ))}
    </div>
  );
}

/** One page's line, with the hover tip that names it. */
function MarkLine({
  pageId,
  top,
  onClick,
  onWheel,
}: RailMark & { onClick: () => void; onWheel: (event: WheelEvent<HTMLElement>) => void }) {
  // To the left: above would cover the lines just above this one.
  const { targetProps, tip } = useHoverTip({ title: pageId, placement: "left" });
  return (
    <div
      data-rail-mark=""
      data-page-id={pageId}
      // Stone, like the locator's own box. Orange, blue and violet are taken by
      // search results, the query source and the Tag Filter.
      className="group pointer-events-auto absolute inset-x-0 cursor-pointer"
      style={{
        top,
        height: MARK_HIT_PX,
        // The hit area is centred on the line, which is drawn at `top`.
        marginTop: -(MARK_HIT_PX - MARK_LINE_PX) / 2,
      }}
      onClick={onClick}
      onWheel={onWheel}
      {...targetProps}
    >
      <span
        className="absolute inset-x-0 top-1/2 -translate-y-1/2 rounded-full bg-stone-500 group-hover:bg-stone-800"
        style={{ height: MARK_LINE_PX }}
      />
      {tip}
    </div>
  );
}

/**
 * Where the top of a pane's scrolled text is on screen when it is scrolled to
 * the top: the pane's own top, inside its border. A locator's distance below
 * it, plus the pane's `scrollTop`, is how far down the whole text it sits.
 */
function topOfScrolledText(pane: HTMLElement): number {
  return pane.getBoundingClientRect().top + pane.clientTop;
}
