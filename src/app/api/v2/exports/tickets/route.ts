import { NextResponse, type NextRequest } from "next/server";
import { applyTicketListFilters } from "@/lib/list-filters/list-query";
import { parseStatusFilterParam } from "@/lib/tickets/status-filter";
import { loadTicketHours } from "@/lib/tickets/hours-totals";
import { ticketAssigneeIds } from "@/lib/tickets/permissions";
import { deskCan } from "@/lib/desk/permissions";
import { EXPORT_PAGE_SIZE, EXPORT_ROW_CAP } from "@/lib/exports/created-range";
import type { TicketExportRow } from "@/lib/exports/columns";
import {
  absoluteItemLink, exportFailed, exportPageResponse, loadProfileNames, readExportRequest, tooManyResponse, type ExportProjectEmbed,
} from "@/lib/exports/server";

// GET /api/v2/exports/tickets (task 665) — one page (1,000 rows) of the Desk › Tickets export: the list page's own filters
// (`status` — absent = everything except Closed, as on the page — `search`, `due`, `assignee`, `project`) + `created_from`
// (inclusive) / `created_to` (exclusive) + `offset`. Ordered created_at desc, id desc; the page's `sort=` is ignored. Session
// client only (RLS as on the list, test data included). Same gate as `desk/tickets/page.tsx` (`desk.view_inbox`).

type TicketRow = {
  id: string;
  title: string;
  display_id: string | null;
  status: string;
  severity: string | null;
  assignees: string[] | null;
  assignee_id: string | null;
  assignee_name: string | null;
  due_date: string | null;
  due_time: string | null;
  created_at: string;
  updated_at: string | null;
  source_inbox_id: string | null;
  projects: ExportProjectEmbed;
  inbox: { ticket_id: string | null; first_response_at: string | null } | null;
};

const SELECT =
  "id, title, display_id, status, severity, assignees, assignee_id, assignee_name, due_date, due_time, created_at, updated_at, source_inbox_id, projects(project_id, external_project_id, name, customer_id), inbox(ticket_id, first_response_at)";

export async function GET(req: NextRequest) {
  const ctx = await readExportRequest(req.nextUrl);
  if (ctx instanceof NextResponse) return ctx;
  const { supabase, role, search, listFilters, today, createdFrom, createdTo, offset, params } = ctx;
  if (!(await deskCan(role, "desk.view_inbox"))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const statusSelected = parseStatusFilterParam(params.get("status"));
  let query = applyTicketListFilters(supabase.from("tickets").select(SELECT, { count: "exact" }), {
    statusSelected, search, listFilters, today,
  });
  if (createdFrom) query = query.gte("created_at", createdFrom);
  if (createdTo) query = query.lt("created_at", createdTo);
  const { data, count, error } = await query
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(offset, offset + EXPORT_PAGE_SIZE - 1);
  if (error) return exportFailed("tickets", error.message);

  const rows = (data ?? []) as unknown as TicketRow[];
  const total = count ?? 0;
  // Over the cap: answer before the per-row lookups, and send no rows.
  if (total > EXPORT_ROW_CAP) return tooManyResponse(total);

  const [{ hours, error: hoursError }, names] = await Promise.all([
    loadTicketHours(supabase, rows.map((r) => r.id)),
    loadProfileNames(rows.flatMap((r) => ticketAssigneeIds(r))),
  ]);
  if (hoursError) return exportFailed("tickets", hoursError);

  const origin = req.nextUrl.origin;
  const out: TicketExportRow[] = rows.map((t) => {
    const ids = ticketAssigneeIds(t);
    // Rows imported from Zoho may only carry the legacy `assignee_name` text.
    const assigneeNames = ids.length > 0 ? ids.map((id) => names.get(id) ?? "Unknown") : t.assignee_name ? [t.assignee_name] : [];
    return {
      id: t.id,
      displayId: t.display_id,
      title: t.title,
      projectName: t.projects?.name ?? null,
      customerId: t.projects?.customer_id ?? null,
      origin: t.source_inbox_id ? "desk" : "manual",
      deskTicketId: t.inbox?.ticket_id ?? null,
      status: t.status,
      severity: t.severity,
      assigneeNames,
      dueDate: t.due_date,
      dueTime: t.due_time,
      respondedAt: t.inbox?.first_response_at ?? null,
      hoursLogged: hours[t.id] ?? 0,
      createdAt: t.created_at,
      updatedAt: t.updated_at,
      link: absoluteItemLink(origin, t.projects, "ticket", t.display_id),
    };
  });

  return exportPageResponse(out, total, offset);
}
