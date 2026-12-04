import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type FocusEvent,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  MARGIN_PX,
  placeHoverTip,
  type HoverTipPlacement,
  type HoverTipPosition,
  type Point,
} from "./hoverTipPosition";

/**
 * How long the pointer rests on a target before its tip appears (#218).
 *
 * Short on purpose: the browser's own `title` waits about a second, which is
 * long enough that a reader never learns a locator is a control. A target that
 * the pointer crosses all the time — a long passage read with the pointer
 * resting on it (#220) — asks for a longer one through `delayMs`.
 */
export const HOVER_TIP_DELAY_MS = 100;

export interface HoverTipOptions {
  /** Line 1, in bold: what this is. Shown verbatim. */
  title: string;
  /**
   * Line 2, lighter: what a click does. Leave it out wherever a click is
   * already obvious, so the tip stays one line.
   */
  action?: string;
  /** Where the tip sits relative to its target; above it by default. */
  placement?: HoverTipPlacement;
  /** How long the pointer or focus rests before the tip appears. */
  delayMs?: number;
  /** Off: the target gets no handlers and no tip, without a conditional hook. */
  enabled?: boolean;
}

/** What the target spreads onto itself. Empty when the tip is not enabled. */
export interface HoverTipTargetProps {
  onPointerEnter?: (event: PointerEvent<HTMLElement>) => void;
  onPointerMove?: (event: PointerEvent<HTMLElement>) => void;
  onPointerLeave?: (event: PointerEvent<HTMLElement>) => void;
  onPointerDown?: (event: PointerEvent<HTMLElement>) => void;
  onFocus?: (event: FocusEvent<HTMLElement>) => void;
  onBlur?: (event: FocusEvent<HTMLElement>) => void;
  onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void;
  "aria-describedby"?: string;
}

type Phase = "idle" | "pending" | "open";

/**
 * A hover tip (#218): a small dark card, with an arrow, saying what the thing
 * under the pointer or keyboard focus is and what a click on it does.
 *
 * It stands in for the browser's `title`, which can't be styled and waits too
 * long to teach anyone anything. A target using it carries no `title` of its
 * own, so two tooltips never show at once.
 *
 * **The tip is portalled to `document.body`** and positioned `fixed`, for the
 * reasons an open note panel is (note.tsx): a column is `overflow: auto` and
 * the strip around the columns scrolls sideways, and either would clip a tip
 * that lived inside it. It also means the tip adds **no text to the reading
 * pane**: search highlighting counts a word's offsets against the pane's text
 * nodes (wordRange.ts), and select-to-search reads the pane's selection; the
 * tip is in neither. It takes no pointer events, so it never sits between the
 * pointer and what it describes.
 *
 * It appears after `delayMs` of rest, and goes on pointer leave, blur, mouse
 * down, Escape, and any scroll or resize — a `fixed` box does not follow a
 * target that moves, and a tip pointing at nothing is worse than none. A scroll
 * also cancels a tip the pointer is still waiting on, since the target has
 * moved out from under it; one that keyboard focus is waiting on survives,
 * because focusing an element off screen scrolls it into view, and that scroll
 * is the browser bringing the target to the reader, not taking it away.
 *
 * A press also keeps it away until the pointer leaves: the reader has found the
 * control, and the focus the click gives the target is not a keyboard user
 * arriving at it. A touch is the exception to "until the pointer leaves": a
 * finger leaves the moment it lifts, before the browser's compatibility mouse
 * down hands the target its focus, so after a touch the press is forgotten on
 * blur instead.
 *
 * Used as a hook rather than a wrapper so the target stays the element it was,
 * with its own attributes; it spreads `targetProps` and renders `tip`.
 */
export function useHoverTip({
  title,
  action,
  placement = "above",
  delayMs = HOVER_TIP_DELAY_MS,
  enabled = true,
}: HoverTipOptions): { targetProps: HoverTipTargetProps; tip: ReactNode } {
  const id = useId();
  const [phase, setPhase] = useState<Phase>("idle");
  const [position, setPosition] = useState<HoverTipPosition | null>(null);
  const targetRef = useRef<HTMLElement | null>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const pointerRef = useRef<Point | undefined>(undefined);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Set by a press; cleared when a mouse or pen leaves, or on blur.
  const pressedRef = useRef(false);
  // What the tip is waiting on or showing for: a scroll cancels only the first.
  const sourceRef = useRef<"pointer" | "focus">("pointer");

  const hide = useCallback(() => {
    clearTimeout(timerRef.current);
    setPhase("idle");
    setPosition(null);
  }, []);

  function showSoon(target: HTMLElement, source: "pointer" | "focus") {
    if (pressedRef.current) return;
    targetRef.current = target;
    sourceRef.current = source;
    clearTimeout(timerRef.current);
    setPhase("pending");
    timerRef.current = setTimeout(() => setPhase("open"), delayMs);
  }

  const reposition = useCallback(() => {
    const target = targetRef.current;
    const tip = tipRef.current;
    if (!target?.isConnected || !tip) return;
    const { width, height } = tip.getBoundingClientRect();
    setPosition(
      placeHoverTip(
        placement,
        target.getBoundingClientRect(),
        { width, height },
        { width: window.innerWidth, height: window.innerHeight },
        pointerRef.current,
      ),
    );
  }, [placement]);

  // The tip has to be on the page, unseen, before its size can be read, and
  // its size is what keeps it off the window's edge. Measured before paint, so
  // it never shows in the wrong place.
  const open = phase === "open";
  useLayoutEffect(() => {
    if (open) reposition();
  }, [open, reposition, title, action]);

  // Capture phase: a column's scroll does not bubble to the window.
  useEffect(() => {
    if (phase === "idle") return;
    const moved = () => {
      if (phase === "open" || sourceRef.current === "pointer") hide();
    };
    window.addEventListener("scroll", moved, true);
    window.addEventListener("resize", moved);
    return () => {
      window.removeEventListener("scroll", moved, true);
      window.removeEventListener("resize", moved);
    };
  }, [phase, hide]);

  useEffect(() => () => clearTimeout(timerRef.current), []);

  if (!enabled) return { targetProps: {}, tip: null };

  const targetProps: HoverTipTargetProps = {
    onPointerEnter: (event) => {
      pointerRef.current = pointOf(event);
      showSoon(event.currentTarget, "pointer");
    },
    onPointerMove: (event) => {
      pointerRef.current = pointOf(event);
      if (placement === "pointer" && open) reposition();
    },
    onPointerLeave: (event) => {
      if (event.pointerType !== "touch") pressedRef.current = false;
      pointerRef.current = undefined;
      hide();
    },
    onPointerDown: () => {
      pressedRef.current = true;
      hide();
    },
    onFocus: (event) => showSoon(event.currentTarget, "focus"),
    onBlur: () => {
      pressedRef.current = false;
      hide();
    },
    onKeyDown: (event) => {
      if (event.key === "Escape" && phase !== "idle") hide();
    },
    "aria-describedby": open ? id : undefined,
  };

  const tip = open
    ? createPortal(
        <div
          ref={tipRef}
          id={id}
          role="tooltip"
          data-hover-tip=""
          // The app's darkest chrome (the hover state of its dark buttons), so
          // the tip reads as the interface talking, not as the page.
          className="pointer-events-none fixed z-50 select-none rounded bg-[#3F3F3C]
            px-2 py-1 text-xs leading-4 text-white shadow-lg"
          style={{
            left: position?.left ?? 0,
            top: position?.top ?? 0,
            maxWidth: `min(16rem, calc(100vw - ${2 * MARGIN_PX}px))`,
            visibility: position ? undefined : "hidden",
          }}
        >
          <div className="font-semibold">{title}</div>
          {action && <div className="text-white/75">{action}</div>}
          {position && (
            <span
              aria-hidden
              className="absolute h-2 w-2 rotate-45 bg-[#3F3F3C]"
              style={arrowStyle(position)}
            />
          )}
        </div>,
        document.body,
      )
    : null;

  return { targetProps, tip };
}

function pointOf(event: PointerEvent<HTMLElement>): Point | undefined {
  const { clientX, clientY } = event;
  return Number.isFinite(clientX) && Number.isFinite(clientY)
    ? { x: clientX, y: clientY }
    : undefined;
}

/** The arrow: a small square turned 45°, half of it out over the gap. */
function arrowStyle({ side, arrow }: HoverTipPosition): CSSProperties {
  const along = arrow - 4;
  switch (side) {
    case "above":
      return { left: along, bottom: -4 };
    case "below":
      return { left: along, top: -4 };
    case "left":
      return { top: along, right: -4 };
    case "right":
      return { top: along, left: -4 };
  }
}
