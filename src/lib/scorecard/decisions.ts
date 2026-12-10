import { adminClient } from "@/lib/supabase/admin";
import { fetchAll, fetchByIds, guardUnavailable } from "./paginate";
import { loadProjects } from "./measures/data";
import { loadMissingOutcomes } from "./measures/missing-outcomes";
import { chainsByEntity, deadlineInForce, entityKey, loggedBeforeDeadline, type ChainRow } from "./exceptions-inforce";
import { manilaDate } from "./deadline";
import type { MeasurePeriod } from "./measures/types";
import { loadPageScope } from "./page-scope-data";
import { PAGE_NO_LIST, scopeQuarterOf, splitByScope, type PageScope } from "./project-scope";

// Task 519 / 579 — the overview's `decisions` block (all team-wide, identical for every viewer, R19). Each field is null only when its source
// is missing (a migration not applied): the page then says "Not available yet", never 0.
export type Decisions = {
  /** Undecided changes that can be decided now: decision null AND a reason set. */
  exceptions_pending: number | null;
  /** Undecided changes with no reason yet (decision null, reason null): the PM must add a reason first. */
  exceptions_awaiting_reason: number | null;
  exceptions_late: number | null;
  outcomes_missing: number | null;
  /** Task 579: of those, exits from client approval in the last 7 days ("left client approval this week"). */
  outcomes_missing_week: number | null;
  /** The latest draw; "none" = the table exists but nothing is drawn yet (the first draw is Jan 1); null = not available (migration 229 missing). */
  spot_check: { month: string; reviewed: number; total: number; due_on: string } | "none" | null;
  improvements: { verified: number; live: number } | null;
  /** Task 612 — undecided deadline changes / missing outcomes left out because their project doesn't count this period (a count only). */
  exceptions_outside: number | null;
  outcomes_outside: number | null;
};

const EMPTY: Decisions = { exceptions_pending: null, exceptions_awaiting_reason: null, exceptions_late: null, outcomes_missing: null, outcomes_missing_week: null, spot_check: null, improvements: null, exceptions_outside: null, outcomes_outside: null };

type RawChange = ChainRow & { id: number };
type EntityTable = "tasks" | "tickets" | "project_phases" | "project_deliverables";
type Lookup = { type: string; table: EntityTable };
const LOOKUPS: Lookup[] = [{ type: "task", table: "tasks" }, { type: "ticket", table: "tickets" }, { type: "project_phase", table: "project_phases" }, { type: "project_deliverable", table: "project_deliverables" }];

type RowLookup = { id: string; project_id: string | null; baseline_due_date: string | null };

/** Undecided deadline changes (baseline_correction rows are audit only) on entities outside the test scope, split by whether a reason is set,
 *  plus how many of the decidable ones had their reason logged AFTER the deadline in force (rule B; same helpers as the exceptions route). */
async function exceptionCounts(page: PageScope): Promise<{ pending: number; awaiting: number; late: number; outside: number } | null> {
  const r = await guardUnavailable(async () => {
    const rows = await fetchAll<RawChange>("deadline_changes", (from, to) =>
      adminClient.from("deadline_changes").select("id, entity_type, entity_id, reason, decision, reason_set_at, recorded_at, new_date").is("decision", null)
        .or("reason.is.null,reason.neq.baseline_correction").order("id").range(from, to) as never,
    );
    if (rows.length === 0) return { pending: 0, awaiting: 0, late: 0, outside: 0 };
    const projects = await loadProjects();
    const entity = new Map<string, RowLookup>();
    for (const { type, table } of LOOKUPS) {
      const ids = [...new Set(rows.filter((x) => x.entity_type === type).map((x) => x.entity_id))];
      const found = await fetchByIds<RowLookup>(table, ids, (chunk, from, to) =>
        // table names are fixed above; the typed client cannot take a dynamic name
        (adminClient as unknown as { from: (t: string) => { select: (c: string) => { in: (c: string, v: string[]) => { range: (a: number, b: number) => PromiseLike<{ data: RowLookup[] | null; error: { code?: string; message: string } | null }> } } } })
          .from(table).select("id, project_id, baseline_due_date").in("id", chunk).range(from, to),
      );
      for (const f of found) entity.set(`${type}:${f.id}`, f);
    }
    const pidOf = (x: RawChange) => entity.get(`${x.entity_type}:${x.entity_id}`)?.project_id ?? null;
    const notTest = rows.filter((x) => {
      const pid = pidOf(x);
      return pid != null && projects.has(pid);
    });
    // Task 612 — only projects that count this period (no list = all); test projects are already out of `projects`.
    const { kept: inScope, outside } = splitByScope(notTest, (x) => ({ kind: "project", projectId: pidOf(x) }), page);
    const decidable = inScope.filter((x) => x.reason != null);

    let late = 0;
    if (decidable.length > 0) {
      const entityIds = [...new Set(decidable.map((x) => x.entity_id))];
      const chains = chainsByEntity(await fetchByIds<ChainRow>("deadline_changes", entityIds, (chunk, from, to) =>
        adminClient.from("deadline_changes").select("id, entity_type, entity_id, reason, decision, reason_set_at, recorded_at, new_date").in("entity_id", chunk).order("id").range(from, to) as never));
      for (const x of decidable) {
        const baseline = entity.get(`${x.entity_type}:${x.entity_id}`)?.baseline_due_date ?? null;
        const inForce = deadlineInForce(baseline, chains.get(entityKey(x.entity_type, x.entity_id)), x);
        if (loggedBeforeDeadline(x.reason_set_at, inForce) === false) late++;
      }
    }
    return { pending: decidable.length, awaiting: inScope.length - decidable.length, late, outside };
  });
  return "pending" in r ? r : null;
}

const DAY_MS = 86_400_000;

/** Client outcomes still to record, and how many of those exits happened in the last 7 days. null when status_events / acceptance_reviews are missing. */
async function outcomeCounts(now: Date, page: PageScope): Promise<{ total: number; week: number; outside: number } | null> {
  const r = await guardUnavailable(async () => {
    const { kept: all, outside } = splitByScope(await loadMissingOutcomes(), (o) => ({ kind: "project", projectId: o.project_id }), page);
    const since = now.getTime() - 7 * DAY_MS;
    return { total: all.length, week: all.filter((o) => Date.parse(o.moved_at) >= since).length, outside };
  });
  return "total" in r ? r : null;
}

/** The latest spot-check draw not after today: items reviewed of items drawn, and when review closes. null when none is drawn yet or 229 is missing. */
async function spotCheckNow(now: Date): Promise<Decisions["spot_check"]> {
  const r = await guardUnavailable(async () => {
    const today = manilaDate(now.toISOString());
    const draws = await fetchAll<{ month: string; due_on: string; drawn_at: string }>("spot_checks", (from, to) =>
      adminClient.from("spot_checks").select("month, due_on, drawn_at").order("month", { ascending: false }).range(from, to));
    const latest = draws.find((d) => manilaDate(d.drawn_at) <= today);
    if (!latest) return "none" as const;
    const items = await fetchAll<{ id: string; reviewed_at: string | null }>("spot_check_items", (from, to) =>
      adminClient.from("spot_check_items").select("id, reviewed_at").eq("month", latest.month).order("id").range(from, to));
    return { month: latest.month, reviewed: items.filter((i) => i.reviewed_at).length, total: items.length, due_on: latest.due_on };
  });
  if (r === "none") return "none";
  return typeof r === "object" && r !== null && "month" in r ? r : null;
}

/** Verified improvements inside the period, and improvements that are live but not yet verified. Test rows are excluded for everyone. */
async function improvementCounts(period: MeasurePeriod | null): Promise<Decisions["improvements"]> {
  const r = await guardUnavailable(async () => {
    const rows = await fetchAll<{ id: string; status: string; verified_at: string | null }>("improvements", (from, to) =>
      adminClient.from("improvements").select("id, status, verified_at").eq("is_test", false).in("status", ["live", "verified"]).order("id").range(from, to));
    const live = rows.filter((x) => x.status === "live").length;
    const verified = period
      ? rows.filter((x) => x.status === "verified" && x.verified_at && manilaDate(x.verified_at) >= period.start && manilaDate(x.verified_at) <= period.end).length
      : 0;
    return { verified, live };
  });
  return "verified" in r ? r : null;
}

export async function loadDecisions(period: MeasurePeriod | null = null, now: Date = new Date()): Promise<Decisions> {
  // Task 612 — the counts follow the card's period list, like the score (the escalation run never reads these).
  const page = period ? await loadPageScope(scopeQuarterOf(period.end)).catch(() => PAGE_NO_LIST) : PAGE_NO_LIST;
  const [c, o, spot, imp] = await Promise.all([exceptionCounts(page), outcomeCounts(now, page), spotCheckNow(now), improvementCounts(period)]);
  return {
    ...EMPTY,
    exceptions_pending: c?.pending ?? null,
    exceptions_awaiting_reason: c?.awaiting ?? null,
    exceptions_late: c?.late ?? null,
    outcomes_missing: o?.total ?? null,
    outcomes_missing_week: o?.week ?? null,
    spot_check: spot,
    improvements: imp,
    exceptions_outside: c?.outside ?? null,
    outcomes_outside: o?.outside ?? null,
  };
}
