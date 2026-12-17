// Task 508 — the catalog of configurable role permissions. The values live in `role_permissions`
// (migration 196); this file defines which actions exist, what each scope means, and the defaults.
// Rules: _docs/context/permissions.md. Every key here must be enforced somewhere in code —
// a key nothing reads is a setting that silently does nothing.

/** Roles an admin can configure. admin / super_admin always have full access and are never stored. */
export const CONFIG_ROLES = ["pm", "developer", "marketing", "hr", "client"] as const;
export type ConfigRole = (typeof CONFIG_ROLES)[number];

/** Roles shown in the Settings grid. `client` is locked (client isolation is a hard-coded rule, D3). */
export const GRID_ROLES = ["pm", "developer", "marketing", "hr"] as const satisfies readonly ConfigRole[];

export const SCOPES = ["all", "member", "own", "none"] as const;
export type Scope = (typeof SCOPES)[number];

export type PermissionParams = { statuses: string[] };

/** Areas whose RLS moved onto `my_permission()`, each with a marker function (`<area>_rls_converted()`) and its migration. */
export type RlsArea = "projects" | "customers" | "desk" | "tasks" | "tickets" | "programme";
export const RLS_MIGRATION: Record<RlsArea, number> = { projects: 201, customers: 203, desk: 211, tasks: 214, tickets: 216, programme: 251 };

export type PermissionDef = {
  key: string;
  area: string;
  label: string;
  /** What `own` means for this action, shown in the grid. */
  own?: string;
  scopes: readonly Scope[];
  defaults: Record<ConfigRole, Scope>;
  /**
   * The widest scope Settings may grant per role. Omitted → the defaults (narrow-only, phase 1).
   * Task 509a: set only where everything that enforces the key can honour a wider grant.
   */
  ceiling?: Record<ConfigRole, Scope>;
  /** Enforced by RLS as well as code: `ceiling` only applies once that area's RLS migration is applied (see validateCell). */
  rlsGated?: RlsArea;
  /** List-type actions: the allowed status choices, which are also the default selection. */
  params?: { statuses: readonly string[] };
};

const NONE: Record<ConfigRole, Scope> = { pm: "none", developer: "none", marketing: "none", hr: "none", client: "none" };
const only = (grants: Partial<Record<ConfigRole, Scope>>): Record<ConfigRole, Scope> => ({ ...NONE, ...grants });
// Task 629 — who may reply on the Desk by default / at most; "Suggest reply" (desk.suggest_reply) reuses both so the two stay in step.
const DESK_REPLY_DEFAULTS = only({ pm: "all" });
const DESK_REPLY_CEILING = only({ pm: "all", developer: "all" });
const upTo = (scope: Scope, except: Partial<Record<ConfigRole, Scope>> = {}): Record<ConfigRole, Scope> =>
  ({ pm: scope, developer: scope, marketing: scope, hr: scope, client: scope, ...except });
const allBut = (...denied: ConfigRole[]): Record<ConfigRole, Scope> =>
  Object.fromEntries(CONFIG_ROLES.map((r) => [r, denied.includes(r) ? "none" : "all"])) as Record<ConfigRole, Scope>;

// Task 209 / 234 — an assignee who did not create the row may only move it through these statuses.
const ASSIGNEE_STATUSES = ["in_progress", "ready_for_qa"] as const;

// MCP scope → catalog key (`tasks:manage` → `mcp.tasks_manage`); see mcpKey() in src/lib/mcp/scopes.ts.
const MCP_STAFF = { pm: "all" } as const;
const MCP_DEV = { pm: "all", developer: "all" } as const;

export const PERMISSIONS = [
  // ── Tasks (src/lib/tasks/permissions.ts) ──
  // Task 509d PR 2 — every tasks.* key is also enforced by RLS (migration 214: tasks_update + tasks_guard_update, tasks_delete), so
  // each widens only once it is applied (`rlsGated: "tasks"`). Only pm and developer may be widened to (tasks_staff_read lets nobody
  // else read a task); `tasks.assignee_status` has no `all` scope, its widest grant is `own` (assignee).
  { key: "tasks.edit", area: "Tasks", label: "Edit task details and set any status", own: "tasks they created",
    scopes: ["all", "own", "none"], defaults: only({ pm: "all", developer: "own" }), ceiling: only({ pm: "all", developer: "all" }), rlsGated: "tasks" },
  { key: "tasks.assignee_status", area: "Tasks", label: "Assignees change status (listed statuses), reorder and add subtasks", own: "tasks assigned to them",
    scopes: ["own", "none"], defaults: only({ developer: "own" }), ceiling: only({ pm: "own", developer: "own" }), rlsGated: "tasks", params: { statuses: ASSIGNEE_STATUSES } },
  // Task 509d — delete, move and assign used to hang off the edit tier (`tasks.edit`). Defaults = that tier.
  { key: "tasks.delete", area: "Tasks", label: "Delete tasks (and their subtasks)", own: "tasks they created",
    scopes: ["all", "own", "none"], defaults: only({ pm: "all", developer: "own" }), ceiling: only({ pm: "all", developer: "all" }), rlsGated: "tasks" },
  { key: "tasks.move", area: "Tasks", label: "Move tasks to another list, phase or parent (assignees may still reorder within a list)", own: "tasks they created",
    scopes: ["all", "own", "none"], defaults: only({ pm: "all", developer: "own" }), ceiling: only({ pm: "all", developer: "all" }), rlsGated: "tasks" },
  { key: "tasks.assign", area: "Tasks", label: "Change who a task is assigned to", own: "tasks they created",
    scopes: ["all", "own", "none"], defaults: only({ pm: "all", developer: "own" }), ceiling: only({ pm: "all", developer: "all" }), rlsGated: "tasks" },

  // ── Time logs (task 509d). `all` = every entry; `own` = the user's own entries plus entries on tasks and tickets that list them
  // as assignee (migration 214: time_logs_staff_read). Marketing and client stay refused by the time-log API. ──
  { key: "timelogs.view_all", area: "Time logs", label: "See everyone's time logs (Time Logs page and export)", own: "their own entries and entries on work assigned to them",
    scopes: ["all", "own", "none"], defaults: only({ pm: "all", hr: "all", developer: "own" }), ceiling: only({ pm: "all", developer: "all", hr: "all" }), rlsGated: "tasks" },
  // Task 509e — the "source" of a time-log entry (timer or manual) in the task and ticket Time Logs tabs. App-only (no RLS).
  { key: "timelogs.view_source", area: "Time logs", label: "See where a time-log entry came from (timer or manual) in the task and ticket Time Logs tabs",
    scopes: ["all", "none"], defaults: only({ pm: "all", hr: "all" }), ceiling: only({ pm: "all", developer: "all", hr: "all" }) },

  // ── Projects (task 509a). Defaults = the pre-509 hard-coded role lists. A widening ceiling applies per key;
  // keys with `rlsGated` also need migration 201 (RLS on projects / project phases / deliverables). ──
  { key: "projects.create", area: "Projects", label: "Create projects and start onboarding intakes",
    scopes: ["all", "none"], defaults: only({ pm: "all", marketing: "all" }), ceiling: upTo("all"), rlsGated: "projects" },
  { key: "projects.edit", area: "Projects", label: "Edit project details (name, description, type, dates)",
    scopes: ["all", "none"], defaults: only({ pm: "all", marketing: "all" }), ceiling: upTo("all"), rlsGated: "projects" },
  { key: "projects.manage_tags", area: "Projects", label: "Add and remove project tags",
    scopes: ["all", "none"], defaults: only({ pm: "all", marketing: "all" }), ceiling: upTo("all"), rlsGated: "projects" },
  { key: "projects.delete", area: "Projects", label: "Delete projects",
    scopes: ["all", "none"], defaults: only({ pm: "all" }), ceiling: upTo("all"), rlsGated: "projects" },
  { key: "projects.archive", area: "Projects", label: "Archive and restore projects",
    scopes: ["all", "none"], defaults: only({ pm: "all" }), ceiling: upTo("all"), rlsGated: "projects" },
  // Merge stays narrow-only: the merge tables have their own RLS (migration 180), not converted yet.
  { key: "projects.merge", area: "Projects", label: "Merge projects (merging across customers stays admin-only)",
    scopes: ["all", "none"], defaults: only({ pm: "all" }) },
  // Members and owner are written with adminClient after the API check, so no RLS is involved.
  { key: "projects.manage_members", area: "Projects", label: "Add and remove collaborators, edit classification", own: "projects they created",
    scopes: ["all", "own", "none"], defaults: only({ pm: "all", developer: "own", marketing: "own", hr: "own", client: "own" }), ceiling: upTo("all") },
  { key: "projects.set_owner", area: "Projects", label: "Set the project owner", own: "projects they created",
    scopes: ["all", "own", "none"], defaults: only({ pm: "own", developer: "own", marketing: "own", hr: "own", client: "own" }), ceiling: upTo("all") },
  // Milestones and task lists: the non-programme branch of project_phases / project_deliverables. hr can't read them.
  { key: "projects.manage_milestones", area: "Projects", label: "Create and edit milestones",
    scopes: ["all", "none"], defaults: only({ pm: "all" }), ceiling: upTo("all", { hr: "none" }), rlsGated: "projects" },
  { key: "projects.manage_tasklists", area: "Projects", label: "Create and edit task lists",
    scopes: ["all", "none"], defaults: only({ pm: "all" }), ceiling: upTo("all", { hr: "none" }), rlsGated: "projects" },

  // ── Customers (task 509b). Defaults = the pre-509 hard-coded role lists. Keys with `rlsGated: "customers"` widen only once migration 203 is applied;
  // manage_projects and reopen_onboarding write with adminClient after the API check, so no RLS gate. ──
  { key: "customers.create", area: "Customers", label: "Create customers",
    scopes: ["all", "none"], defaults: only({ pm: "all" }), ceiling: upTo("all"), rlsGated: "customers" },
  { key: "customers.edit", area: "Customers", label: "Edit customer details and status",
    scopes: ["all", "none"], defaults: only({ pm: "all" }), ceiling: upTo("all"), rlsGated: "customers" },
  { key: "customers.manage_contacts", area: "Customers", label: "Edit the primary contact",
    scopes: ["all", "none"], defaults: only({ pm: "all" }), ceiling: upTo("all"), rlsGated: "customers" },
  { key: "customers.manage_products", area: "Customers", label: "Add, remove and edit customer products",
    scopes: ["all", "none"], defaults: only({ pm: "all" }), ceiling: upTo("all"), rlsGated: "customers" },
  { key: "customers.manage_projects", area: "Customers", label: "Create and edit a customer's projects (customer page)",
    scopes: ["all", "none"], defaults: only({ pm: "all" }), ceiling: upTo("all") },
  { key: "customers.reopen_onboarding", area: "Customers", label: "Reopen a customer's onboarding",
    scopes: ["all", "none"], defaults: only({ pm: "all" }), ceiling: upTo("all") },
  { key: "customers.manage_assets", area: "Customers", label: "Add and upload customer assets (who can see an asset stays per-asset)",
    scopes: ["all", "none"], defaults: only({ pm: "all", marketing: "all" }), ceiling: upTo("all"), rlsGated: "customers" },
  // Task 666 (N1) — the customer page's Helpdesk users section: invite, resend, remove/restore client users; rename/delete the
  // customer's Helpdesk tags. Seeded by migration 259. No ceiling: the routes write with the service role after this check,
  // and helpdesk_users / helpdesk_tags RLS reads stay pm/admin, so widening to another role would show it an empty section.
  { key: "helpdesk.manage_client_users", area: "Customers", label: "Add and remove WebriQ Helpdesk users (client logins) and manage the customer's Helpdesk tags",
    scopes: ["all", "none"], defaults: only({ pm: "all" }) },

  // ── Desk (task 509c). Defaults = the pre-509 admin/super_admin/pm lists (Inbox pages, ticket actions). All five keys are
  // enforced by RLS too (migration 211), so they widen only once it is applied. Only `developer` may be widened to: the pages also read
  // contacts, accounts, desk_agents and attachments (+ the ticket-attachments bucket), whose staff-read RLS is admin/pm/developer, so marketing / hr
  // would see an empty Desk. `client` stays none (client isolation).
  // The StackShift operator routes and pages (outbox replay, parity sign-off, step-down) stay hard-coded admin-only. ──
  { key: "desk.view_inbox", area: "Desk", label: "View the Desk Inbox, ticket threads, contacts and accounts",
    scopes: ["all", "none"], defaults: only({ pm: "all" }), ceiling: only({ pm: "all", developer: "all" }), rlsGated: "desk" },
  { key: "desk.reply", area: "Desk", label: "Reply to a customer and resend the notification",
    scopes: ["all", "none"], defaults: DESK_REPLY_DEFAULTS, ceiling: DESK_REPLY_CEILING, rlsGated: "desk" },
  // Task 629 — "Suggest reply" (AI draft in the Reply composer). App-only (the route reads tickets with the caller's session, so RLS already
  // decides what it can see); it also requires desk.reply. Default and ceiling follow desk.reply's (one place: DESK_REPLY_*), so changing the
  // default for "who can reply" is a one-liner there. Seed: migration 254 (same values; the catalog default is used until it is applied).
  { key: "desk.suggest_reply", area: "Desk", label: "Use \"Suggest reply\" (AI drafts a reply in the composer; staff still send it)",
    scopes: ["all", "none"], defaults: DESK_REPLY_DEFAULTS, ceiling: DESK_REPLY_CEILING },
  { key: "desk.set_status", area: "Desk", label: "Change a Desk ticket's status",
    scopes: ["all", "none"], defaults: only({ pm: "all" }), ceiling: only({ pm: "all", developer: "all" }), rlsGated: "desk" },
  { key: "desk.add_note", area: "Desk", label: "Add internal notes to a Desk ticket",
    scopes: ["all", "none"], defaults: only({ pm: "all" }), ceiling: only({ pm: "all", developer: "all" }), rlsGated: "desk" },
  { key: "desk.delete_restore", area: "Desk", label: "Delete and restore Desk tickets and messages",
    scopes: ["all", "none"], defaults: only({ pm: "all" }), ceiling: only({ pm: "all", developer: "all" }), rlsGated: "desk" },

  // ── Tickets (src/lib/tickets/permissions.ts) ──
  // Task 509e — every tickets.* key is also enforced by RLS (migration 216: tickets_update + tickets_guard_update, tickets_delete),
  // so each widens only once it is applied (`rlsGated: "tickets"`). Only pm and developer may be widened to (tickets_staff_read lets
  // nobody else read a ticket); `tickets.assignee_status` has no `all` scope, its widest grant is `own` (assignee). Delete and assign
  // used to ride on the edit tier (`tickets.edit`); defaults = that tier. Creating tickets stays admin/super_admin/pm (not a key).
  { key: "tickets.edit", area: "Tickets", label: "Edit ticket details and set any status", own: "tickets they created",
    scopes: ["all", "own", "none"], defaults: only({ pm: "all", developer: "own" }), ceiling: only({ pm: "all", developer: "all" }), rlsGated: "tickets" },
  { key: "tickets.assignee_status", area: "Tickets", label: "Assignees change status (listed statuses)", own: "tickets assigned to them",
    scopes: ["own", "none"], defaults: only({ developer: "own" }), ceiling: only({ pm: "own", developer: "own" }), rlsGated: "tickets", params: { statuses: ASSIGNEE_STATUSES } },
  { key: "tickets.delete", area: "Tickets", label: "Delete tickets", own: "tickets they created",
    scopes: ["all", "own", "none"], defaults: only({ pm: "all", developer: "own" }), ceiling: only({ pm: "all", developer: "all" }), rlsGated: "tickets" },
  { key: "tickets.assign", area: "Tickets", label: "Change who a ticket is assigned to", own: "tickets they created",
    scopes: ["all", "own", "none"], defaults: only({ pm: "all", developer: "own" }), ceiling: only({ pm: "all", developer: "all" }), rlsGated: "tickets" },

  // ── Programme (src/app/api/projects/[projectId]/programme/{phase,generic-phase}/route.ts + the Timeline) ──
  { key: "programme.start", area: "Programme", label: "Start a programme from the Timeline, or start/schedule it at a later phase",
    scopes: ["all", "none"], defaults: only({ pm: "all", marketing: "all" }) },
  { key: "programme.jump_phase", area: "Programme", label: "Jump a running programme to another phase (Timeline)",
    scopes: ["all", "none"], defaults: only({ pm: "all", marketing: "all" }) },
  // Task 509e PR 2a/2b — the programme write routes (src/app/api/projects/[projectId]/programme/**) and their Timeline / Wizard UI.
  // add_deliverables is Hub pages and API only (its routes write with adminClient; no RLS follows it). The other four are also enforced by
  // the database (migration 251: policies + column guards) once 251 is applied; until then the old role list still applies there.
  // No ceilings: every key is narrow-only until a ceiling is chosen (the column guards in 251 make a ceiling safe to add later).
  { key: "programme.add_deliverables", area: "Programme", label: "Add deliverables to a phase from the Timeline (Hub pages and API only)",
    scopes: ["all", "none"], defaults: only({ pm: "all", marketing: "all" }) },
  { key: "programme.update_deliverables", area: "Programme", label: "Update deliverable status, including the Wizard checklist (database enforced once migration 251 is applied)",
    scopes: ["all", "none"], defaults: only({ marketing: "all" }), rlsGated: "programme" },
  { key: "programme.reschedule", area: "Programme", label: "Move or resize deliverable dates on the Timeline (database enforced once migration 251 is applied)",
    scopes: ["all", "none"], defaults: only({ marketing: "all" }), rlsGated: "programme" },
  { key: "programme.complete_phase", area: "Programme", label: "Complete a programme phase from the Onboarding Wizard (database enforced once migration 251 is applied)",
    scopes: ["all", "none"], defaults: only({ marketing: "all" }), rlsGated: "programme" },
  { key: "programme.edit_wizard_data", area: "Programme", label: "Edit the Onboarding Wizard fields (kickoff contacts, business info, outcome) (database enforced once migration 251 is applied)",
    scopes: ["all", "none"], defaults: only({ marketing: "all" }), rlsGated: "programme" },

  // ── MCP connector scopes (src/lib/mcp/scopes.ts) ──
  { key: "mcp.projects_read", area: "MCP connector", label: "View projects", scopes: ["all", "none"], defaults: only(MCP_DEV) },
  { key: "mcp.tasks_read", area: "MCP connector", label: "View open tasks", scopes: ["all", "none"], defaults: only(MCP_DEV) },
  { key: "mcp.tasks_manage", area: "MCP connector", label: "Create, update and assign tasks", scopes: ["all", "none"], defaults: only(MCP_STAFF) },
  { key: "mcp.tasks_delete", area: "MCP connector", label: "Delete tasks", scopes: ["all", "none"], defaults: only(MCP_STAFF) },
  { key: "mcp.classifications_read", area: "MCP connector", label: "View the classification queue", scopes: ["all", "none"], defaults: only(MCP_STAFF) },
  { key: "mcp.classifications_write", area: "MCP connector", label: "Update classification records", scopes: ["all", "none"], defaults: only(MCP_STAFF) },
  { key: "mcp.tickets_read", area: "MCP connector", label: "View Desk Inbox tickets", scopes: ["all", "none"], defaults: only(MCP_STAFF) },
  { key: "mcp.filed_tickets_read", area: "MCP connector", label: "View filed tickets", scopes: ["all", "none"], defaults: only(MCP_STAFF) },
  { key: "mcp.orchestration_run", area: "MCP connector", label: "Run the automation pipeline", scopes: ["all", "none"], defaults: only(MCP_STAFF) },

  // ── Sidebar (src/app/(hub)/_components/v2-hub-sidebar.tsx). Hides the link only; page guards are unchanged. ──
  { key: "nav.customers", area: "Sidebar", label: "Show Customers", scopes: ["all", "none"], defaults: allBut("developer") },
  { key: "nav.desk", area: "Sidebar", label: "Show Desk", scopes: ["all", "none"], defaults: allBut("developer") },
  { key: "nav.orders", area: "Sidebar", label: "Show Orders", scopes: ["all", "none"], defaults: only({ pm: "all" }) },
  { key: "nav.orchestration", area: "Sidebar", label: "Show Orchestration", scopes: ["all", "none"], defaults: only({ pm: "all" }) },
  { key: "nav.quick_links", area: "Sidebar", label: "Show Quick Links › Tasks and Tickets", scopes: ["all", "none"], defaults: only({ pm: "all" }) },
  { key: "nav.time_logs", area: "Sidebar", label: "Show Time Logs", scopes: ["all", "none"], defaults: allBut("marketing", "client") },
  { key: "nav.hr", area: "Sidebar", label: "Show HR", scopes: ["all", "none"], defaults: allBut("client") },
  { key: "nav.drive", area: "Sidebar", label: "Show Drive", scopes: ["all", "none"], defaults: allBut("client") },
  // Task 520: the score is team-wide (R19), so every staff role sees the link; the page lands with task 521.
  { key: "nav.team_performance", area: "Sidebar", label: "Show Team Performance", scopes: ["all", "none"], defaults: allBut("client") },

  // ── Team Performance (task 512; 520 adds the other performance.* keys). Enforced in the database by decide_deadline_change()
  // (migration 219) as well as by the decision route: the caller must also not own the project nor have recorded the change.
  // No ceiling: it can be narrowed (pm → none) but not widened. ──
  { key: "performance.approve_exception", area: "Team Performance", label: "Approve or acknowledge deadline changes", scopes: ["all", "none"], defaults: only({ pm: "all" }) },
  // Task 520. Same shape as approve_exception: no ceiling, so a role can be narrowed (pm → none) but never widened.
  { key: "performance.spot_check", area: "Team Performance", label: "Do the monthly process spot-check", scopes: ["all", "none"], defaults: only({ pm: "all" }) },
  { key: "performance.verify_improvement", area: "Team Performance", label: "Verify an improvement", scopes: ["all", "none"], defaults: only({ pm: "all" }) },
] as const satisfies readonly PermissionDef[];

export type PermissionKey = (typeof PERMISSIONS)[number]["key"];

const BY_KEY = new Map<string, PermissionDef>(PERMISSIONS.map((p) => [p.key, p]));
export function permissionDef(key: string): PermissionDef | undefined {
  return BY_KEY.get(key);
}

/** Shown read-only in Settings so admins know these are not configurable. */
export const LOCKED_RULES: { label: string; why: string }[] = [
  { label: "Admin and Super Admin have full access", why: "so nobody can lock the admins out" },
  { label: "Managing users and roles is admin-only", why: "otherwise anyone could grant themselves admin" },
  { label: "Clients see only their own company", why: "the wall between customers" },
  { label: "Test data is visible only to Test Users", why: "keeps test records out of real work and metrics" },
  { label: "Private notes, profiles and Personal Drive stay private", why: "personal data" },
  { label: "Customer onboarding form, cron jobs and webhooks", why: "they don't run as a signed-in role" },
  { label: "Credential-type assets", why: "sensitive references" },
  { label: "Zoho import, export and backfills are admin-only", why: "bulk data operations" },
  { label: "Starting a task or ticket timer is developer-only", why: "enforced by the timer API, not yet configurable" },
];

const RANK: Record<Scope, number> = { none: 0, own: 1, member: 2, all: 3 };

// Phase 1 (task 508 D1): the old hard-coded checks and RLS still allow exactly the defaults, so a
// setting may narrow a default but never widen it. Task 509a: a key with a `ceiling` may be widened up
// to it, and an `rlsGated` key only once its RLS migration is applied (`rlsConverted`, probed by
// rlsConverted() in load.ts). Returns an error message, or null when valid.
export function validateCell(key: string, role: string, scope: string, params: unknown, rls: boolean | Partial<Record<RlsArea, boolean>> = false): string | null {
  const def = permissionDef(key);
  if (!def) return `Unknown permission "${key}"`;
  if (!(GRID_ROLES as readonly string[]).includes(role)) return `Role "${role}" is not configurable`;
  if (!(def.scopes as readonly string[]).includes(scope)) return `Scope "${scope}" is not allowed for ${key}`;
  const s = scope as Scope;
  const areaDone = !def.rlsGated || (typeof rls === "boolean" ? rls : !!rls[def.rlsGated]);
  const max = def.ceiling && areaDone ? def.ceiling[role as ConfigRole] : def.defaults[role as ConfigRole];
  if (RANK[s] > RANK[max]) {
    const waiting = !areaDone && def.ceiling && RANK[s] <= RANK[def.ceiling[role as ConfigRole]];
    return waiting ? `Can't widen ${key} for ${role} until migration ${RLS_MIGRATION[def.rlsGated!]} is applied` : `Can't widen ${key} for ${role} beyond "${max}"`;
  }
  if (!def.params) return params == null ? null : `${key} takes no options`;
  if (params == null) return null;
  const statuses = (params as { statuses?: unknown }).statuses;
  if (!Array.isArray(statuses) || !statuses.every((v) => typeof v === "string" && def.params!.statuses.includes(v))) {
    return `Statuses for ${key} must be chosen from: ${def.params.statuses.join(", ")}`;
  }
  return null;
}
