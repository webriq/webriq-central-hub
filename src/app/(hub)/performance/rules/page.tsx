import type { Metadata } from "next";
import Link from "next/link";
import { BookOpen } from "lucide-react";
import { SectionCard } from "@/app/(hub)/dashboard/_components/dashboard-shared";
import { V2_ROUTES } from "@/config/constants";
import { MEASURES, MINIMUM_SCORE, TARGET_SCORE } from "@/lib/scorecard/score";
import { MEASURE_COPY, MEASURE_TARGET_TEXT } from "../_lib/measure-copy";
import { requirePerformanceViewer } from "../_lib/page-guard";

export const metadata: Metadata = { title: "How the score works · Team Performance" };
export const dynamic = "force-dynamic";

// Task 530 — "How the team score works": the short version in the Hub; the wiki holds the long one (S8). The wiki page isn't written yet,
// so RULES_WIKI_PAGE_ID is null and the page names it as plain text (no dead link). Set the id once the page exists.
// Measure copy is shared with the measure pages (526) through _lib/measure-copy.ts. D8: no money amounts.
const RULES_WIKI_PAGE_ID: string | null = null;
const WIKI_TITLE = "How the team score works";

export default async function PerformanceRulesPage() {
  await requirePerformanceViewer();
  return (
    <div className="mx-auto w-full max-w-4xl p-4 md:p-6">
      <div className="flex flex-col gap-5">
        <div>
          <Link href={V2_ROUTES.PERFORMANCE} className="text-[12px] text-[#0063D6] underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-[#007BFF]">← Team performance</Link>
          <h1 className="mt-1 font-heading text-[22px] font-semibold text-slate-900">How the team score works</h1>
          <p className="text-[13px] text-slate-500">Six measures add up to a team score out of 100. It tracks the team, never individuals.</p>
        </div>

        <SectionCard title="The score">
          <div className="flex flex-col gap-2 text-[13px] text-slate-700">
            <p>
              Each measure earns up to its weight in points. The six points are added, then rounded once to one decimal. The team aims for at least{" "}
              <strong className="text-slate-900">{MINIMUM_SCORE}</strong> (the minimum) and <strong className="text-slate-900">{TARGET_SCORE}</strong> (the target).
              The score you see decides: 69.98 shows as 70.0, which isn&apos;t below the minimum.
            </p>
            <p>A measure with nothing to count in a quarter earns its full points and is labelled &ldquo;nothing due&rdquo;.</p>
            <p>
              Quarters are calendar quarters, Manila time, from Q1 2027. December 2026 is a trial run and never counts toward a quarter.
            </p>
          </div>
        </SectionCard>

        {MEASURES.map((m) => {
          const c = MEASURE_COPY[m.key];
          return (
            <section key={m.key} id={m.key} aria-labelledby={`rules-${m.key}`} className="scroll-mt-20 rounded-xl border border-slate-200 bg-white shadow-[0_1px_3px_rgba(0,0,0,0.05)]">
              <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-100 px-5 py-3.5">
                <h2 id={`rules-${m.key}`} className="text-[14px] font-semibold text-slate-900">{m.label}</h2>
                <span className="text-[12px] text-slate-500">{m.weight} points · target {MEASURE_TARGET_TEXT[m.key]}</span>
              </div>
              <div className="grid gap-4 p-5 text-[13px] text-slate-700 min-[560px]:grid-cols-2">
                <div>
                  <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Counts</h3>
                  <p className="mt-1">{c.counts}</p>
                </div>
                <div>
                  <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{c.notCountedLabel}</h3>
                  <p className="mt-1">{c.notCounted}</p>
                </div>
                <p className="rounded-lg bg-slate-50 px-3 py-2 text-slate-600 min-[560px]:col-span-2"><span className="font-semibold text-slate-700">Example: </span>{c.example}</p>
                <div className="min-[560px]:col-span-2">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">How the points work</h3>
                  <p className="mt-1">{c.howPoints}</p>
                </div>
                <div className="min-[560px]:col-span-2">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Data used</h3>
                  <p className="mt-1">{c.dataUsed}</p>
                </div>
              </div>
            </section>
          );
        })}

        <SectionCard title="Exceptions and holds">
          <ul className="flex list-disc flex-col gap-2 pl-5 text-[13px] text-slate-700">
            <li>A committed date moves only for a scope change or a client delay, logged on or before the original deadline. Moving it for an internal reason never changes the date we&apos;re judged on.</li>
            <li>A PM who doesn&apos;t own the project, or an admin, approves each exception. Until it&apos;s approved, the original date stands.</li>
            <li>Putting a ticket on hold asks why. Only &ldquo;waiting on client&rdquo; pauses the SLA clock; other reasons don&apos;t.</li>
            <li>The project PM records the client&apos;s outcome each time work comes back from client approval: accepted, accepted with minor tweaks, major correction, or new request.</li>
            <li>After a quarter ends it stays provisional for 5 business days. Exceptions approved in that window still count; any still pending when it closes count as not approved. Then the quarter is final and its numbers never change.</li>
          </ul>
        </SectionCard>

        <p className="flex items-start gap-2 rounded-lg border border-slate-200 bg-white px-4 py-3 text-[13px] text-slate-700">
          <BookOpen size={16} className="mt-0.5 shrink-0 text-slate-400" aria-hidden="true" />
          {RULES_WIKI_PAGE_ID ? (
            <span>
              The full rules are in the wiki:{" "}
              <Link href={`/wiki?page=${encodeURIComponent(RULES_WIKI_PAGE_ID)}`} className="text-[#0063D6] underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-[#007BFF]">{WIKI_TITLE}</Link>.
            </span>
          ) : (
            <span>The long version will be in the wiki page &ldquo;{WIKI_TITLE}&rdquo;.</span>
          )}
        </p>
      </div>
    </div>
  );
}
