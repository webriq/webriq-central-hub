"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { ENTRY_CLASS, ENTRY_HEIGHT, type EntryKind } from "./_panel-styles";

// Task 535 — the panels' scrolling list. Every entry has a fixed height (ENTRY_HEIGHT), so:
//  * first render = what fits the list region (measured with ResizeObserver; INITIAL_ROWS before
//    that, which also covers SSR), more in PAGE_SIZE steps when a sentinel nears the bottom;
//  * "N more" = rows below the visible area (rendered or not), shown in an animated indicator;
//  * the skeleton (_panel-skeleton.tsx) uses the same heights, so loading → loaded doesn't jump.
// All data is already on the client (one small row per customer), so "load more" is a render
// step, not a network round trip. Remount (key) to reset after a search or filter change.

export type PanelEntry = { key: string; kind: EntryKind; render: () => ReactNode };

const INITIAL_ROWS = 24;
const PAGE_SIZE = 20;
const OVERSCAN_ROWS = 4;

function prefersReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function PanelList({ entries, label, moreNoun = "more" }: {
  entries: PanelEntry[];
  /** aria-label of the list region. */
  label: string;
  /** Indicator noun, e.g. "customers". */
  moreNoun?: string;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const frame = useRef(0);
  const [fit, setFit] = useState(INITIAL_ROWS);
  const [extra, setExtra] = useState(0);
  const [view, setView] = useState({ top: 0, height: 0 });

  const rendered = Math.min(entries.length, fit + extra);

  // Top offset of every entry (rendered or not) — fixed heights make this exact.
  const tops = useMemo(() => {
    const out: number[] = [];
    let y = 0;
    for (const e of entries) { out.push(y); y += ENTRY_HEIGHT[e.kind]; }
    return out;
  }, [entries]);

  const measure = useCallback(() => {
    const el = scrollRef.current;
    if (el) setView({ top: el.scrollTop, height: el.clientHeight });
  }, []);

  // Fit the first render to the region's height; keep the indicator right on resize.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      setFit(Math.ceil(entry.contentRect.height / ENTRY_HEIGHT.row) + OVERSCAN_ROWS);
      measure();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure]);

  // Load more when the sentinel comes within ~3 rows of the bottom. Re-armed after every step so a
  // sentinel that is still in range (a tall screen) keeps loading until the region is full.
  const hasMore = rendered < entries.length;
  useEffect(() => {
    const root = scrollRef.current;
    const target = sentinelRef.current;
    if (!root || !target || !hasMore) return;
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) setExtra((x) => x + PAGE_SIZE); }, {
      root,
      rootMargin: `0px 0px ${ENTRY_HEIGHT.row * 3}px 0px`,
    });
    io.observe(target);
    return () => io.disconnect();
  }, [hasMore, rendered]);

  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const onScroll = () => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(measure);
  };

  // Rows whose top is at or below the visible bottom edge (0 until measured, so no SSR flash).
  const visibleBottom = view.top + view.height;
  let more = 0;
  if (view.height > 0) {
    for (let i = 0; i < entries.length; i++) if (entries[i].kind !== "heading" && tops[i] >= visibleBottom) more++;
  }

  const scrollMore = () => {
    const el = scrollRef.current;
    if (el) el.scrollBy({ top: el.clientHeight * 0.8, behavior: prefersReducedMotion() ? "auto" : "smooth" });
  };

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        onScroll={onScroll}
        role="region"
        aria-label={label}
        tabIndex={-1}
        // `relative`: absolutely positioned descendants (e.g. RiskBadge's sr-only label) must be
        // clipped by this scroller — otherwise they extend <main>'s scroll height (task 535 test).
        className={cn("relative min-h-0 flex-1 overflow-y-auto overscroll-contain pb-2 scrollbar-light outline-none", view.top > 0 && "border-t border-[#EDF0F7]")}
      >
        {entries.slice(0, rendered).map((e) => (
          <div key={e.key} className={ENTRY_CLASS[e.kind]}>{e.render()}</div>
        ))}
        {hasMore && <div ref={sentinelRef} aria-hidden className="h-px" />}
      </div>

      {view.top > 0 && <div aria-hidden className="pointer-events-none absolute inset-x-0 top-px h-5 bg-linear-to-b from-white to-transparent" />}

      {more > 0 && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 flex h-16 items-end justify-center bg-linear-to-t from-white via-white/85 to-transparent pb-2">
          <button
            type="button"
            onClick={scrollMore}
            aria-label={`Scroll for ${more} ${moreNoun}`}
            className="pointer-events-auto inline-flex items-center gap-1 rounded-full border border-[#E2E7F2] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#3A4565] shadow-sm transition-colors hover:border-[#A8C6F5] hover:text-[#0B1533] cursor-pointer outline-none focus-visible:ring-[3px] focus-visible:ring-[#007BFF]/30"
          >
            <span className="tabular-nums">{more}</span> {moreNoun}
            <ChevronDown size={12} aria-hidden className="motion-safe:animate-bounce" />
          </button>
        </div>
      )}
    </div>
  );
}
