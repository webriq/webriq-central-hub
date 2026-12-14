import { redirect, notFound } from "next/navigation";
import { projectRoleFor } from "@/lib/test-data";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/lib/supabase/admin";
import { V2_ROUTES } from "@/config/constants";
import type { Database } from "@/types/database";
import { normalizeClassification, type CustomPhaseSeed } from "@/config/customer-phases";
import { asMilestones, asTasklists, MILESTONE_COLS, TASKLIST_COLS, visiblePhases, visibleDeliverables, hiddenPhaseIds } from "@/lib/projects/work-breakdown-visibility";

// pm/developer can view the Timeline (task 146) — Wizard access within it is further split
// by role inside OnboardingDetail/OnboardingWizard, not here.
export const DETAIL_ROLES = ["marketing", "admin", "super_admin", "pm", "developer"];

// Shared by both `[projectId]/page.tsx` and `[projectId]/wizard/[stepKey]/page.tsx` (task
// 150(c)) — same auth/role guard and data fetch feed the same OnboardingDetail component either
// way, so this is the single place that logic lives rather than duplicated across both routes.
export async function loadOnboardingDetailData(projectId: string) {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims) redirect(V2_ROUTES.AUTH_LOGIN);

  const userId = data.claims.sub as string;
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", userId).maybeSingle();
  const role = profile?.role ?? null;

  if (!role || !DETAIL_ROLES.includes(role)) {
    // Task 276 (Phase 3) — was `V2_ROUTES.PORTFOLIO_TRACKER`; this ported loader now backs the
    // project detail routes (task 474: /projects/<slug>/<projectId>), so an unauthorized role bounces to bare /projects.
    redirect(V2_ROUTES.PROJECTS);
  }

  const { data: project, error } = await supabase
    .from("projects")
    // Task 277 — `status`/`project_type` added: the uniform Timeline header falls back to
    // ProjectStatusBadge/project_type for generic-engine projects or before any phase is active.
    .select("id, name, status, project_type, customer_id, project_id, created_by, programme_started_at, scheduled_onboarding_start_at, scheduled_start_phase, existing_website, customer_product_id, uses_customer_phases_engine, draft_skip_phase_numbers, draft_custom_phases, customers(company_name)")
    .eq("project_id", projectId)
    // Soft-deleted projects (task 231) 404 through this loader.
    .neq("status", "deleted")
    .single();

  if (error || !project) {
    notFound();
  }

  const companyName = (project.customers as unknown as { company_name: string } | null)?.company_name ?? "Customer";
  // Task 476 — a Test User acts as pm on a test project (D4); RLS has already let them read it.
  const effectiveRole = await projectRoleFor(userId, project.id);

  // Task 247: a project not on the specialized customer_phases engine (StackShift Access/Access
  // Plus/FlowForge, or StackShift II without the engine opt-in) never gets
  // customer_phases/customer_deliverables rows — its detail page instead reads the generic
  // milestones/tasklists/tasks model (task 239's seedCustomPhases). Fetched here only when needed,
  // mirroring the Projects module's own _get-project-detail-data.ts query shape exactly.
  let milestones: Database["public"]["Tables"]["milestones"]["Row"][] = [];
  let tasklists: Database["public"]["Tables"]["tasklists"]["Row"][] = [];
  let genericTasks: Database["public"]["Tables"]["tasks"]["Row"][] = [];
  if (!project.uses_customer_phases_engine) {
    const hiddenIds = await hiddenPhaseIds(supabase, project.id); // task 430 C2: explicit Phase 1 filter instead of the views
    const [milestonesRes, tasklistsRes, tasksRes] = await Promise.all([
      visiblePhases(supabase.from("project_phases").select(MILESTONE_COLS).eq("project_id", project.id)).order("position", { ascending: true, nullsFirst: false }),
      visibleDeliverables(supabase.from("project_deliverables").select(TASKLIST_COLS).eq("project_id", project.id), hiddenIds),
      supabase.from("tasks").select("*").eq("project_id", project.id),
    ]);
    milestones = asMilestones(milestonesRes.data);
    tasklists = asTasklists(tasklistsRes.data);
    genericTasks = tasksRes.data ?? [];
  }

  // Task 217 — Onboarding Workspace v2's title-row classification chip ("StackShift I" etc.)
  // needs the linked customer_products row; a separate lookup (not an embed) since
  // customer_product_id has no declared FK relationship name for PostgREST to embed through.
  let classification: string | null = null;
  if (project.customer_product_id) {
    const { data: product } = await supabase
      .from("customer_products")
      .select("classification")
      .eq("id", project.customer_product_id)
      .maybeSingle();
    classification = normalizeClassification(product?.classification); // task 504 — legacy alias
  }

  // adminClient: marketing is in DETAIL_ROLES (can view this page) but isn't covered by
  // contacts_staff_read RLS (admin|super_admin|pm|developer only, migration 056).
  const { data: primaryContact } = await adminClient
    .from("contacts")
    .select("full_name, email, phone")
    .eq("customer_id", project.customer_id)
    .eq("is_primary", true)
    .maybeSingle();

  // Task 153: Phase 1 membership drives the Wizard entry gate + the owner/member display —
  // fetched here (not client-side) so the restricted-access decision is made before any Wizard
  // content would otherwise flash. phase_members SELECT is broadly readable RLS, but the
  // embedded `profiles` sub-select is bound by profiles' own RLS (profiles_read_own, migration
  // 048: own row, or all rows for admin/super_admin only) — for a pm/marketing caller every
  // other member's embedded profile came back null, rendering as "Unnamed"/"Unassigned".
  // adminClient bypasses that for this read-only display lookup, same fix as the contacts query
  // above and the Portfolio Tracker list's member-name lookup.
  // profiles!phase_members_user_id_fkey: phase_members has two FKs to profiles (user_id and
  // added_by) — PostgREST can't disambiguate a bare `profiles(...)` embed between them
  // (PGRST201), so the FK must be named explicitly. We always want the member's own profile.
  const { data: phase1MembersRaw } = await adminClient
    .from("phase_members")
    .select("id, user_id, is_owner, created_at, profiles!phase_members_user_id_fkey(full_name, role, avatar_url)")
    .eq("project_id", project.id)
    .eq("phase_number", 1)
    .order("is_owner", { ascending: false })
    .order("created_at", { ascending: true });

  const phase1Members = (phase1MembersRaw ?? []).map((m) => ({
    id: m.id,
    user_id: m.user_id,
    is_owner: m.is_owner,
    full_name: (m.profiles as unknown as { full_name: string | null; role: string; avatar_url: string | null } | null)?.full_name ?? null,
    role: (m.profiles as unknown as { full_name: string | null; role: string; avatar_url: string | null } | null)?.role ?? null,
    avatar_url: (m.profiles as unknown as { full_name: string | null; role: string; avatar_url: string | null } | null)?.avatar_url ?? null,
  }));

  // Task 155: project-level membership fetched server-side too, alongside Phase 1's — needed
  // for both the owner display and the tightened canManageProjectMembers check (which now
  // depends on the caller's own membership, not just their role).
  // profiles!project_members_user_id_fkey — same disambiguation as above (project_members also
  // has user_id + added_by both pointing at profiles). adminClient — same profiles RLS gap as
  // phase1Members above.
  const { data: projectMembersRaw } = await adminClient
    .from("project_members")
    .select("id, user_id, is_owner, created_at, profiles!project_members_user_id_fkey(full_name, role, avatar_url)")
    .eq("project_id", project.id)
    .order("is_owner", { ascending: false })
    .order("created_at", { ascending: true });

  const projectMembers = (projectMembersRaw ?? []).map((m) => ({
    id: m.id,
    user_id: m.user_id,
    is_owner: m.is_owner,
    full_name: (m.profiles as unknown as { full_name: string | null; role: string; avatar_url: string | null } | null)?.full_name ?? null,
    role: (m.profiles as unknown as { full_name: string | null; role: string; avatar_url: string | null } | null)?.role ?? null,
    avatar_url: (m.profiles as unknown as { full_name: string | null; role: string; avatar_url: string | null } | null)?.avatar_url ?? null,
  }));

  // Task 157: "default to the creator" fallback for the owner display — covers legacy
  // projects that predate task 153 (created_by set, but no project_members row exists at
  // all yet, so `is_owner` never resolves to anyone from projectMembers alone).
  let createdByName: string | null = null;
  if (project.created_by && !projectMembers.some((m) => m.user_id === project.created_by)) {
    // adminClient — same profiles RLS gap as above.
    const { data: creatorProfile } = await adminClient.from("profiles").select("full_name").eq("id", project.created_by).maybeSingle();
    createdByName = creatorProfile?.full_name ?? null;
  }

  return {
    project: {
      id: project.id,
      name: project.name,
      // Task 277 — uniform header fallback badge/subtitle (see select() note above).
      status: project.status,
      project_type: project.project_type,
      customer_id: project.customer_id,
      project_id: project.project_id,
      company_name: companyName,
      contact_name: primaryContact?.full_name ?? null,
      contact_email: primaryContact?.email ?? null,
      primary_contact_phone: primaryContact?.phone ?? null,
      created_by: project.created_by,
      created_by_name: createdByName,
      // Task 251: previously omitted here (StackShift I's OnboardingDetail reads its own copy via
      // a separate client-side fetchProgramme() call) — now selected for every engine so
      // GenericPhaseView can gate its not-started/Scheduled/Draft screen on it too.
      programme_started_at: project.programme_started_at,
      scheduled_onboarding_start_at: project.scheduled_onboarding_start_at,
      scheduled_start_phase: project.scheduled_start_phase,
      existing_website: project.existing_website,
      classification,
      uses_customer_phases_engine: project.uses_customer_phases_engine,
      // Task 248: the intake-time skip/custom-phase selection, persisted regardless of start mode
      // — drives the "not started"/scheduled screen's dynamic Start button + skip-aware
      // Jump-to-phase menu.
      draft_skip_phase_numbers: project.draft_skip_phase_numbers,
      draft_custom_phases: project.draft_custom_phases as CustomPhaseSeed[],
    },
    role: effectiveRole,
    userId,
    phase1Members,
    projectMembers,
    milestones,
    tasklists,
    genericTasks,
  };
}
