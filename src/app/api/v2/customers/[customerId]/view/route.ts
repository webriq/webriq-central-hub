import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

// POST /api/v2/customers/[customerId]/view — task 535. Records that the current user picked this
// customer in the Projects › By customer panel (feeds its "Recent" group). `customerId` is the text
// cross-system key (WRQ-CLIENT-XXXX). Best-effort by design, like the project view route (task 416):
// the caller is a fire-and-forget beacon, so a recording failure (including migration 208 not being
// applied yet) returns 204. A customer the caller can't see (session client, RLS) is a 404.
export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ customerId: string }> }
) {
  const { customerId } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data: customer } = await supabase.from("customers").select("customer_id").eq("customer_id", customerId).maybeSingle();
  if (!customer) return NextResponse.json({ error: "Customer not found" }, { status: 404 });

  // record_customer_view isn't in the generated Database types until `supabase gen types` re-runs.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (supabase as any).rpc("record_customer_view", { p_customer_id: customer.customer_id });
  if (error) console.warn(`[customer-view] record failed for ${customerId}: ${error.message}`);
  return new NextResponse(null, { status: 204 });
}
