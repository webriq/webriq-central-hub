import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { hasPermission } from "@/lib/permissions/can";
import { loadPermissions } from "@/lib/permissions/load";
import { V2_ROUTES } from "@/config/constants";
import NewCustomerContent from "./_content";

export const metadata: Metadata = { title: "New Customer" };
export const dynamic = "force-dynamic";

// Task 509b — the form was open to every signed-in staff role and only the POST said 403.
export default async function OnboardCustomerPage() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims) redirect(V2_ROUTES.AUTH_LOGIN);

  const { data: profile } = await supabase.from("profiles").select("role").eq("id", data.claims.sub as string).maybeSingle();
  if (!profile?.role || !hasPermission(await loadPermissions(profile.role), "customers.create")) redirect("/customers");

  return <NewCustomerContent />;
}
