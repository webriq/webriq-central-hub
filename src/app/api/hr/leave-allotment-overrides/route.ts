import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { guard, jsonError, parseBody } from "@/lib/hr/api";
import { overrideDeleteSchema, overrideSchema } from "@/lib/hr/schemas";

// Per-person allotment for one employee × allotment period (task 659). Managers only.
export async function PUT(req: Request) {
  const g = await guard("manager");
  if ("res" in g) return g.res;
  const body = await parseBody(req, overrideSchema);
  if ("res" in body) return body.res;
  const d = body.data;

  const supabase = await createClient();
  const { error } = await supabase.from("hr_leave_allotment_overrides").upsert(
    { employee_id: d.employeeId, period_id: d.periodId, days_allotted: d.daysAllotted, note: d.note ?? null, created_by: g.viewer.profileId },
    { onConflict: "employee_id,period_id" }
  );
  if (error) return jsonError("Couldn't save the allotment. Try again.", 500);
  return NextResponse.json({ ok: true });
}

// Back to the company-wide (or prorated) number.
export async function DELETE(req: Request) {
  const g = await guard("manager");
  if ("res" in g) return g.res;
  const body = await parseBody(req, overrideDeleteSchema);
  if ("res" in body) return body.res;

  const supabase = await createClient();
  const { error } = await supabase
    .from("hr_leave_allotment_overrides")
    .delete()
    .eq("employee_id", body.data.employeeId)
    .eq("period_id", body.data.periodId);
  if (error) return jsonError("Couldn't reset the allotment. Try again.", 500);
  return NextResponse.json({ ok: true });
}
