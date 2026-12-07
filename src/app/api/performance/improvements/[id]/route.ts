import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { guardPerformance } from "@/lib/scorecard/guard";
import { mapImprovementError, textError, UUID_RE } from "@/lib/scorecard/improvement-rpc";

// PATCH /api/performance/improvements/[id] (task 529). Two payloads, each one SECURITY DEFINER RPC from migration 227, called with the
// SESSION client so auth.uid() is the caller; the rules live in the database and are re-checked there:
//   { status: 'live' }  → set_improvement_live(id): the submitter, or pm / admin / super_admin (403 not_permitted otherwise).
//   { verify: { evidence, metric_before, metric_after, wiki_page_id? } } → verify_improvement(...): needs performance.verify_improvement
//      (task 520; 403 not_permitted), not the submitter (403 own_submission), the entry must be live (422 not_live), every field present
//      (422 missing_fields with `fields`; wiki_page_id may come from the entry). 404 not_found (incl. test rows for non-Test Users),
//      409 already_verified, 503 when migration 227 is not applied.
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await guardPerformance();
  if (guard instanceof NextResponse) return guard;

  const { id } = await params;
  if (!UUID_RE.test(id)) return NextResponse.json({ error: "Invalid id" }, { status: 400 });
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });

  const supabase = await createClient();

  if (body.status !== undefined) {
    if (body.verify !== undefined) return NextResponse.json({ error: "Send either status or verify, not both" }, { status: 400 });
    if (body.status !== "live") return NextResponse.json({ error: "invalid_fields", fields: { status: "only 'live' can be set here; verify with { verify }" } }, { status: 422 });
    const { data, error } = await supabase.rpc("set_improvement_live", { p_id: id });
    if (error) {
      const mapped = mapImprovementError(error);
      return NextResponse.json(mapped.body, { status: mapped.status });
    }
    return NextResponse.json(data);
  }

  const v = body.verify;
  if (!v || typeof v !== "object") return NextResponse.json({ error: "Send { status: 'live' } or { verify: { … } }" }, { status: 400 });
  const fields: Record<string, string> = {};
  for (const f of ["evidence", "metric_before", "metric_after"] as const) {
    const e = textError(v[f], true);
    if (e) fields[f] = e;
  }
  if (v.wiki_page_id != null && (typeof v.wiki_page_id !== "string" || !UUID_RE.test(v.wiki_page_id))) fields.wiki_page_id = "must be a page id";
  if (Object.keys(fields).length) return NextResponse.json({ error: "missing_fields", fields }, { status: 422 });

  const { data, error } = await supabase.rpc("verify_improvement", {
    p_id: id,
    p_evidence: v.evidence,
    p_metric_before: v.metric_before,
    p_metric_after: v.metric_after,
    p_wiki_page_id: v.wiki_page_id ?? null,
  });
  if (error) {
    const mapped = mapImprovementError(error);
    return NextResponse.json(mapped.body, { status: mapped.status });
  }
  return NextResponse.json(data);
}
