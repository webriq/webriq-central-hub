"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";

// Task 438 — open/close + placement for a menu anchored to a field. The menu is rendered in a portal
// with `position: fixed`, so an ancestor's `overflow` (dialogs, scroll panels) can never clip it.
//
// Placement is decided ONCE per open ("detect on first click"): after the menu has rendered
// invisibly, its real content height is compared with the space below the field — it opens upward
// only when it would not fit below AND there is more room above. The choice is then locked for that
// open; coordinates keep following the field on scroll/resize, and max-height is clamped to the side
// that was chosen so nothing is ever cut off by the viewport.
//
// Task 647: while the menu is open the anchor is polled each frame. A field that grows (chips added) or a
// popover that moves because of it makes the stored rect stale, and the menu would cover the chips. That
// re-measure keeps the chosen side and flips it only if that side has become too cramped (less than
// MIN_HEIGHT) while the other has more room. Scroll/window resize re-position but never flip.

// Marks a Share Picker menu so an enclosing anchored panel can tell nested menus from outside clicks.
export const NESTED_MENU = "[data-share-picker-menu]";

const GAP = 6;
const EDGE = 12;
const MAX_HEIGHT = 320;
const MIN_HEIGHT = 160;

type Rect = { left: number; width: number; top: number; bottom: number };
type Placement = "down" | "up";

type Options = {
  /** Fixed menu width in px; defaults to the anchor's width (min 280). */
  width?: number;
  /** Which edge of the anchor the menu lines up with. */
  align?: "start" | "end";
};

const spaceOn = (side: Placement, r: { top: number; bottom: number }) => (side === "up" ? r.top - GAP - EDGE : window.innerHeight - r.bottom - GAP - EDGE);
/** Keeps `side` unless it has less than MIN_HEIGHT of room and the opposite side has more. */
function flipIfCramped(side: Placement, r: { top: number; bottom: number }): Placement {
  const other: Placement = side === "up" ? "down" : "up";
  return spaceOn(side, r) < MIN_HEIGHT && spaceOn(other, r) > spaceOn(side, r) ? other : side;
}

export function useAnchoredMenu({ width, align = "start" }: Options = {}) {
  const anchorRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [rect, setRect] = useState<Rect | null>(null);
  const [placement, setPlacement] = useState<Placement | null>(null);

  // Skips a measure that changed nothing (no extra render). The viewport size counts as a change: menuStyle reads window.innerHeight on render
  // (max-height, the up menu's bottom), so a window resize must re-render even when the anchor did not move. A flip needs the ANCHOR's own rect to
  // change and `allowFlip` (the poll, except on a scroll/resize frame): the first frame after open compares against the rect show() stored, and a viewport-only change, never flip.
  const lastRect = useRef<Rect | null>(null);
  const lastViewport = useRef({ w: 0, h: 0 });
  const measure = useCallback((allowFlip = false) => {
    const r = anchorRef.current?.getBoundingClientRect();
    if (!r) return;
    const prev = lastRect.current;
    const rectChanged = !prev || prev.left !== r.left || prev.width !== r.width || prev.top !== r.top || prev.bottom !== r.bottom;
    const viewportChanged = lastViewport.current.w !== window.innerWidth || lastViewport.current.h !== window.innerHeight;
    if (!rectChanged && !viewportChanged) return;
    lastViewport.current = { w: window.innerWidth, h: window.innerHeight };
    const next = { left: r.left, width: r.width, top: r.top, bottom: r.bottom };
    lastRect.current = next;
    setRect(next);
    if (allowFlip && rectChanged) setPlacement((p) => (p === null ? p : flipIfCramped(p, next)));
  }, []);

  const show = useCallback(() => { measure(); setPlacement(null); setOpen(true); }, [measure]);
  const hide = useCallback(() => setOpen(false), []);

  // First paint of an open menu is invisible; pick the side from its natural content height.
  useLayoutEffect(() => {
    if (!open || placement !== null || !rect || !menuRef.current) return;
    const needed = Math.min(menuRef.current.scrollHeight, MAX_HEIGHT);
    const below = window.innerHeight - rect.bottom - GAP - EDGE;
    const above = rect.top - GAP - EDGE;
    setPlacement(below < needed && above > below ? "up" : "down");
  }, [open, placement, rect]);

  useEffect(() => {
    if (!open) return;
    // Task 647: a pure MOVE of the anchor (the Notes popover grows upward when a chip is added, field height unchanged) fires no
    // resize/scroll event and no ResizeObserver callback, so the anchor is polled once per frame while the menu is open. measure() skips an
    // unchanged rect, so a still frame costs one getBoundingClientRect and no render. A scroll/resize event marks the next frame as
    // non-flipping: the user moving the page must never flip the menu, only the field itself moving or resizing may.
    let frame = 0;
    let noFlip = false;
    const tick = () => { const f = !noFlip; noFlip = false; measure(f); frame = requestAnimationFrame(tick); };
    frame = requestAnimationFrame(tick);
    const sync = () => { noFlip = true; };
    const onPointerDown = (e: MouseEvent) => {
      const t = e.target as Element;
      // A picker menu nested inside this one (portaled elsewhere) counts as inside.
      if (!anchorRef.current?.contains(t) && !menuRef.current?.contains(t) && !t.closest?.(NESTED_MENU)) hide();
    };
    // Capture phase so Esc closes only the menu — a parent dialog's own Esc handler never sees it.
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // A nested picker menu is open and owns this Esc; let it close first.
      if (document.querySelector(NESTED_MENU) && !menuRef.current?.matches(NESTED_MENU)) return;
      e.preventDefault();
      e.stopPropagation();
      hide();
    };
    window.addEventListener("resize", sync);
    window.addEventListener("scroll", sync, true);
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", sync);
      window.removeEventListener("scroll", sync, true);
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open, measure, hide]);

  let menuStyle: CSSProperties | undefined;
  if (open && rect) {
    const space = placement === "up" ? rect.top - GAP - EDGE : window.innerHeight - rect.bottom - GAP - EDGE;
    const w = width ?? Math.max(rect.width, 280);
    menuStyle = {
      position: "fixed",
      left: align === "end" ? Math.max(EDGE, rect.left + rect.width - w) : rect.left,
      width: w,
      // Until a side is chosen the menu renders at its natural (≤ MAX) height so it can be measured.
      maxHeight: placement ? Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, space)) : MAX_HEIGHT,
      ...(placement === "up" ? { bottom: window.innerHeight - rect.top + GAP } : { top: rect.bottom + GAP }),
      // Invisible (but measurable) until the side has been chosen.
      visibility: placement ? "visible" : "hidden",
    };
  }

  return { anchorRef, menuRef, open, show, hide, placement, menuStyle };
}
