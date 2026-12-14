import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

// Task 662 — /api/me/* acts on the caller's own row only. Signed in, and not a client (A-5).
// Returns the session client + user id, or an error response.
export async function meGate(): Promise<
  { res: NextResponse } | { supabase: Awaited<ReturnType<typeof createClient>>; userId: string }
> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { res: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (!profile || profile.role === "client") return { res: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  return { supabase, userId: user.id };
}

/** PostgREST / Postgres codes for "table not there yet" (migration not applied). */
export const isMissingTable = (code?: string) => code === "42P01" || code === "PGRST205";
