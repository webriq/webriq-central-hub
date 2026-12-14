import { NextResponse } from "next/server";
import { z } from "zod";
import { adminClient } from "@/lib/supabase/admin";
import { todayInTz } from "@/lib/hr/dates";
import { isMissingTable, meGate } from "../_auth";

// Task 662 — the caller's own profile. Name goes through adminClient (profiles RLS lets only admins
// write, migration 048) for auth.uid() only, and the schema is strict: role, test flag, department etc.
// are rejected (400). Contact details go through the session client (own-row RLS, migration 241).

const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : typeof v === "string" ? v.trim() : v);

const patchSchema = z
  .object({
    fullName: z.string().trim().min(2, "Name needs at least 2 characters.").max(80, "Name is too long (80 max)."),
    mobilePhone: z.preprocess(blankToNull, z.string().regex(/^\+?[0-9 ()-]{7,20}$/, "Enter a phone number like +63 917 123 4567.").nullable()),
    secondaryEmail: z.preprocess(blankToNull, z.string().email("Enter a valid email address.").max(254).nullable()),
    birthdate: z.preprocess(
      blankToNull,
      z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date.").refine((d) => d >= "1900-01-01" && d <= todayInTz(), "Birthdate can't be in the future.").nullable()
    ),
    address: z.preprocess(blankToNull, z.string().max(500, "Address is too long (500 max).").nullable()),
  })
  .partial()
  .strict();

export async function PATCH(req: Request) {
  const g = await meGate();
  if ("res" in g) return g.res;
  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input." }, { status: 400 });
  const { fullName, ...rest } = parsed.data;

  if (fullName !== undefined) {
    const { error } = await adminClient.from("profiles").update({ full_name: fullName, updated_at: new Date().toISOString() }).eq("id", g.userId);
    if (error) return NextResponse.json({ error: "Couldn't save your name. Try again." }, { status: 500 });
    // A-2: leave notices and the calendar read hr_employees.full_name.
    const { error: hrErr } = await adminClient.from("hr_employees").update({ full_name: fullName }).eq("profile_id", g.userId);
    if (hrErr) console.error("[me/profile] hr_employees name sync failed:", hrErr.message);
  }

  const details = {
    ...(rest.mobilePhone !== undefined && { mobile_phone: rest.mobilePhone }),
    ...(rest.secondaryEmail !== undefined && { secondary_email: rest.secondaryEmail }),
    ...(rest.birthdate !== undefined && { birthdate: rest.birthdate }),
    ...(rest.address !== undefined && { address: rest.address }),
  };
  if (Object.keys(details).length) {
    const { error } = await g.supabase
      .from("profile_private_details")
      .upsert({ profile_id: g.userId, ...details, updated_at: new Date().toISOString() }, { onConflict: "profile_id" });
    if (error) {
      if (isMissingTable(error.code)) return NextResponse.json({ error: "Contact details aren't set up yet (migration 241)." }, { status: 503 });
      return NextResponse.json({ error: "Couldn't save your contact details. Try again." }, { status: 500 });
    }
  }
  return NextResponse.json({ ok: true });
}
