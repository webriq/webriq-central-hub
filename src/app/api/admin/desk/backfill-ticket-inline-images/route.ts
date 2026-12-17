// Task 664 — repairs tickets/tasks whose description or notes still point at Desk inline images
// (/api/desk/tickets/.../inline-images/...), which only people with Desk access can load. Each image is copied into
// `task-content` and the HTML is rewritten, via the same helper ticket create/PATCH now use.
//
// Manually triggered, admin-only, bounded, re-runnable (a repaired row no longer matches). adminClient because the run
// must reach every row; nothing is sent to anyone.
//
// Query params:
//   (default)        — dry run: report affected rows and image counts, write nothing
//   ?apply=1         — copy the images and update the rows
//   ?limit=N         — cap rows handled this call (default 25)
//   ?ticketId=<uuid> — only this ticket (tickets.id); skips the tasks scan
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/lib/supabase/admin";
import { findDeskInlineImageRefs, localizeDeskInlineImages } from "@/lib/desk/localize-inline-images";

const PAGE = 1000;
const DEFAULT_LIMIT = 25;
const FIELDS = ["description", "notes"] as const;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Kind = "ticket" | "task";
type Candidate = { kind: Kind; id: string; displayId: string | null; projectId: string; fields: Record<string, string | null> };
type RowReport = {
  kind: Kind;
  id: string;
  displayId: string | null;
  images: number;
  copied?: number;
  failed?: { field: string; url: string; reason: string }[];
  updated?: boolean;
  error?: string;
};

async function scan(kind: Kind, limit: number, ticketId: string | null): Promise<Candidate[]> {
  const out: Candidate[] = [];
  for (let from = 0; out.length < limit; from += PAGE) {
    let q = adminClient
      .from(kind === "ticket" ? "tickets" : "tasks")
      .select("id, display_id, project_id, description, notes")
      .or(FIELDS.map((f) => `${f}.ilike.%/inline-images/%`).join(","))
      .order("created_at", { ascending: false })
      .range(from, from + PAGE - 1);
    if (ticketId) q = q.eq("id", ticketId);
    const { data, error } = await q;
    if (error) throw new Error(`${kind} scan failed: ${error.message}`);
    const rows = (data ?? []) as unknown as Record<string, string | null>[];
    for (const row of rows) {
      if (out.length >= limit) break;
      const fields = Object.fromEntries(FIELDS.map((f) => [f, row[f] ?? null]));
      if (Object.values(fields).some((html) => findDeskInlineImageRefs(html).length > 0)) {
        out.push({ kind, id: row.id as string, displayId: row.display_id ?? null, projectId: row.project_id as string, fields });
      }
    }
    if (rows.length < PAGE) break;
  }
  return out;
}

export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data: profile } = await adminClient.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (profile?.role !== "admin" && profile?.role !== "super_admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const url = new URL(req.url);
  const apply = url.searchParams.get("apply") === "1" || url.searchParams.get("apply") === "true";
  const limitParam = Number(url.searchParams.get("limit"));
  const limit = Number.isInteger(limitParam) && limitParam > 0 ? limitParam : DEFAULT_LIMIT;
  const ticketId = url.searchParams.get("ticketId");
  if (ticketId && !UUID_RE.test(ticketId)) return NextResponse.json({ error: "Invalid ticketId" }, { status: 400 });

  let candidates: Candidate[];
  try {
    candidates = await scan("ticket", limit, ticketId);
    if (!ticketId && candidates.length < limit) candidates = candidates.concat(await scan("task", limit - candidates.length, null));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }

  const rows: RowReport[] = [];
  for (const c of candidates) {
    const images = Object.values(c.fields).reduce((n, html) => n + findDeskInlineImageRefs(html).length, 0);
    const report: RowReport = { kind: c.kind, id: c.id, displayId: c.displayId, images };
    rows.push(report);
    if (!apply) continue;

    const update: { description?: string | null; notes?: string | null } = {};
    report.copied = 0;
    report.failed = [];
    for (const [field, html] of Object.entries(c.fields)) {
      if (findDeskInlineImageRefs(html).length === 0) continue;
      const result = await localizeDeskInlineImages(adminClient, html, c.projectId);
      report.copied += result.copied;
      report.failed.push(...result.failed.map((f) => ({ field, ...f })));
      if (result.html !== html) update[field as "description" | "notes"] = result.html;
    }
    if (Object.keys(update).length === 0) {
      report.updated = false;
      continue;
    }
    const { error } = await adminClient.from(c.kind === "ticket" ? "tickets" : "tasks").update(update).eq("id", c.id);
    report.updated = !error;
    if (error) report.error = error.message;
  }

  return NextResponse.json({
    mode: apply ? "apply" : "dryRun",
    rowsFound: rows.length,
    imagesFound: rows.reduce((n, r) => n + r.images, 0),
    ...(apply && {
      rowsUpdated: rows.filter((r) => r.updated).length,
      imagesCopied: rows.reduce((n, r) => n + (r.copied ?? 0), 0),
      imagesFailed: rows.reduce((n, r) => n + (r.failed?.length ?? 0), 0),
    }),
    limitReached: rows.length >= limit,
    rows,
  });
}
