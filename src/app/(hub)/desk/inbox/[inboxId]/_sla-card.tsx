import Link from "next/link";
import { AlertTriangle, CheckCircle2, Clock, PauseCircle, XCircle } from "lucide-react";
import type { Leg, LegState, SlaView } from "@/lib/scorecard/ticket-sla-card";

// Task 640 — the Deadlines card on the ticket page. The server decided what this viewer may see (role-filtered props); this only draws it.
// Every state is a word plus an icon, never colour alone.

const STATE_STYLE: Record<LegState, { icon: typeof Clock; cls: string }> = {
  met: { icon: CheckCircle2, cls: "text-[#1E7B4B]" },
  missed: { icon: XCircle, cls: "text-[#B42318]" },
  overdue: { icon: AlertTriangle, cls: "text-[#B42318]" },
  due_today: { icon: Clock, cls: "text-[#9A5B00]" },
  due_in: { icon: Clock, cls: "text-[#35507F]" },
};

const dateText = (ymd: string) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

function LegRow({ label, leg }: { label: string; leg: Leg }) {
  const { icon: Icon, cls } = STATE_STYLE[leg.state];
  return (
    <div>
      <div className="text-[11px] text-[#5F6A88] mb-0.5">{label}</div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
        <span className="text-[#0B1533] font-medium">Due {dateText(leg.dueDate)}</span>
        <span className={`inline-flex items-center gap-1 text-[12px] font-semibold ${cls}`}><Icon className="size-3.5 shrink-0" aria-hidden="true" />{leg.text}</span>
      </div>
    </div>
  );
}

export function SlaCard({ view }: { view: SlaView | null }) {
  if (!view) return null; // clients, and anyone without a role, never get the card
  return (
    <section className="rounded-[14px] border border-[#E2E7F2] bg-white p-4" aria-labelledby="sla-card-title">
      <h2 id="sla-card-title" className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#5F6A88] mb-3">Deadlines</h2>
      <div className="space-y-3 text-[13px]">
        {view.kind === "unavailable" && <p className="text-[#5F6A88]">Deadlines unavailable right now. Reload the page to try again.</p>}
        {view.kind === "not_counted" && <p className="text-[#0B1533]">{view.text}</p>}
        {view.kind === "met_only" && (
          <p className="inline-flex items-center gap-1 text-[13px] font-semibold text-[#1E7B4B]"><CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />Met</p>
        )}
        {view.kind === "deadlines" && (
          <>
            <div>
              <div className="text-[11px] text-[#5F6A88] mb-0.5">Severity</div>
              <div className="text-[#0B1533]">{view.severityLabel}: first reply {view.replyDays}, closed within {view.closeDays}</div>
            </div>
            <LegRow label="First reply" leg={view.reply} />
            <LegRow label="Closed" leg={view.close} />
            {view.hold && view.hold.moves && (
              <p className="flex items-start gap-1.5 text-[12px] text-[#35507F]"><PauseCircle className="size-3.5 mt-0.5 shrink-0" aria-hidden="true" />Paused while waiting on the client. The closing deadline moves out by the days on hold.</p>
            )}
            {view.hold && !view.hold.moves && (
              <p className="flex items-start gap-1.5 text-[12px] text-[#35507F]"><PauseCircle className="size-3.5 mt-0.5 shrink-0" aria-hidden="true" />On hold since {dateText(view.hold.sinceDate)}. The hold started after the deadline, so it doesn&apos;t move it.</p>
            )}
            {view.trialNote && <p className="text-[12px] text-[#5F6A88]">{view.trialNote}</p>}
            {view.overrideText && <p className="rounded-lg bg-[#F1F6FF] px-3 py-2 text-[12px] text-[#0B1533]">{view.overrideText}</p>}
            <p className="text-[11px] leading-4 text-[#5F6A88]">Due by the end of the day, Manila time. Weekends and holidays count.{view.quarterNote ? ` ${view.quarterNote}` : ""}</p>
            {view.slaHref && (
              <Link href={view.slaHref} className="inline-flex min-h-8 items-center text-[12px] font-medium text-[#2F5BEA] underline-offset-2 transition-colors hover:underline max-md:min-h-11">
                Open the SLA measure in Team Performance
              </Link>
            )}
          </>
        )}
      </div>
    </section>
  );
}
