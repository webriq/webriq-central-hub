import type { createClient } from "@/lib/supabase/server";
import { isRoleGatedByMembership } from "@/lib/programme/membership-rules";
import { getDeveloperAccessibleProjectIds } from "../../projects-old/_project-access";
import { getSettingsViewer, testProjectIdsToGrant, type SettingsViewer } from "@/lib/test-data";
import { CLASSIFICATIONS, legacyClassificationValues, type Classification } from "@/config/customer-phases";

// Task 534 — the v2 listing's per-viewer visibility gate, shared by the classification listing
// (_load-list-data.ts), the nav-panel counts and the By customer view so all three agree on which
// projects a viewer can see. Moved verbatim from _load-list-data.ts.

type Supabase = Awaited<ReturnType<typeof createClient>>;

export const ZERO_ROWS_ID = "00000000-0000-0000-0000-000000000000";

export type ListingVisibility = {
  viewer: SettingsViewer;
  testProjectIds: Set<string>;
  /** Gated roles: projects with members the viewer isn't one of. */
  excludedProjectIds: string[];
  /** Developer: strict allow-list; null = no allow-list. */
  allowedProjectIds: string[] | null;
};

export async function loadListingVisibility(supabase: Supabase, userId: string, role: string | null): Promise<ListingVisibility> {
  // Task 153: marketing only sees projects they're a member of; a project with zero
  // project_members rows is unrestricted (backward compatibility for already in-progress
  // projects that predate this feature) — mirrors GET /api/onboarding/projects exactly.
  // pm was exempted from this gate entirely in task 291 (isRoleGatedByMembership no longer
  // includes "pm") — full unrestricted access, matching admin/super_admin.
  // project_members is small (bounded by onboarding project count x ~1-3 members each), so an
  // unscoped read here isn't a full-table fetch worth paging.
  // Task 476 — a Test User has full access to every test project (D4): test projects bypass the
  // membership gates below, and row permissions use the effective role. RLS already hides test
  // projects from everyone else.
  const viewer = await getSettingsViewer(userId);
  const testProjectIds = new Set(viewer.isTestUser ? await testProjectIdsToGrant("projects listing") : []);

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

  return { viewer, testProjectIds, excludedProjectIds, allowedProjectIds };
}

type VisibilityQuery<Q> = {
  not(column: string, operator: string, value: string): Q;
  in(column: string, values: string[]): Q;
  eq(column: string, value: string): Q;
};

export function applyListingVisibility<Q extends VisibilityQuery<Q>>(query: Q, vis: ListingVisibility): Q {
  let q = query;
  if (vis.excludedProjectIds.length > 0) {
    q = q.not("id", "in", `(${vis.excludedProjectIds.join(",")})`);
  }
  if (vis.allowedProjectIds !== null) {
    q = vis.allowedProjectIds.length > 0 ? q.in("id", vis.allowedProjectIds) : q.eq("id", ZERO_ROWS_ID);
  }
  return q;
}

/**
 * PostgREST `.or()` filter (referencedTable "customer_products") matching any of `classifications` —
 * the array OR the primary column, plus task 504's legacy stored values. null = any known classification.
 */
export function classificationOrFilter(classifications: readonly Classification[] | null): string {
  return (classifications ?? CLASSIFICATIONS)
    .flatMap((c) => [c, ...legacyClassificationValues(c)])
    .map((v) => `classification.eq."${v}",classifications.cs.{"${v}"}`)
    .join(",");
}

/** The v2 listing's working set: created on/after the v2 cut-over, live, has a product, not merged. */
export const LISTING_CREATED_FROM = "2026-07-06T00:00:00Z";
