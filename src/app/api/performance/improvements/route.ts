import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { guardPerformance } from "@/lib/scorecard/guard";
import { periodForKey } from "@/lib/scorecard/compose";
import { periodFor } from "@/lib/scorecard/score";
import { mapImprovementError, textError, TITLE_MAX, UUID_RE } from "@/lib/scorecard/improvement-rpc";

// Improvements register (task 529, migration 227; 530 builds the page). Guarded by nav.team_performance (guardPerformance).
// Reads and writes use the SESSION client: RLS gives staff read, hides test rows from non-Test Users (is_test, set by the insert trigger
// from the submitter's profile, never by the caller), and lets a staff member insert only their OWN proposed / live entry.
const SELECT = "id, title, description, status, live_at, wiki_page_id, evidence, metric_before, metric_after, submitted_by, verified_by, verified_at, is_test, created_at, wiki_page:wiki_pages(title)";

type Row = { status: string; verified_at: string | null; is_test: boolean; wiki_page: { title: string } | { title: string }[] | null } & Record<string, unknown>;

// GET /api/performance/improvements?quarter=2027-Q1 (default: the current period; "2026-12-trial" is accepted) → (530 adds submitted_by_name / verified_by_name per item)
// { quarter, verified_count, target: 3, items }. items = the entries VERIFIED in that period plus every open (proposed / live) entry.
// verified_count is what the measure counts: verified in the period, test rows excluded (a Test User sees test rows in `items`).
export async function GET(req: NextRequest) {
  const guard = await guardPerformance();
  if (guard instanceof NextResponse) return guard;

  const key = req.nextUrl.searchParams.get("quarter");
  const period = key ? periodForKey(key) : periodFor(new Date());
  if (key && !period) return NextResponse.json({ error: "Unknown quarter" }, { status: 400 });
  if (!period || period.kind === "none") return NextResponse.json({ quarter: null, verified_count: 0, target: 3, items: [] });

  const supabase = await createClient();
  const from = `${period.start}T00:00:00+08:00`;
  const to = `${new Date(Date.parse(`${period.end}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)}T00:00:00+08:00`;
  const rows: Row[] = [];
  for (let start = 0; ; start += 1000) { // PostgREST truncates at 1000 rows silently: page until a short page
    const { data, error } = await supabase
      .from("improvements")
      .select(SELECT)
      .or(`status.neq.verified,and(verified_at.gte.${from},verified_at.lt.${to})`)
      .order("created_at", { ascending: false })
      .order("id")
      .range(start, start + 999);
    if (error) {
      const mapped = mapImprovementError(error);
      return NextResponse.json(mapped.body, { status: mapped.status });
    }
    rows.push(...((data ?? []) as unknown as Row[]));
    if (!data || data.length < 1000) break;
  }
  // Task 530: attribution names for the table. One session-client profiles read, display fields only; a failed lookup leaves names null.
  const people = [...new Set(rows.flatMap((r) => [r.submitted_by, r.verified_by]).filter((v): v is string => typeof v === "string"))];
  const names = new Map<string, string | null>();
  for (let i = 0; i < people.length; i += 500) {
    const { data: profiles, error: profileError } = await supabase.from("profiles").select("id, full_name").in("id", people.slice(i, i + 500));
    if (profileError) {
      console.error("[improvements] profile names:", profileError.message);
      break;
    }
    for (const p of profiles ?? []) names.set(p.id, p.full_name ?? null);
  }
  const nameOf = (id: unknown) => (typeof id === "string" ? (names.get(id) ?? null) : null);
  const items = rows.map(({ wiki_page, ...r }) => ({
    ...r,
    wiki_page_title: (Array.isArray(wiki_page) ? wiki_page[0]?.title : wiki_page?.title) ?? null, // null when the caller can't see the page
    submitted_by_name: nameOf(r.submitted_by),
    verified_by_name: nameOf(r.verified_by),
  }));
  const verified_count = items.filter((r) => r.status === "verified" && !r.is_test).length;
  return NextResponse.json({ quarter: period.key, verified_count, target: 3, items });
}

// POST /api/performance/improvements { title, description?, wiki_page_id?, status?: 'proposed' | 'live' } → 201 the new entry.
// Any staff member with nav.team_performance; submitted_by = the caller (RLS). Verification is a PATCH ([id]/route.ts).
export async function POST(req: NextRequest) {
  const guard = await guardPerformance();
  if (guard instanceof NextResponse) return guard;

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  const fields: Record<string, string> = {};
  const t = textError(body.title, true, TITLE_MAX);
  if (t) fields.title = t;
  const d = textError(body.description, false);
  if (d) fields.description = d;
  if (body.wiki_page_id != null && (typeof body.wiki_page_id !== "string" || !UUID_RE.test(body.wiki_page_id))) fields.wiki_page_id = "must be a page id";
  const status = body.status ?? "proposed";
  if (status !== "proposed" && status !== "live") fields.status = "must be proposed or live";
  if (Object.keys(fields).length) return NextResponse.json({ error: "invalid_fields", fields }, { status: 422 });

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("improvements")
    .insert({ title: body.title.trim(), description: body.description?.trim() || null, wiki_page_id: body.wiki_page_id ?? null, status, submitted_by: guard.userId })
    .select("id, title, description, status, live_at, wiki_page_id, submitted_by, is_test, created_at")
    .single();
  if (error) {
    const mapped = mapImprovementError(error);
    return NextResponse.json(mapped.body, { status: mapped.status });
  }
  return NextResponse.json(data, { status: 201 });
}
