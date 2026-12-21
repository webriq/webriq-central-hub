// Task 616 — the Settings sidebar (lg and up: a sticky list; below lg, phones and tablets: a scrollable row of pills, so the content keeps the width beside the hub sidebar; task 648). Links only, so the URL holds the section
// and back/forward and reload keep it. Server Component (no state).
import Link from "next/link";
import { FlaskConical, KeyRound, BellRing, FolderCheck, Sparkles, ClipboardCheck, MessageSquareText, Cable, Timer, AlarmClock, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { PillRow } from "./_pill-row";
import { sectionHref, type SectionKey, type SettingsSection } from "./_sections";

const ICON: Record<SectionKey, LucideIcon> = {
  "test-data": FlaskConical, permissions: KeyRound, escalation: BellRing, projects: FolderCheck, "desk-triage": Sparkles, "ticket-check": ClipboardCheck, "desk-reminder": AlarmClock, "sla-deadlines": Timer, "ai-reply": MessageSquareText, stackshift: Cable,
};

export function SettingsNav({ sections, active }: { sections: readonly SettingsSection[]; active: SectionKey }) {
  return (
    <nav aria-label="Settings sections" className="lg:sticky lg:top-6 lg:w-60 lg:shrink-0 lg:self-start">
      {/* Phones and tablets (below lg): one row of pills, scrolled sideways inside itself (never the page). */}
      <PillRow active={active} className="relative -mx-4 flex gap-2 overflow-x-auto px-4 pb-1 scrollbar-light sm:-mx-8 sm:px-8 lg:hidden">
        {sections.map((s) => {
          const Icon = ICON[s.key];
          const on = s.key === active;
          return (
            <li key={s.key} className="shrink-0">
              <Link
                href={sectionHref(s.key)}
                aria-current={on ? "page" : undefined}
                className={cn(
                  "inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1.5 text-[12px] transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-[#007BFF]/30",
                  on ? "border-[#007BFF] bg-[#E5F1FF] font-semibold text-[#0B1533]" : "border-[#E2E7F2] bg-white text-[#3A4565] hover:border-[#A8C6F5] hover:text-[#0B1533]",
                )}
              >
                <Icon size={14} aria-hidden className={on ? "text-[#007BFF]" : "text-[#5F6A88]"} />
                {s.label}
              </Link>
            </li>
          );
        })}
      </PillRow>
      {/* lg and up: the sidebar. */}
      <ul className="hidden space-y-1 rounded-xl border border-[#E2E7F2] bg-white p-2 lg:block">
        {sections.map((s) => {
          const Icon = ICON[s.key];
          const on = s.key === active;
          return (
            <li key={s.key}>
              <Link
                href={sectionHref(s.key)}
                aria-current={on ? "page" : undefined}
                className={cn(
                  "flex items-start gap-2.5 rounded-lg px-3 py-2.5 transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-[#007BFF]/30",
                  on ? "bg-[#E5F1FF]" : "hover:bg-[#F4F6FB]",
                )}
              >
                <Icon size={16} aria-hidden className={cn("mt-0.5 shrink-0", on ? "text-[#007BFF]" : "text-[#5F6A88]")} />
                <span className="min-w-0">
                  <span className={cn("block text-[13px] text-[#0B1533]", on ? "font-semibold" : "font-medium")}>{s.label}</span>
                  <span className="block text-[12px] leading-snug text-[#5F6A88]">{s.line}</span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
