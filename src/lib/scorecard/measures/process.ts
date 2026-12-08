import { adminClient } from "@/lib/supabase/admin";
import { manilaDate } from "../deadline";
import { fetchAll, guardUnavailable } from "../paginate";
import { describeEntities } from "../spot-check-describe";
import { isLocked, scoreOutcome, type SpotEntityType } from "../spot-check";
import type { MeasureItem, MeasurePeriod, MeasureResult } from "./types";

// Task 525 — process-compliance measure (D6, R7, R20). A check counts in the quarter it was DRAWN in (Manila date of spot_checks.drawn_at
// inside the period). good = items that passed, total = items counted. An item that failed counts; an unreviewed item counts as a fail once
// its check is locked (Manila today > due_on, R7) and is pending, left out of both, before that. Nothing drawn in the period = nothing due.
// Table missing (migration 229 not applied) → { unavailable }.

const TYPE: Record<SpotEntityType, MeasureItem["type"]> = { task: "task", project_deliverable: "deliverable", inbox: "ticket" };

export async function loadProcess(period: MeasurePeriod, now: Date = new Date()): Promise<MeasureResult> {
  return guardUnavailable(async () => {
    const asOf = manilaDate(now.toISOString());
    const checks = await fetchAll<{ month: string; drawn_at: string; due_on: string }>("spot_checks", (from, to) =>
      adminClient.from("spot_checks").select("month, drawn_at, due_on").order("month").range(from, to));
    const mine = checks.filter((c) => manilaDate(c.drawn_at) >= period.start && manilaDate(c.drawn_at) <= period.end);
    if (mine.length === 0) return { good: 0, total: 0, items: [], attention: [] };
    const dueOf = new Map(mine.map((c) => [c.month, c.due_on]));

    const rows = await fetchAll<{ id: string; month: string; entity_type: SpotEntityType; entity_id: string; project_id: string | null; passed: boolean | null; reviewed_at: string | null }>(
      "spot_check_items", (from, to) =>
        adminClient.from("spot_check_items").select("id, month, entity_type, entity_id, project_id, passed, reviewed_at")
          .in("month", mine.map((c) => c.month)).order("id").range(from, to));

    const counted = rows
      .flatMap((r) => {
        const outcome = scoreOutcome(r.passed, isLocked(asOf, dueOf.get(r.month)!));
        return outcome === "pending" ? [] : [{ r, outcome }];
      });
    const described = await describeEntities(counted.map((x) => x.r));
    const items: MeasureItem[] = counted.map(({ r, outcome }) => {
      const d = described.get(`${r.entity_type}:${r.entity_id}`);
      return {
        type: TYPE[r.entity_type], id: r.entity_id, display_id: d?.display_id ?? null, title: d?.title ?? "", project: d?.project ?? null, project_id: r.project_id,
        committed: null, done: r.reviewed_at ? manilaDate(r.reviewed_at) : null, outcome,
        outcome_note: outcome === "good" ? null : r.passed === false ? "Failed the spot-check" : "Not reviewed by the due date",
        exception_id: null, href: d?.href ?? null,
      };
    });
    return { good: items.filter((i) => i.outcome === "good").length, total: items.length, items, attention: [] };
  });
}
