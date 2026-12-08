import type { SupabaseClient } from "@supabase/supabase-js";
import { adminClient } from "@/lib/supabase/admin";
import { loadPermissions } from "@/lib/permissions/load";
import { can } from "@/lib/permissions/can";
import { manilaDate } from "./deadline";
import { viewerProjectFilter } from "./visibility";
import { describeEntities } from "./spot-check-describe";
import { isLocked, itemState, monthKey, quarterOf, reviewerBlock, shiftMonth, type ItemState, type ReviewerBlock, type SpotEntityType, type TemplateLine } from "./spot-check";
import { threadsHandledBy } from "./spot-check-handled";
import type { Database } from "@/types/database";

// Task 525 — the GET /api/performance/spot-checks payload. Rows are read with the CALLER's session (RLS: staff read), so a viewer without
// access gets nothing. R19: the item list holds only projects the viewer can open (+ hidden_count); total / reviewed / passing count the
// WHOLE sample and are the same for every viewer.

type ItemRow = Database["public"]["Tables"]["spot_check_items"]["Row"];

export type SpotCheckItemView = {
  id: string; entity_type: SpotEntityType; entity_id: string; display_id: string | null; title: string; work_type: string;
  project: string | null; href: string | null; can_mark: boolean; blocked_reason: ReviewerBlock | null;
  lines: { key: string; label: string; required: boolean; result: "pass" | "fail" | null; auto: boolean; auto_reason: string | null }[];
  note: string | null; result: ItemState;
};

export type SpotCheckView = {
  month: string; source_month: string; quarter: string | null; drawn: boolean; drawn_on: string | null; due_on: string | null; locked: boolean;
  total: number; reviewed: number; passing: number; hidden_count: number; items: SpotCheckItemView[];
  // Task 527 — can THIS viewer mark spot-checks at all (reviewerBlock without the project rule); false for developers and when the key is off.
  can_review: boolean;
};

export async function loadSpotCheckView(client: SupabaseClient<Database>, userId: string, role: string, month: string, now: Date = new Date()): Promise<SpotCheckView> {
  const source = shiftMonth(month, -1);
  const keyGranted = can(await loadPermissions(role), "performance.spot_check") !== "none";
  const canReview = reviewerBlock(role, false, keyGranted) === null;
  const empty: SpotCheckView = { month, source_month: source, quarter: null, drawn: false, drawn_on: null, due_on: null, locked: false, total: 0, reviewed: 0, passing: 0, hidden_count: 0, items: [], can_review: canReview };
  const { data: check, error } = await client.from("spot_checks").select("month, drawn_at, due_on").eq("month", monthKey(source)).maybeSingle();
  if (error) throw new Error(`spot_checks: ${error.message}`);
  if (!check) return empty;

  const rows: ItemRow[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error: e } = await client.from("spot_check_items").select("*").eq("month", check.month).order("id").range(from, from + 999);
    if (e) throw new Error(`spot_check_items: ${e.message}`);
    rows.push(...(data ?? []));
    if ((data?.length ?? 0) < 1000) break;
  }
  const filter = await viewerProjectFilter(userId, role);
  const visible = rows.filter((r) => filter === null || r.project_id === null || filter.has(r.project_id));
  const locked = isLocked(manilaDate(now.toISOString()), check.due_on);

  const mine = new Set<string>();
  const projectIds = [...new Set(visible.map((r) => r.project_id).filter((x): x is string => !!x))];
  for (let i = 0; i < projectIds.length; i += 150) {
    const { data } = await adminClient.from("project_members").select("project_id").eq("user_id", userId).in("project_id", projectIds.slice(i, i + 150));
    for (const m of data ?? []) mine.add(m.project_id);
  }
  // Task 581 — Desk threads this viewer wrote on (own_ticket). A failed read blocks every Desk item for them (fail closed).
  const inboxIds = visible.filter((r) => r.entity_type === "inbox").map((r) => r.entity_id);
  const handled = await threadsHandledBy(userId, inboxIds).catch((e) => {
    console.error("[spot-check-view] handled-thread read failed, Desk items blocked:", e instanceof Error ? e.message : e);
    return new Set(inboxIds);
  });
  const described = await describeEntities(visible);

  const items: SpotCheckItemView[] = visible.map((r) => {
    const lines = (r.lines as TemplateLine[]) ?? [];
    const results = (r.results as Record<string, "pass" | "fail">) ?? {};
    const auto = (r.auto as Record<string, string>) ?? {};
    const block = reviewerBlock(role, !!r.project_id && mine.has(r.project_id), keyGranted, r.entity_type === "inbox" && handled.has(r.entity_id));
    const d = described.get(`${r.entity_type}:${r.entity_id}`);
    return {
      id: r.id, entity_type: r.entity_type, entity_id: r.entity_id, display_id: d?.display_id ?? null, title: d?.title ?? "", work_type: r.work_type,
      project: d?.project ?? null, href: d?.href ?? null, can_mark: block === null && !locked, blocked_reason: block,
      lines: lines.map((l) => ({ key: l.key, label: l.label, required: l.required, result: results[l.key] ?? null, auto: l.key in auto, auto_reason: auto[l.key] ?? null })),
      note: r.note, result: itemState(r.passed),
    };
  });

  return {
    month, source_month: source, quarter: quarterOf(check.drawn_at), drawn: true, drawn_on: manilaDate(check.drawn_at), due_on: check.due_on, locked,
    total: rows.length, reviewed: rows.filter((r) => r.passed !== null).length, passing: rows.filter((r) => r.passed === true).length,
    hidden_count: rows.length - visible.length, items, can_review: canReview,
  };
}
