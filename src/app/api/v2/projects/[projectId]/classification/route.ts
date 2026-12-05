import { loadPermissions } from "@/lib/permissions/load";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/lib/supabase/admin";
import { canManageProjectMembers } from "@/lib/programme/membership-rules";
import { withClassificationFallback } from "@/lib/projects/classification-write";
import {
  CLASSIFICATIONS,
  derivePrimaryClassification,
  isValidClassificationCombo,
  mergeClassificationUpdate,
  normalizeClassification,
  normalizeClassifications,
  type Classification,
} from "@/config/customer-phases";

// PATCH /api/v2/projects/[projectId]/classification — task 268. Updates the classification on
// the project's linked customer_products row (customer_products.classification), keyed via
// projects.customer_product_id. [projectId] is the display project_id, matching every other
// route in this directory (route.ts, tasks/route.ts, issues/route.ts).
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ projectId: string }> }
) {
  const { projectId } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  // project, profile and the request body are mutually independent reads — none needs another's
  // result — so they run concurrently instead of as three sequential round trips. The
  // customer_products embed folds in what used to be a separate post-permission-check lookup
  // (see the classifications-sync comment below); every caller who can pass the permission check
  // a few lines down already satisfies customer_products' own read RLS (staff roles via
  // customer_products_staff_read, or a client-creator via customer_products_client_read on their
  // own customer_id), so reading it here under the user's session rather than via adminClient
  // doesn't change who can see what.
  const [{ data: project, error: projectError }, { data: profile }, body] = await Promise.all([
    supabase
      .from("projects")
      .select("id, customer_product_id, created_by, customer_products(classifications)")
      .eq("project_id", projectId)
      .single(),
    supabase.from("profiles").select("role").eq("id", user.id).maybeSingle(),
    req.json().catch(() => ({})),
  ]);
  if (projectError || !project) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }

  if (!canManageProjectMembers(await loadPermissions(profile?.role), project.created_by === user.id)) {
    return NextResponse.json({ error: "Not permitted to update this project's classification" }, { status: 403 });
  }

  if (!project.customer_product_id) {
    return NextResponse.json({ error: "This project has no linked product to classify" }, { status: 400 });
  }

  // Multi-select callers send the whole array; legacy single-select callers still send one value.
  const requested = Array.isArray(body.classifications) ? (body.classifications as unknown[]) : null;
  // Task 504 — normalized so a legacy "Discrete Development" entry merges with FlowForge, not beside it.
  const existing = normalizeClassifications((project.customer_products as { classifications: Classification[] } | null)?.classifications);

  let classification: Classification;
  let nextClassifications: Classification[];

  if (requested) {
    if (requested.length === 0 || requested.some((c) => typeof c !== "string" || !(CLASSIFICATIONS as readonly string[]).includes(c))) {
      return NextResponse.json({ error: "Invalid classifications" }, { status: 400 });
    }
    // Canonical order (catalog index), so the derived primary matches the wizard's rule.
    nextClassifications = CLASSIFICATIONS.filter((c) => requested.includes(c));
    if (!isValidClassificationCombo(nextClassifications)) {
      return NextResponse.json({ error: "Only one StackShift variant can be selected" }, { status: 400 });
    }
    classification = derivePrimaryClassification(nextClassifications)!;
  } else {
    const value = typeof body.classification === "string" ? body.classification : "";
    if (!(CLASSIFICATIONS as readonly string[]).includes(value)) {
      return NextResponse.json({ error: "Invalid classification" }, { status: 400 });
    }
    classification = value as Classification;
    // Task 361 — keep the multi-select `classifications` array in sync with the primary column.
    // The listing tabs match on the union of the two, so a stale array would leave an edited
    // project showing under both its old and its new tab.
    nextClassifications = mergeClassificationUpdate(existing, classification);
  }

  // customer_products' write RLS (customer_products_pm_write) only allows admin/super_admin/pm —
  // narrower than canManageProjectMembers's creator exception above, so a non-listed-role
  // creator's update would silently no-op under RLS. adminClient bypasses that; the permission
  // check above is the real gate, same pattern phase-membership.ts's write helpers already use.
  // Task 504 — retries with the legacy scalar if migration 192 isn't applied yet.
  const customerProductId = project.customer_product_id;
  const { data, error } = await withClassificationFallback(classification, (scalar) =>
    adminClient
      .from("customer_products")
      .update({ classification: scalar, classifications: nextClassifications })
      .eq("id", customerProductId)
      .select("classification")
      .single()
  );

  if (error) {
    console.error("[api/v2/projects/[id]/classification] patch failed:", error.message);
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  return NextResponse.json({ ...data, classification: normalizeClassification(data.classification) });
}
