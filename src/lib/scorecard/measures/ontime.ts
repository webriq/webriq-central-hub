import { scopeQuarterOf } from "../project-scope";
import { adminClient } from "@/lib/supabase/admin";
import { loadTestScope, notInList } from "@/lib/test-data";
import { manilaDate } from "../deadline";
import { deliveryOf, itemsFromTree, ONTIME_COUNTS_PROGRAMME_DELIVERABLES, ONTIME_COUNTS_TICKETS, judgeOnTime, r8Actionable, r8Flags, type StatusEventLite, type TreeRow } from "../ontime";
import { fetchAll, fetchByIds, guardUnavailable } from "../paginate";
import {
  checklistHref, committedWithException, inboxHref, loadDeadlineChanges, loadProjects, loadStatusEvents, projectHref, taskHref, type ProjectInfo,
} from "./data";
import { TRIAL_RESOLUTION_NOTE } from "../trial-resolution";
import { ontimeVerdictWith, overrideNote } from "../ticket-override";
import { loadTicketFacts, type TicketFacts } from "./inbox-facts";
import type { AttentionCandidate, MeasureItem, MeasurePeriod, MeasureResult } from "./types";

// Task 519 — on-time measure (D1, D2, R5, R6, R8, R17, O2). Items: lowest-dated-level tasks, the Phase 1 checklist tasks (due on
// Phase 1's committed date), programme deliverables of confirmed programmes, and Desk Inbox tickets (committed = resolution deadline).
// Excluded: cancelled rows, test data, programmes whose kickoff is not confirmed (they go to needs-attention).
// An item is in the period of its COMMITTED date; it counts once delivered or once that date has passed (O2).

type TaskRow = {
  id: string; project_id: string; parent_task_id: string | null; title: string; status: string; kind: "task" | "checklist";
  due_date: string | null; baseline_due_date: string | null; display_id: string | null; completed_on: string | null; updated_at: string; created_at: string | null;
};

const NO_HISTORY = "no event history";
const inPeriod = (d: string | null, p: MeasurePeriod) => d != null && d >= p.start && d <= p.end;

export async function loadOnTime(period: MeasurePeriod, now: Date = new Date(), sharedFacts?: Promise<TicketFacts[]>): Promise<MeasureResult> {
  return guardUnavailable(async () => {
    const asOf = manilaDate(now.toISOString());
    const scope = await loadTestScope();
    const projects = await loadProjects({ quarter: scopeQuarterOf(period.end) }); // task 597: only the projects that count this quarter
    const items: MeasureItem[] = [];
    const attention: AttentionCandidate[] = [];
    const add = (i: MeasureItem) => items.push(i);

    // ── tasks (R17) and checklist rows ──────────────────────────────────────────────────────────────────────────────
    // NOT excludingChecklist(): that helper is for listings; checklist tasks are on-time items here (D1).
    const all = await fetchAll<TaskRow>("tasks", (from, to) =>
      adminClient
        .from("tasks")
        .select("id, project_id, parent_task_id, title, status, kind, due_date, baseline_due_date, display_id, completed_on, updated_at, created_at")
        .not("project_id", "in", notInList(scope.projectIds))
        .order("id")
        .range(from, to),
    );
    const live = all.filter((t) => t.status !== "cancelled" && projects.has(t.project_id));
    const plain = live.filter((t) => t.kind === "task");
    const dateOf = (t: TaskRow) => t.baseline_due_date ?? t.due_date;
    const tree: TreeRow[] = plain.map((t) => ({ id: t.id, parent_task_id: t.parent_task_id, due_date: dateOf(t) }));
    const byId = new Map(plain.map((t) => [t.id, t]));

    for (const id of r8Flags(tree)) {
      const t = byId.get(id)!;
      if (!r8Actionable(t, period.start)) continue; // task 590: only open work created in the scored period (rolling window: change this argument)
      const p = projects.get(t.project_id);
      attention.push({ type: "task", kind: "r8_flag", id: t.id, display_id: t.display_id, title: t.title, project: p?.name ?? null, project_id: t.project_id, due: null, href: taskHref(p, t.display_id) });
    }

    // Candidates whose committed date can fall in the period: baseline ≤ end and max(baseline, due) ≥ start.
    const candidates = itemsFromTree(tree).map((id) => byId.get(id)!).filter((t) => {
      const base = dateOf(t)!;
      const latest = t.due_date && t.due_date > base ? t.due_date : base;
      return base <= period.end && latest >= period.start;
    });
    const taskChanges = await loadDeadlineChanges("task", candidates.map((t) => t.id));
    const taskEvents = await loadStatusEvents("task", candidates.map((t) => t.id));
    for (const t of candidates) {
      const { committed, exception_id } = committedWithException(dateOf(t), taskChanges.get(t.id));
      if (!inPeriod(committed, period)) continue;
      const { at: delivered, noHistory } = deliveryOf(taskEvents.get(t.id) ?? [], "task_qa", { status: t.status, completedAt: t.completed_on, updatedAt: t.updated_at });
      const verdict = judgeOnTime(committed, delivered, asOf);
      if (verdict !== "good" && verdict !== "late") continue;
      const p = projects.get(t.project_id);
      add({ type: "task", id: t.id, display_id: t.display_id, title: t.title, project: p?.name ?? null, project_id: t.project_id, committed, done: delivered ? manilaDate(delivered) : null, outcome: verdict, outcome_note: noHistory ? NO_HISTORY : null, exception_id, href: taskHref(p, t.display_id) });
    }

    // ── programme: kickoff status, checklist tasks, deliverables ────────────────────────────────────────────────────
    const deliverables = await fetchAll<{ id: string; project_id: string; name: string; baseline_due_date: string | null; due_date: string | null; status: string; completed_at: string | null; updated_at: string }>("project_deliverables", (from, to) =>
      adminClient.from("project_deliverables").select("id, project_id, name, baseline_due_date, due_date, status, completed_at, updated_at")
        .eq("source", "programme").not("project_id", "in", notInList(scope.projectIds)).order("id").range(from, to),
    );
    const checklist = live.filter((t) => t.kind === "checklist");
    const programmeProjects = new Set([...deliverables.map((d) => d.project_id), ...checklist.map((c) => c.project_id)]);
    for (const pid of programmeProjects) {
      const p = projects.get(pid);
      if (p && !p.kickoff_confirmed_at) {
        attention.push({ type: "deliverable", kind: "kickoff_unconfirmed", id: pid, display_id: p.display_id, title: `${p.name}: programme kickoff not confirmed`, project: p.name, project_id: pid, due: null, href: projectHref(p) });
      }
    }
    const confirmed = (pid: string): ProjectInfo | undefined => {
      const p = projects.get(pid);
      return p?.kickoff_confirmed_at ? p : undefined;
    };

    // Task 593: deliverables are left out of On-time while ONTIME_COUNTS_PROGRAMME_DELIVERABLES is false (kickoff attention rows above stay).
    const liveDeliverables = ONTIME_COUNTS_PROGRAMME_DELIVERABLES ? deliverables.filter((d) => confirmed(d.project_id) && d.baseline_due_date) : [];
    const delChanges = await loadDeadlineChanges("project_deliverable", liveDeliverables.map((d) => d.id));
    const delEvents = await loadStatusEvents("project_deliverable", liveDeliverables.map((d) => d.id));
    for (const d of liveDeliverables) {
      const { committed, exception_id } = committedWithException(d.baseline_due_date, delChanges.get(d.id));
      if (!inPeriod(committed, period)) continue;
      const { at: delivered, noHistory } = deliveryOf(delEvents.get(d.id) ?? [], "deliverable", { status: d.status, completedAt: d.completed_at, updatedAt: d.updated_at });
      const verdict = judgeOnTime(committed, delivered, asOf);
      if (verdict !== "good" && verdict !== "late") continue;
      const p = projects.get(d.project_id);
      add({ type: "deliverable", id: d.id, display_id: null, title: d.name, project: p?.name ?? null, project_id: d.project_id, committed, done: delivered ? manilaDate(delivered) : null, outcome: verdict, outcome_note: noHistory ? NO_HISTORY : null, exception_id, href: projectHref(p) });
    }

    const liveChecklist = checklist.filter((c) => confirmed(c.project_id));
    const checklistProjects = [...new Set(liveChecklist.map((c) => c.project_id))];
    const phases = await fetchByIds<{ id: string; project_id: string; baseline_due_date: string | null }>("project_phases", checklistProjects, (chunk, from, to) =>
      adminClient.from("project_phases").select("id, project_id, baseline_due_date").eq("phase_number", 1).in("project_id", chunk).order("id").range(from, to),
    );
    const phaseOf = new Map(phases.map((ph) => [ph.project_id, ph]));
    const phaseChanges = await loadDeadlineChanges("project_phase", phases.map((ph) => ph.id));
    const checkEvents = await loadStatusEvents("task", liveChecklist.map((c) => c.id));
    for (const c of liveChecklist) {
      const ph = phaseOf.get(c.project_id);
      if (!ph?.baseline_due_date) continue;
      const { committed, exception_id } = committedWithException(ph.baseline_due_date, phaseChanges.get(ph.id));
      if (!inPeriod(committed, period)) continue;
      const { at: delivered, noHistory } = deliveryOf(checkEvents.get(c.id) ?? [], "task_qa", { status: c.status, completedAt: c.completed_on, updatedAt: c.updated_at });
      const verdict = judgeOnTime(committed, delivered, asOf);
      if (verdict !== "good" && verdict !== "late") continue;
      const p = projects.get(c.project_id);
      add({ type: "task", id: c.id, display_id: c.display_id, title: c.title, project: p?.name ?? null, project_id: c.project_id, committed, done: delivered ? manilaDate(delivered) : null, outcome: verdict, outcome_note: noHistory ? `Phase 1 checklist; ${NO_HISTORY}` : "Phase 1 checklist", exception_id, href: checklistHref(p) });
    }

    // ── Desk Inbox tickets (D2): committed = the resolution deadline as it stands at the first close ──────────────────
    const nowMs = now.getTime();
    // Task 602: tickets are left out of On-time while ONTIME_COUNTS_TICKETS is false (SLA reads the shared facts itself).
    for (const t of ONTIME_COUNTS_TICKETS ? await (sharedFacts ?? loadTicketFacts(period, now)) : []) {
      const committed = manilaDate(t.firstCloseDeadline);
      if (!inPeriod(committed, period)) continue;
      const due = Date.parse(t.firstCloseDeadline);
      const verdict = ontimeVerdictWith(t.firstClose ? (Date.parse(t.firstClose) <= due ? "good" : "late") : nowMs > due ? "late" : "pending", t.override); // task 601: an admin override counts it on time
      if (verdict === "pending") continue;
      add({ type: "ticket", id: t.id, display_id: t.ticket_id, title: t.subject, project: null, project_id: null, committed, done: t.firstClose ? manilaDate(t.firstClose) : null, outcome: verdict, outcome_note: [t.override ? overrideNote(t.override) : null, t.noHistory ? NO_HISTORY : null, t.trialResolution ? TRIAL_RESOLUTION_NOTE : null].filter(Boolean).join("; ") || null, exception_id: null, href: inboxHref(t.id), override: t.override });
    }

    const good = items.filter((i) => i.outcome === "good").length;
    return { good, total: items.length, items, attention };
  });
}

export type { StatusEventLite };
