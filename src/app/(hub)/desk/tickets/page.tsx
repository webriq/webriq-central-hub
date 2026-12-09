import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { V2_ROUTES } from "@/config/constants";
import { buildProjectHref, buildItemHref } from "@/lib/projects/deep-links";
import FiledIssuesIndex, { type PaginationMeta, type FiledIssueListItem } from "./_filed-issues-index";
import { parseStatusFilterParam, ALL_STATUS_VALUES } from "./_status-filter";
import { applyListFilters, hasListFilters, parseListFilters, toDateKey, type ListFilterQuery } from "@/lib/list-filters/params";
import { TICKET_SORT_KEYS, parseListSort } from "@/lib/list-filters/sort";
import { orderBySpec, withRankFallback, type SortColumns } from "@/lib/list-filters/apply-sort";
import { deskCan } from "@/lib/desk/permissions";
import { loadTicketHours } from "@/lib/tickets/hours-totals";

// Desk > Tickets (task 363) — a cross-project listing of `tickets` rows, either filed from an
// Inbox (Desk) message via the "File a Ticket" action (task 333, linked by the
// `tickets.source_inbox_id` column — migration 137, renamed from `issues.source_ticket_id` by
// migration 147's task-382 rename) or created directly here via "New Ticket" (task 383,
// `source_inbox_id IS NULL` — "Manual"). The support→dev handoff board: PM/Admin assign a
// developer, track status, and see total logged hours, without opening the owning project.
// Same role gate as Inbox (admin/super_admin/pm) — `tickets_staff_read` (migration 051, was
// `issues_staff_read`) would technically let a developer read every row too, but this page
// deliberately doesn't surface it to them; their own filed-and-assigned tickets remain
// visible on the project's own Tickets tab and Dev Dashboard → My Tasks.
//
// This is a *different* route than `/desk/inbox` (the renamed old `/desk/tickets`, itself
// renamed from "Mailbox" per user preference) — no shared query logic, no shared components
// beyond the page-shell pattern itself.
// Task 589 — the DB column(s) behind each Tickets header sort (`severity_rank`: migration 232; Responded = the
// origin Inbox thread's first response, a to-one embed through `source_inbox_id`). Status is A–Z (user decision):
// the stored values sort in the same order as their labels, and the collation ignores case.
const TICKET_SORT_COLUMNS: SortColumns = {
  title: ["title"], project: ["projects(name)"], status: ["status"], severity: ["severity_rank"],
  responded: ["inbox(first_response_at)"], due: ["due_date", "due_time"],
};

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Desk · Tickets" };

type FiledIssueRow = {
  id: string;
  title: string;
  display_id: string | null;
  status: string;
  severity: string | null;
  assignees: string[] | null;
  assignee_id: string | null;
  due_date: string | null;
  due_time: string | null;
  created_at: string;
  source_inbox_id: string | null;
  projects: { project_id: string; external_project_id: string | null; name: string } | null;
  // Ticket ID/Responded/Due Date/Status moved here from the Inbox list table (still task 363's
  // follow-up) — these are the *origin Inbox message's own* fields, distinct from this ticket's
  // own `status` above (the dev-workflow status).
  inbox: {
    id: string;
    ticket_id: string;
    subject: string;
    first_response_at: string | null;
  } | null;
};

// Task 491 (D1) — the Due date column now shows the ticket's *own* `due_date` (+ `due_time`), not
// the origin Inbox thread's SLA due time, so the column matches the Due date filter. A date-only
// due date counts as due at the end of that (server-local) day; the ticket's own status decides
// "closed". Display formatting happens client-side from the raw date/time parts.
function ticketDueAt(dueDate: string | null, dueTime: string | null): string | null {
  if (!dueDate) return null;
  const [y, m, d] = dueDate.split("-").map(Number);
  if (dueTime) {
    const [hh, mm] = dueTime.split(":").map(Number);
    return new Date(y, m - 1, d, hh || 0, mm || 0).toISOString();
  }
  return new Date(y, m - 1, d, 23, 59, 59).toISOString();
}

function isTicketOverdue(status: string, dueAt: string | null): boolean {
  if (!dueAt || status === "closed" || status === "Closed") return false;
  return new Date(dueAt).getTime() < Date.now();
}

// Task 383 — whole days elapsed past the SLA due date, for the Due date column's "(ND)" badge.
// Only meaningful when `isTicketOverdue` is true; returns null otherwise.
function overdueDays(dueAt: string | null): number | null {
  if (!dueAt) return null;
  const diffMs = Date.now() - new Date(dueAt).getTime();
  if (diffMs <= 0) return null;
  return Math.max(1, Math.floor(diffMs / 86_400_000));
}

export default async function DeskFiledIssuesPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; pageSize?: string; search?: string; status?: string; due?: string; assignee?: string; project?: string; sort?: string }>;
}) {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  if (!claims?.claims) redirect(V2_ROUTES.AUTH_LOGIN);

  const userId = claims.claims.sub as string;
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", userId).maybeSingle();
  const role = profile?.role ?? null;

  if (!(await deskCan(role, "desk.view_inbox"))) redirect(V2_ROUTES.DASHBOARD);

  const params = await searchParams;
  const page = Math.max(1, parseInt(params.page ?? "1", 10));
  const pageSize = Math.max(1, parseInt(params.pageSize ?? "20", 10));
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  const searchQ = params.search?.trim() ?? "";
  const statusSelected = parseStatusFilterParam(params.status ?? null);
  // Task 491 — Due date / Assignee / Project filters. Assignee matching mirrors
  // `ticketAssigneeIds()`: the `assignees` array, falling back to the legacy `assignee_id`.
  const listFilters = parseListFilters(params);
  const today = toDateKey(new Date());
  // Tasks 587/589 — `?sort=<key>_<dir>` header sorts; nulls last either way.
  const listSort = parseListSort(params.sort, TICKET_SORT_KEYS);

  // Task 383 — the same status/search predicates apply to the main listing and both origin
  // counts below; reapplying them via this helper (structural-typed over `.eq`/`.in`/`.or`) keeps
  // the three query builders in sync instead of hand-rolling the filter logic three times.
  function applyTicketFilters<
    Q extends { eq: (col: string, val: string) => Q } & ListFilterQuery<Q>,
  >(query: Q): Q {
    let q = query;
    if (statusSelected.length === 0) {
      // Explicit zero-selection ("uncheck everything") — matches the checkbox's literal state.
      q = q.eq("id", "00000000-0000-0000-0000-000000000000");
    } else if (statusSelected.length < ALL_STATUS_VALUES.length) {
      q = q.in("status", statusSelected);
    }
    if (searchQ) {
      const esc = searchQ.replace(/[%,()]/g, "");
      q = q.or(`title.ilike.%${esc}%,display_id.ilike.%${esc}%`);
    }
    return applyListFilters(q, listFilters, { today, scalarAssigneeColumn: "assignee_id" });
  }

  // Task 383 — no longer Inbox-only; manually-created tickets (`source_inbox_id IS NULL`) now
  // list here too, distinguished by the Origin column and the two counts below.
  // Only the listing orders (and so only it can need migration 232's rank fallback); the counts don't.
  const listIssues = (sort: typeof listSort) =>
    orderBySpec(
      applyTicketFilters(
        supabase
          .from("tickets")
          .select(
            "id, title, display_id, status, severity, assignees, assignee_id, due_date, due_time, created_at, source_inbox_id, projects(project_id, external_project_id, name), inbox(id, ticket_id, subject, first_response_at)",
            { count: "exact" }
          )
      ),
      sort,
      TICKET_SORT_COLUMNS,
    ).range(from, to);

  const [issuesRes, inboxCountRes, manualCountRes] = await Promise.all([
    withRankFallback(listSort, listIssues),
    applyTicketFilters(
      supabase.from("tickets").select("id", { count: "exact", head: true })
    ).not("source_inbox_id", "is", null),
    applyTicketFilters(
      supabase.from("tickets").select("id", { count: "exact", head: true })
    ).is("source_inbox_id", null),
  ]);
  const issueRows = (issuesRes.data ?? []) as unknown as FiledIssueRow[];
  const inboxFiledCount = inboxCountRes.count ?? 0;
  const manualCreatedCount = manualCountRes.count ?? 0;

  // Total logged hours per issue (task 509e): through ticket_hours_totals() so a developer widened to desk.view_inbox still sees whole
  // totals after migration 216 narrowed their direct time_logs reads (it returns only ticket_id + sum, for tickets they can read).
  const issueIds = issueRows.map((i) => i.id);
  const { hours: ticketHours } = await loadTicketHours(supabase, issueIds);
  const hoursByIssueId = new Map<string, number>(Object.entries(ticketHours));

  const issues: FiledIssueListItem[] = issueRows.map((i) => {
    const dueAt = ticketDueAt(i.due_date, i.due_time);
    const projectHref = buildProjectHref({
      projectDisplayId: i.projects?.project_id ?? null,
      isLegacy: !!i.projects?.external_project_id,
    });
    return {
      id: i.id,
      title: i.title,
      displayId: i.display_id,
      status: i.status,
      severity: i.severity,
      assignees: i.assignees,
      assigneeId: i.assignee_id,
      createdAt: i.created_at,
      projectHref,
      ticketHref: buildItemHref(projectHref, "ticket", i.display_id),
      projectName: i.projects?.name ?? "—",
      isManual: !i.source_inbox_id,
      inboxId: i.inbox?.id ?? "",
      ticketId: i.inbox?.ticket_id ?? "",
      ticketSubject: i.inbox?.subject ?? "",
      ticketRespondedAt: i.inbox?.first_response_at ?? null,
      dueDate: i.due_date,
      dueTime: i.due_time,
      overdue: isTicketOverdue(i.status, dueAt),
      overdueDays: overdueDays(dueAt),
      totalHours: hoursByIssueId.get(i.id) ?? 0,
    };
  });

  const paginationMeta: PaginationMeta = {
    page,
    pageSize,
    total: issuesRes.count ?? 0,
  };

  return (
    <FiledIssuesIndex
      issues={issues}
      paginationMeta={paginationMeta}
      inboxFiledCount={inboxFiledCount}
      manualCreatedCount={manualCreatedCount}
      currentUserId={userId}
      hasListFilters={hasListFilters(listFilters)}
    />
  );
}
