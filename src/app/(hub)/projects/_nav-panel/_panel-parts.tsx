"use client";

import { Suspense, use, type ReactNode } from "react";
import Link from "next/link";
import { AlertTriangle, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { cn } from "@/lib/utils";
import { setPanelCollapsed } from "./_panel-cookie";
import type { NavRisk } from "./_load-nav-counts";
import { ASIDE_CLASS, EXPANDED_CLASS, RAIL_CLASS } from "./_panel-styles";

// Shared pieces of the Projects nav panels (By product / By customer) — task 534, reworked in 535:
// the frame fills <main> exactly (the right column becomes the page's scroll root on md+, so the
// page itself never scrolls past the window), the panel header is pinned above a scrolling list,
// collapse is CSS-driven from projects/layout.tsx's `data-projects-panel`, and at-risk badges
// stream in through fixed-width slots so rows never shift when they arrive.

/**
 * Two-column frame. md+: the panel, plus a right column that is the page's scroll container
 * (`data-scroll-root`, see _use-scroll-root.ts). Phones: no panel, `chips` under the header, and
 * <main> scrolls as before.
 */
export function PanelFrame({ aside, chips, header, children }: {
  aside: ReactNode;
  chips?: ReactNode;
  header?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="md:flex md:h-full">
      {aside}
      <div data-scroll-root className="min-w-0 flex-1 md:h-full md:overflow-y-auto scrollbar-light">
        {header}
        {chips && <div className="md:hidden">{chips}</div>}
        {children}
      </div>
    </div>
  );
}

/** "N at risk" marker — icon + number (+ sr-only label), so colour is never the only signal. */
export function RiskBadge({ count, compact = false }: { count: number; compact?: boolean }) {
  if (count <= 0) return null;
  return (
    <span
      aria-label={`${count} at risk`}
      title={`${count} at risk`}
      className="inline-flex items-center gap-0.5 rounded-full bg-[#FDE8E6] px-1.5 py-0.5 text-[10px] font-semibold leading-none text-[#C0392B] tabular-nums"
    >
      <AlertTriangle size={10} aria-hidden />
      {count}
      {!compact && <span className="sr-only"> at risk</span>}
    </span>
  );
}

function RiskValue({ risk, pick, compact }: { risk: Promise<NavRisk>; pick: (r: NavRisk) => number; compact?: boolean }) {
  const r = use(risk);
  return r.available ? <RiskBadge count={pick(r)} compact={compact} /> : null;
}

/** Fixed-width badge slot: empty while signals stream in (or when 0), so nothing moves. */
export function RiskSlot({ risk, pick, compact, className }: {
  risk: Promise<NavRisk>;
  pick: (r: NavRisk) => number;
  compact?: boolean;
  className?: string;
}) {
  return (
    <span className={cn("flex w-10 shrink-0 justify-end", className)}>
      <Suspense fallback={null}>
        <RiskValue risk={risk} pick={pick} compact={compact} />
      </Suspense>
    </span>
  );
}

function RiskReady({ risk, children }: { risk: Promise<NavRisk>; children: ReactNode }) {
  return use(risk).available ? children : null;
}

/** Renders `children` once signals have loaded and are available; `fallback` until then. */
export function WhenRiskReady({ risk, fallback, children }: { risk: Promise<NavRisk>; fallback: ReactNode; children: ReactNode }) {
  return (
    <Suspense fallback={fallback}>
      <RiskReady risk={risk}>{children}</RiskReady>
    </Suspense>
  );
}

export function CountPill({ count }: { count: number }) {
  return (
    <span className="min-w-5 rounded-full bg-[#EDF0F7] px-1.5 py-0.5 text-center text-[10px] font-semibold leading-none text-[#5F6A88] tabular-nums">
      {count}
    </span>
  );
}

const ICON_BUTTON =
  "rounded-lg p-1 text-[#5F6A88] transition-colors hover:bg-[#F0F7FF] hover:text-[#0B1533] cursor-pointer outline-none focus-visible:ring-[3px] focus-visible:ring-[#007BFF]/30";

/** Title row of the pinned panel header (h-12 incl. padding — mirrored by the skeleton). */
function PanelTitle({ title }: { title: string }) {
  return (
    <div className="flex h-12 shrink-0 items-end justify-between gap-2 px-4 pb-2">
      <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#5F6A88]">{title}</span>
      <button type="button" onClick={() => setPanelCollapsed(true)} aria-label={`Collapse ${title} panel`} title={`Collapse ${title} panel`} className={ICON_BUTTON}>
        <PanelLeftClose size={15} />
      </button>
    </div>
  );
}

/**
 * Desktop panel (hidden below md): pinned header (title + `header`) above `children`, which is
 * normally a PanelList (it scrolls on its own). The rail is rendered alongside and shown by CSS.
 */
export function PanelAside({ title, label, railBadge, header, children }: {
  title: string;
  /** aria-label for the landmark. */
  label: string;
  /** Shown on the rail when collapsed (e.g. total at-risk). */
  railBadge?: ReactNode;
  /** Pinned controls under the title (search, filters, links). */
  header?: ReactNode;
  children: ReactNode;
}) {
  return (
    <aside aria-label={label} className={ASIDE_CLASS}>
      <div className={RAIL_CLASS}>
        <button type="button" onClick={() => setPanelCollapsed(false)} aria-label={`Expand ${title} panel`} title={`Expand ${title} panel`} className={cn(ICON_BUTTON, "p-1.5")}>
          <PanelLeftOpen size={16} />
        </button>
        {railBadge}
      </div>
      <div className={EXPANDED_CLASS}>
        <PanelTitle title={title} />
        {header && <div className="shrink-0 pb-2">{header}</div>}
        {children}
      </div>
    </aside>
  );
}

export function PanelLink({ href, active, children, className }: { href: string; active: boolean; children: ReactNode; className?: string }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "mx-2 flex h-full items-center gap-2 rounded-lg px-2.5 text-[13px] transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-[#007BFF]/30",
        active ? "bg-[#E5F1FF] font-semibold text-[#0B1533]" : "text-[#3A4565] hover:bg-[#F4F6FB] hover:text-[#0B1533]",
        className,
      )}
    >
      {children}
    </Link>
  );
}

export function PanelHeading({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full items-end px-4 pb-1 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[#8A93AD]">
      {children}
    </div>
  );
}

export function PanelChip({ href, active, children }: { href: string; active: boolean; children: ReactNode }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 min-h-11 text-[12px] transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-[#007BFF]/30",
        active ? "border-[#007BFF] bg-[#E5F1FF] font-semibold text-[#0B1533]" : "border-[#E2E7F2] bg-white text-[#3A4565] hover:border-[#A8C6F5]",
      )}
    >
      {children}
    </Link>
  );
}

const TOGGLE_ROW = "mx-2 flex h-9 items-center justify-between gap-2 rounded-lg px-2.5 text-[12.5px] text-[#3A4565]";

function ToggleTrack({ on }: { on: boolean }) {
  return (
    <span className={cn("relative h-4 w-7 rounded-full transition-colors", on ? "bg-[#C0392B]" : "bg-[#D5DBE8]")}>
      <span className={cn("absolute top-0.5 h-3 w-3 rounded-full bg-white transition-all", on ? "left-3.5" : "left-0.5")} />
    </span>
  );
}

/** "At risk only" switch row (By product listing, `?risk=1`). */
export function AtRiskToggle({ href, on }: { href: string; on: boolean }) {
  return (
    <Link href={href} role="switch" aria-checked={on} className={cn(TOGGLE_ROW, "transition-colors hover:bg-[#F4F6FB] outline-none focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-[#007BFF]/30")}>
      <span className="inline-flex items-center gap-1.5"><AlertTriangle size={13} className="text-[#C0392B]" aria-hidden /> At risk only</span>
      <ToggleTrack on={on} />
    </Link>
  );
}

/** Same footprint as AtRiskToggle while signals load. */
export function AtRiskTogglePlaceholder() {
  return (
    <div aria-hidden className={cn(TOGGLE_ROW, "opacity-50")}>
      <span className="inline-flex items-center gap-1.5"><AlertTriangle size={13} className="text-[#C0392B]" /> At risk only</span>
      <ToggleTrack on={false} />
    </div>
  );
}
