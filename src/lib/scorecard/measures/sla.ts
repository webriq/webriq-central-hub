import { manilaDate } from "../deadline";
import { guardUnavailable } from "../paginate";
import { loadTicketFacts, type TicketFacts } from "./inbox-facts";
import { TRIAL_RESOLUTION_NOTE } from "../trial-resolution";
import { overrideNote, slaMetWith } from "../ticket-override";
import { inboxHref } from "./data";
import type { AttentionCandidate, MeasureItem, MeasurePeriod, MeasureResult } from "./types";

// Task 519 — SLA measure (D2, D9, D11, D13, R9, O2). One item per Desk Inbox ticket; it meets SLA only when BOTH legs are met:
//  * response   : inbox.first_response_at (first public staff reply, stamped by migration 218) ≤ the response deadline;
//  * resolution : the FINAL close ≤ the resolution deadline with waiting_on_client pauses and closed→reopen gaps applied.
// Counted once, in the quarter of its final close; an open ticket already past its resolution deadline counts as missed in the
// quarter of that deadline (O2). Open tickets still inside their deadline are not counted yet.
// The response deadline has no pauses: the response clock runs from creation (D13).
export async function loadSla(period: MeasurePeriod, now: Date = new Date(), sharedFacts?: Promise<TicketFacts[]>): Promise<MeasureResult> {
  return guardUnavailable(async () => {
    const facts = await (sharedFacts ?? loadTicketFacts(period, now));
    const nowMs = now.getTime();
    const items: MeasureItem[] = [];
    const attention: AttentionCandidate[] = [];
    let good = 0;

    for (const t of facts) {
      if (t.holdWithoutReason) {
        attention.push({ type: "ticket", kind: "hold_without_reason", id: t.id, display_id: t.ticket_id, title: t.subject, project: null, project_id: null, due: manilaDate(t.resolutionDeadline), href: inboxHref(t.id) });
      }
      const resolutionDue = Date.parse(t.resolutionDeadline);
      let countedOn: string | null = null;
      if (t.finalClose) countedOn = manilaDate(t.realFinalClose ?? t.finalClose); // task 600: counted in the month it was really closed
      else if (nowMs > resolutionDue) countedOn = manilaDate(t.resolutionDeadline);
      if (!countedOn || countedOn < period.start || countedOn > period.end) continue;

      const responseMet = t.first_response_at != null && Date.parse(t.first_response_at) <= Date.parse(t.responseDeadline);
      const resolutionMet = t.finalClose != null && Date.parse(t.finalClose) <= resolutionDue;
      const met = slaMetWith(responseMet, resolutionMet, t.override);
      if (met) good++;
      const notes: string[] = [];
      if (!responseMet) notes.push(t.first_response_at ? "first response late" : "no first response");
      if (!resolutionMet) notes.push(t.finalClose ? "resolution late" : "still open past its deadline");
      if (t.noHistory) notes.push("no event history");
      if (t.trialResolution) notes.push(TRIAL_RESOLUTION_NOTE);
      if (t.override) notes.unshift(overrideNote(t.override)); // task 601
      items.push({
        type: "ticket", id: t.id, display_id: t.ticket_id, title: t.subject, project: null, project_id: null,
        committed: manilaDate(t.resolutionDeadline), done: t.finalClose ? manilaDate(t.finalClose) : null,
        outcome: met ? "met" : "missed", outcome_note: notes.length ? notes.join("; ") : null, exception_id: null, href: inboxHref(t.id), override: t.override,
        severity: t.severity, // task 623
      });
    }
    return { good, total: items.length, items, attention };
  });
}
