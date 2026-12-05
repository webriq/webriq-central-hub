import { createClient } from "@/lib/supabase/server";
import { hasPermission } from "@/lib/permissions/can";
import { loadPermissions } from "@/lib/permissions/load";
import { adminClient } from "@/lib/supabase/admin";
import { isRoleGatedByMembership, canManageProjectMembers, canSetProjectOwner } from "@/lib/programme/membership-rules";
import { getDeveloperAccessibleProjectIds } from "../../projects-old/_project-access";
import { DEFAULT_PROGRAMME_DAYS, legacyClassificationValues, normalizeClassification, normalizeClassifications, type Classification } from "@/config/customer-phases";
import { asDisplayDay, currentDisplayDay, displayDayToYmd } from "@/lib/programme/calendar";
import { RECENT_SORT, RECENT_FETCH_PAGE, loadViewStats, sortByRecentAccess } from "../_shared/_recent-sort";
import type { OnboardingProjectListItem } from "./_onboarding-list";
import { effectiveProjectRole, getSettingsViewer, loadTestScope } from "@/lib/test-data";

// Server-only paginated/filtered/sorted query for the Portfolio Tracker list page (task 263).
// Mirrors src/app/(hub)/projects/page.tsx's searchParams -> Supabase query pattern. Deliberately
// separate from GET /api/onboarding/projects (untouched — shared by pm-dashboard.tsx and
// marketing-dashboard.tsx for unrelated summary widgets, see the task doc's Out of Scope).

// projects.onboarding_status values the Status filter can select (plus "on_hold" / "archived", from projects.status).
const PROGRAMME_STATUSES = ["draft", "scheduled", "in_progress", "completed"] as const;

export type OnboardingListParams = {
  search: string;
  statusValues: string[] | null; // null = all (unfiltered), [] = explicitly none
  // Task 361 — the active classification tab. Single and required: the tab strip replaced the
  // old multi-select Classification filter, so there is no "all classifications" state.
  classification: Classification;
  sort: string;
  page: number;
  pageSize: number;
};

export type OnboardingPaginationMeta = { page: number; pageSize: number; total: number };

const SORT_MAP: Record<string, { column: "created_at" | "name" | "target_handover_at"; ascending: boolean; nullsFirst: boolean }> = {
  newest: { column: "created_at", ascending: false, nullsFirst: false },
  oldest: { column: "created_at", ascending: true, nullsFirst: false },
  name_asc: { column: "name", ascending: true, nullsFirst: false },
  name_desc: { column: "name", ascending: false, nullsFirst: false },
  due_soonest: { column: "target_handover_at", ascending: true, nullsFirst: false },
};

const ZERO_ROWS_ID = "00000000-0000-0000-0000-000000000000";

export async function loadOnboardingProjectsList(
  userId: string,
  role: string | null,
  params: OnboardingListParams
): Promise<{ projects: OnboardingProjectListItem[]; paginationMeta: OnboardingPaginationMeta; canCreate: boolean }> {
  const supabase = await createClient();
  const sortSpec = SORT_MAP[params.sort] ?? SORT_MAP.newest;
  const from = (params.page - 1) * params.pageSize;
  const to = from + params.pageSize - 1;

  // Task 153: marketing only sees projects they're a member of; a project with zero
  // project_members rows is unrestricted (backward compatibility for already in-progress
  // projects that predate this feature) — mirrors GET /api/onboarding/projects exactly.
  // pm was exempted from this gate entirely in task 291 (isRoleGatedByMembership no longer
  // includes "pm") — full unrestricted access, matching admin/super_admin.
  // project_members is small (bounded by onboarding project count x ~1-3 members each), unlike
  // the tasks/issues tables this task's fixes target, so an unscoped read here isn't the kind of
  // full-table fetch this task eliminates elsewhere — the untouched GET route has this same
  // characteristic today.
  // Task 476 — a Test User has full access to every test project (D4): test projects bypass the
  // membership gates below, and row permissions use the effective role. RLS already hides test
  // projects from everyone else.
  const viewer = await getSettingsViewer(userId);
  const [rolePerms, pmPerms] = await Promise.all([loadPermissions(role), loadPermissions("pm")]);
  const testProjectIds = new Set(viewer.isTestUser ? (await loadTestScope()).projectIds : []);

  let excludedProjectIds: string[] = [];
  if (isRoleGatedByMembership(role)) {
    const { data: memberRows } = await supabase.from("project_members").select("project_id, user_id");
    const projectsWithMembers = new Set((memberRows ?? []).map((r) => r.project_id));
    const myMemberProjectIds = new Set((memberRows ?? []).filter((r) => r.user_id === userId).map((r) => r.project_id));
    excludedProjectIds = [...projectsWithMembers].filter((id) => !myMemberProjectIds.has(id) && !testProjectIds.has(id));
  }

  // Task 284 — developer: strict allow-list (member OR assigned task), not an exclusion list.
  // No "zero members = unrestricted" carve-out like the gated-role branch above, since the
  // member∪assigned-task union already covers both routes into a project for a developer —
  // mirrors isProjectVisibleToCurrentUser()'s per-project gate at the detail route.
  let allowedProjectIds: string[] | null = null;
  if (role === "developer") {
    allowedProjectIds = [...(await getDeveloperAccessibleProjectIds(userId)), ...testProjectIds];
  }

  let query = supabase
    .from("projects")
    .select(
      `
      id,
      project_id,
      name,
      customer_id,
      programme_started_at,
      programme_duration_days,
      scheduled_onboarding_start_at,
      customer_product_id,
      created_at,
      created_by,
      onboarding_status,
      status,
      target_handover_at,
      customers(company_name),
      customer_products!inner(classification, classifications)
    `,
      { count: "exact" }
    )
    .gte("created_at", "2026-07-06T00:00:00Z")
    .neq("status", "deleted")
    .not("customer_product_id", "is", null)
    // Task 361 — tab membership: the linked customer_products row's multi-select array OR its
    // primary column. A union, not a fallback, because live data has three row shapes: intake/
    // import/order-convert rows write both; pre-task-157 rows have an empty array and only the
    // column; and PATCH .../classification (task 268) updates only the column (kept in sync as of
    // this task, but rows edited before it still exist). `!inner` makes this a join filter, so a
    // row with neither value set — legacy/Zoho import noise, task 272 — drops out by construction.
    // That replaces an unbounded `.is("classification", null)` exclusion lookup that had the
    // >1000-row truncation shape CLAUDE.md flags. Both columns are selected: the classification
    // modal edits the array, and the referencedTable filter works regardless of the select list
    // (verified against the live DB).
    // Task 504 — also match the tab's legacy stored value(s) ("Discrete Development" for FlowForge)
    // until migration 192 renames them.
    .or(
      [params.classification, ...legacyClassificationValues(params.classification)]
        .map((v) => `classification.eq."${v}",classifications.cs.{"${v}"}`)
        .join(","),
      { referencedTable: "customer_products" }
    );

  // Task 468 — projects merged into another are archived and hidden from the v2 listing (needs migration 180).
  query = query.filter("merged_into_project_id", "is", null);
  if (params.statusValues === null) {
    // Task 501 — archived projects are out of the working set: hidden unless "Archived" is selected.
    query = query.neq("status", "archived");
  } else {
    // Mirrors the card's display status: an on-hold or archived project (projects.status) shows that
    // status and never matches its onboarding_status. Values are whitelisted — they're interpolated
    // into .or() below (a second .or() call appends its own `or=` param, which PostgREST ANDs with
    // the search one).
    const programmeStatuses = params.statusValues.filter((v) => (PROGRAMME_STATUSES as readonly string[]).includes(v));
    const clauses = [
      ...(params.statusValues.includes("on_hold") ? ["status.eq.on_hold"] : []),
      ...(params.statusValues.includes("archived") ? ["status.eq.archived"] : []),
      ...(programmeStatuses.length > 0
        ? [`and(status.not.in.(on_hold,archived),onboarding_status.in.(${programmeStatuses.join(",")}))`]
        : []),
    ];
    query = clauses.length > 0 ? query.or(clauses.join(",")) : query.eq("id", ZERO_ROWS_ID);
  }
  if (params.search) {
    const { data: matchedCustomers } = await supabase
      .from("customers")
      .select("customer_id")
      .ilike("company_name", `%${params.search}%`);
    const customerIds = (matchedCustomers ?? []).map((c) => c.customer_id);
    const customerIdFilter = customerIds.length > 0 ? `,customer_id.in.(${customerIds.join(",")})` : "";
    query = query.or(`name.ilike.%${params.search}%,project_id.ilike.%${params.search}%${customerIdFilter}`);
  }
  if (excludedProjectIds.length > 0) {
    query = query.not("id", "in", `(${excludedProjectIds.join(",")})`);
  }
  if (allowedProjectIds !== null) {
    query = allowedProjectIds.length > 0
      ? query.in("id", allowedProjectIds)
      : query.eq("id", ZERO_ROWS_ID);
  }

  let projectRows: NonNullable<Awaited<ReturnType<typeof query.range>>["data"]>;
  let total: number;
  if (params.sort === RECENT_SORT) {
    // Task 416 — pull every matching row (the classification tab + filters bound this to the
    // hundreds), order by the caller's last access, then slice the requested page. created_at/id
    // is the stable base order so the paged fetch can't skip or repeat rows.
    const ordered = query.order("created_at", { ascending: false }).order("id");
    const all: typeof projectRows = [];
    for (let offset = 0; ; offset += RECENT_FETCH_PAGE) {
      const { data } = await ordered.range(offset, offset + RECENT_FETCH_PAGE - 1);
      all.push(...(data ?? []));
      if ((data?.length ?? 0) < RECENT_FETCH_PAGE) break;
    }
    const views = await loadViewStats(supabase, userId);
    sortByRecentAccess(all, views);
    projectRows = all.slice(from, to + 1);
    total = all.length;
  } else {
    const { data: rows, count } = await query
      .order(sortSpec.column, { ascending: sortSpec.ascending, nullsFirst: sortSpec.nullsFirst })
      .range(from, to);
    projectRows = rows ?? [];
    total = count ?? 0;
  }
  const projectIds = projectRows.map((p) => p.id);

  // Active-phase display info — scoped to this page's project IDs only (bounded to pageSize),
  // unlike GET /api/onboarding/projects, which runs this for every matched row today.
  const activePhaseByProject = new Map<string, number>();
  const activePhaseNameByProject = new Map<string, string>();
  if (projectIds.length > 0) {
    const { data: phases } = await supabase
      .from("project_phases")
      .select("project_id, phase_number, name")
      .in("project_id", projectIds)
      .eq("source", "programme")
      .eq("status", "active");
    for (const row of phases ?? []) {
      if (row.phase_number === null) continue;
      activePhaseByProject.set(row.project_id, row.phase_number);
      activePhaseNameByProject.set(row.project_id, row.name);
    }
  }

  // Task 507: generic-engine projects (milestones) mark their current phase active with a
  // non-programme source; without this the listing fell back to "Onboarding".
  const activeMilestoneNameByProject = new Map<string, string>();
  if (projectIds.length > 0) {
    const { data: milestonePhases } = await supabase
      .from("project_phases")
      .select("project_id, name")
      .in("project_id", projectIds)
      .neq("source", "programme")
      .eq("status", "active")
      .order("position", { ascending: true, nullsFirst: false });
    for (const row of milestonePhases ?? []) {
      if (!activeMilestoneNameByProject.has(row.project_id)) activeMilestoneNameByProject.set(row.project_id, row.name);
    }
  }

  // Member avatars — deduped union of project_members + Phase 1 phase_members, same shape as
  // GET /api/onboarding/projects, scoped to this page's project IDs only.
  const memberIdsByProject = new Map<string, Set<string>>();
  if (projectIds.length > 0) {
    const [projMembersRes, phase1MembersRes] = await Promise.all([
      supabase.from("project_members").select("project_id, user_id").in("project_id", projectIds),
      supabase.from("phase_members").select("project_id, user_id").eq("phase_number", 1).in("project_id", projectIds),
    ]);
    for (const row of [...(projMembersRes.data ?? []), ...(phase1MembersRes.data ?? [])]) {
      if (!memberIdsByProject.has(row.project_id)) memberIdsByProject.set(row.project_id, new Set());
      memberIdsByProject.get(row.project_id)!.add(row.user_id);
    }
  }
  const allMemberIds = [...new Set([...memberIdsByProject.values()].flatMap((s) => [...s]))];
  const memberFullNameById = new Map<string, string | null>();
  const memberAvatarUrlById = new Map<string, string | null>();
  if (allMemberIds.length > 0) {
    // adminClient: profiles_read_own RLS only lets a caller read their own row (or every row for
    // admin/super_admin) — teammate names would otherwise render "Unnamed" for pm/marketing/
    // developer callers, same exception GET /api/onboarding/projects and /projects/page.tsx use.
    const { data: memberProfiles } = await adminClient.from("profiles").select("id, full_name, avatar_url").in("id", allMemberIds);
    for (const row of memberProfiles ?? []) {
      memberFullNameById.set(row.id, row.full_name);
      memberAvatarUrlById.set(row.id, row.avatar_url);
    }
  }

  const projects: OnboardingProjectListItem[] = projectRows.map((p) => {
    const companyName = (p.customers as unknown as { company_name: string } | null)?.company_name ?? "Unknown";
    const product = p.customer_products as unknown as { classification: string | null; classifications: string[] | null } | null;
    // Task 504 — legacy "Discrete Development" values read as FlowForge.
    const classification = normalizeClassification(product?.classification);
    // Pre-task-157 rows have an empty array and only the primary column — fall back to it so the
    // classification modal opens with something checked.
    const classifications = product?.classifications?.length
      ? normalizeClassifications(product.classifications)
      : classification
        ? [classification]
        : [];
    const isTest = testProjectIds.has(p.id);
    const rowRole = effectiveProjectRole(viewer, isTest);
    const rowPerms = rowRole === "pm" ? pmPerms : rolePerms; // effectiveProjectRole: the viewer's role, or "pm" for a Test User on test data
    const activePhaseNumber = activePhaseByProject.get(p.id) ?? null;
    const durationDays = p.programme_duration_days ?? DEFAULT_PROGRAMME_DAYS;
    const currentDay = p.programme_started_at ? currentDisplayDay(p.programme_started_at, durationDays) : null;

    return {
      id: p.id,
      project_id: p.project_id,
      project_name: p.name,
      company_name: companyName,
      customer_id: p.customer_id,
      classification,
      classifications,
      hasProduct: !!p.customer_product_id,
      current_phase_number: activePhaseNumber,
      current_phase_name: activePhaseNumber ? (activePhaseNameByProject.get(p.id) ?? null) : null,
      active_milestone_name: activeMilestoneNameByProject.get(p.id) ?? null,
      current_day: currentDay,
      // Uncapped day + last-day date — the card shows "Day 154 · ended Oct 14" past the programme's end.
      actual_day: p.programme_started_at ? (currentDisplayDay(p.programme_started_at) as number) : null,
      programme_end_date: p.programme_started_at ? displayDayToYmd(p.programme_started_at, asDisplayDay(durationDays)) : null,
      programme_duration_days: durationDays,
      progress_pct: currentDay ? Math.min(100, Math.round((currentDay / durationDays) * 100)) : 0,
      programme_started_at: p.programme_started_at,
      scheduled_onboarding_start_at: p.scheduled_onboarding_start_at,
      target_handover_date: p.target_handover_at,
      created_at: p.created_at,
      // projects.status `archived` (task 501) / `on_hold` (a PM pause) override the programme-derived
      // onboarding_status.
      status: (p.status === "archived" || p.status === "on_hold" ? p.status : (p.onboarding_status ?? "draft")) as OnboardingProjectListItem["status"],
      members: [...(memberIdsByProject.get(p.id) ?? [])].map((id) => ({ id, full_name: memberFullNameById.get(id) ?? null, avatar_url: memberAvatarUrlById.get(id) ?? null })),
      canManageCollaborators: canManageProjectMembers(rowPerms, p.created_by === userId),
      canSetOwner: canSetProjectOwner(rowPerms, p.created_by === userId),
      is_test: isTest,
    };
  });

  return {
    projects,
    paginationMeta: { page: params.page, pageSize: params.pageSize, total },
    canCreate: !!role && hasPermission(rolePerms, "projects.create"),
  };
}
