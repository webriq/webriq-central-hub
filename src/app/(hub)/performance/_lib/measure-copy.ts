import type { MeasureKey } from "@/lib/scorecard/score";
import { ONTIME_COUNTS_PROGRAMME_DELIVERABLES, ONTIME_COUNTS_TICKETS } from "@/lib/scorecard/ontime";
import { SLA_CLOCK_TEXT } from "@/lib/scorecard/sla-deadline";
import { KIND_LABEL, TICKET_KINDS } from "@/lib/desk/ticket-kind";

// Task 530 (shared with 526) — the plain-language copy for each Team Performance measure. One source for the rules page
// (/performance/rules) and the "Counts" / "Not held against us" panels on each measure page. Wording is the approved prototype's
// (_docs/plan/team-performance/team-performance-prototype.md, 2026-12-07) and the spec's measure definitions. D8: no money amounts here.
// Task 588: the target wording (MEASURE_TARGET_TEXT) is shared by the rules page and the Guide.
export type MeasureCopy = {
  /** What earns the measure its points. */
  counts: string;
  /** Heading of the second panel: "Not held against us" for the first four measures, "Doesn't count" for process and improvements. */
  notCountedLabel: string;
  /** What is excluded, or (process, improvements) what doesn't count. */
  notCounted: string;
  /** One concrete example. */
  example: string;
  /** How the points are worked out, in words. */
  howPoints: string;
  /** Task 591: the data the measure reads, in plain words with table.column in parentheses (checked against the loaders). */
  dataUsed: string;
};

/** The target in words, shown beside each measure's weight (rules page, Guide). */
export const MEASURE_TARGET_TEXT: Readonly<Record<MeasureKey, string>> = {
  ontime: "90% on time",
  sla: "95% within SLA",
  firstpass: "90% accepted first time",
  rework: "Under 10% reworked",
  process: "90% pass the spot-check",
  improve: "3 verified a quarter",
};

// Task 611 — 594's non-tickets are left out of SLA, On-time (when it counts tickets), escalation and the spot-check draw. The kinds come
// from ticket-kind.ts so a new kind shows up here too.
const kindList = TICKET_KINDS.map((k) => KIND_LABEL[k]);
export const NON_TICKET_TEXT = `tickets marked as not a ticket (${kindList.slice(0, -1).join(", ")} or ${kindList[kindList.length - 1]})`;

export const MEASURE_COPY: Readonly<Record<MeasureKey, MeasureCopy>> = {
  ontime: {
    counts: ONTIME_COUNTS_TICKETS ? "Work reaches Ready for QA (or a later step), or a ticket is closed, by the date we committed to." : "Work reaches Ready for QA (or a later step) by the date we committed to. Desk tickets are scored in SLA.",
    notCountedLabel: "Not held against us",
    notCounted: "The date moves because of a scope change or client delay, recorded before the original deadline.",
    example: "The client sends content a week late and we log it, so the new date is fair.",
    howPoints:
      "The target is 90% of the items due this quarter. Points are 30 × the on-time items ÷ the target, up to 30. For example, 16 on time out of 20 due: the target is 18.0, so 16 ÷ 18.0 gives 26.7 of 30.",
    dataUsed:
      `A task's due date and original due date (tasks.due_date, baseline_due_date) and approved deadline changes (deadline_changes). Delivery is the first move into a delivery status in its history (status_events): Ready for QA or any later step (Testing completed, For client approval, Ready to merge, Post-live QA, Closed, Done) for a task${ONTIME_COUNTS_TICKETS ? ", Closed for a ticket" : ""} (tasks.completed_on is a fallback). ${ONTIME_COUNTS_PROGRAMME_DELIVERABLES ? "Programme deliverables (Done) and the" : "Programme deliverables are not counted for now (their statuses are not kept up). The"} Phase 1 date for programme checklists (project_phases) counts once the kickoff is confirmed (projects.kickoff_confirmed_at); ${ONTIME_COUNTS_TICKETS ? "Desk tickets count at their SLA resolution deadline (inbox)." : "Desk tickets are not counted here, because SLA scores them."} Not counted: cancelled items${ONTIME_COUNTS_TICKETS ? `, ${NON_TICKET_TEXT}` : ""} and test projects.${ONTIME_COUNTS_TICKETS ? " December 2026 trial only: a ticket closed later than its last reply from us is judged at that last reply, because Team Performance was new." : ""}`,
  },
  sla: {
    counts: "We meet both the response time and the resolution time.",
    notCountedLabel: "Not held against us",
    notCounted: "Time spent waiting on the client, if we record it when it happens.",
    example: "A ticket is paused 2 days while we wait for the client's login details.",
    howPoints: "The target is 95% of the tickets closed this quarter. Points are 20 × the tickets within SLA ÷ the target, up to 20.",
    dataUsed:
      `For each Desk ticket: its created time, priority, status and first response time (inbox.created_at, priority, status, first_response_at, with resolved_at / updated_at as a fallback), hold reasons and reopen history (status_events), the days set for its priority when it was created (Settings › SLA deadlines, sla_policy_versions; sla_policies before that setting existed) and HR holidays (hr_holidays). ${SLA_CLOCK_TEXT} Not counted: deleted tickets, ${NON_TICKET_TEXT} and test customers. December 2026 trial only: a ticket closed later than its last reply from us is judged at that last reply, because Team Performance was new.`,
  },
  firstpass: {
    counts: "The client accepts the work without a major correction.",
    notCountedLabel: "Not held against us",
    notCounted: "Small wording or cosmetic tweaks that don't change the result.",
    example: "The client asks to change a button colour. It still counts as accepted first time.",
    howPoints:
      "The target is 90% of first submissions. Points are 20 × the work accepted first time (including minor tweaks) ÷ the target, up to 20. New requests aren't counted.",
    dataUsed:
      "The client's answer recorded when work leaves For client approval, first submission only (acceptance_reviews.submission_no = 1, outcome, recorded_at). Not counted: new requests, checklist rows and test projects.",
  },
  rework: {
    counts: "The client gave complete instructions, we did the task, and it came back because it wasn't done as instructed.",
    notCountedLabel: "Not held against us",
    notCounted: "The client forgot to mention something, changed their mind, or asked for something new.",
    example: "The client asked for 3 product pages and we built 2. Fixing it counts as rework.",
    howPoints:
      "Lower is better: up to 10% of the work submitted may come back. Points are 10 × the allowed number ÷ the reworked number, up to 10; nothing reworked earns 10. For example, 4 allowed and 5 reworked gives 8.0 of 10.",
    dataUsed:
      "Every recorded client answer (acceptance_reviews.outcome, return_reason). Only a major correction marked \"Not done as instructed\" counts as rework. Not counted: new requests, checklist rows and test projects.",
  },
  process: {
    counts: "The monthly spot-check finds required fields, reviews, checklists and documentation complete.",
    notCountedLabel: "Doesn't count",
    notCounted: "Work that's done but missing its checklist or documentation still fails.",
    example: "A StackShift I site was built but the agents pages don't populate for blog posts after the build.",
    howPoints:
      "The target is 90% of the sampled items passing. Points are 10 × the items that pass ÷ the target, up to 10. An item not reviewed by month close counts as a fail.",
    dataUsed:
      "The monthly spot-check sample and each item's result (spot_checks.month, drawn_at, due_on; spot_check_items.passed, reviewed_at). It counts in the quarter the sample was drawn.",
  },
  improve: {
    counts: "A change that is live, used in real work, documented, and shows a measurable benefit.",
    notCountedLabel: "Doesn't count",
    notCounted: "Ideas that weren't put in place, or documents no one uses.",
    example: "A new launch checklist that cuts go-live errors in half.",
    howPoints:
      "The target is 3 verified improvements a quarter. Points are 10 × the verified count ÷ 3, up to 10. An improvement counts in the quarter it's verified, by someone who didn't submit it.",
    dataUsed:
      "Improvements with status Verified and their verified date (improvements.status, verified_at). Not counted: test entries.",
  },
};
