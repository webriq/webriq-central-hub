import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/lib/supabase/admin";
import { parseListFilters, toDateKey, type ListFilters } from "@/lib/list-filters/params";
import { buildItemHref, buildProjectHref } from "@/lib/projects/deep-links";
import { EXPORT_PAGE_SIZE, parseCreatedParams, parseOffset } from "./created-range";
import type { ExportPage } from "./columns";

// Task 665 — shared plumbing for `/api/v2/exports/{tasks,tickets}`: session + role, the list page's own params, and the per-page
// display lookups. Rows themselves are always read with the session client, so RLS (client isolation, test data) applies
// exactly as on the list pages.

export type SessionClient = Awaited<ReturnType<typeof createClient>>;

export type ExportRequest = {
  supabase: SessionClient;
  role: string | null;
  search: string;
  listFilters: ListFilters;
  today: string;
  createdFrom: string | null;
  createdTo: string | null;
  offset: number;
  params: URLSearchParams;
};

/** Auth + param parsing; returns a ready response on 401/400. The role gate is the caller's (it differs per list). */
export async function readExportRequest(url: URL): Promise<ExportRequest | NextResponse> {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  if (!claims?.claims) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data: profile } = await supabase.from("profiles").select("role").eq("id", claims.claims.sub as string).maybeSingle();
  const params = url.searchParams;
  const created = parseCreatedParams(params);
  if ("error" in created) return NextResponse.json({ error: created.error }, { status: 400 });
  const offset = parseOffset(params.get("offset"));
  if (offset === null) return NextResponse.json({ error: "Invalid offset" }, { status: 400 });

  return {
    supabase,
    role: profile?.role ?? null,
    search: params.get("search")?.trim() ?? "",
    listFilters: parseListFilters(Object.fromEntries(params.entries())),
    // Same "today" as the list pages (server-local calendar date) so the Overdue filter matches.
    today: toDateKey(new Date()),
    createdFrom: created.from,
    createdTo: created.to,
    offset,
    params,
  };
}

/**
 * Display names for assignee ids. `profiles` RLS only lets a user read their own row, so this is the same documented
 * display-lookup exception as `getAssignableMembers()` / `_get-project-detail-data.ts`: names only, and only for ids taken
 * from rows the caller already read through RLS.
 */
export async function loadProfileNames(ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids)].filter(Boolean);
  const names = new Map<string, string>();
  for (let i = 0; i < unique.length; i += 500) {
    const { data, error } = await adminClient.from("profiles").select("id, full_name").in("id", unique.slice(i, i + 500));
    if (error) console.error("[exports] profile name lookup failed:", error.message);
    for (const p of data ?? []) if (p.full_name) names.set(p.id, p.full_name);
  }
  return names;
}

export type ExportProjectEmbed = { project_id: string | null; external_project_id: string | null; name: string; customer_id: string | null } | null;

/** Absolute task/ticket URL, or null when the project/display id is missing (same rule as the list's links). */
export function absoluteItemLink(origin: string, project: ExportProjectEmbed, kind: "task" | "ticket", displayId: string | null): string | null {
  const projectHref = buildProjectHref({ projectDisplayId: project?.project_id ?? null, isLegacy: !!project?.external_project_id });
  const href = buildItemHref(projectHref, kind, displayId);
  return href ? new URL(href, origin).toString() : null;
}

/** One page of rows; `nextOffset` is null once the last page has been sent. */
export function exportPageResponse<R>(rows: R[], total: number, offset: number): NextResponse {
  const next = offset + rows.length;
  const page: ExportPage<R> = { rows, total, nextOffset: rows.length === EXPORT_PAGE_SIZE && next < total ? next : null };
  return NextResponse.json(page);
}

/** Over `EXPORT_ROW_CAP`: no rows, and the panel asks for a narrower range. */
export function tooManyResponse(total: number): NextResponse {
  const page: ExportPage<never> = { rows: [], total, nextOffset: null, tooMany: true };
  return NextResponse.json(page);
}

export function exportFailed(kind: "tasks" | "tickets", message: string): NextResponse {
  console.error(`[exports/${kind}] query failed:`, message);
  return NextResponse.json({ error: `Could not load ${kind} for export` }, { status: 500 });
}
