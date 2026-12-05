import { Metadata } from "next";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { effectiveProjectRole, getSettingsViewer } from "@/lib/test-data";
import CustomerProfileClient from "./client";

export const dynamic = "force-dynamic";

interface CustomerProfilePageProps {
  params: Promise<{ customerId: string }>;
}

export async function generateMetadata({ params }: CustomerProfilePageProps): Promise<Metadata> {
  const { customerId } = await params;
  try {
    const supabase = await createClient();
    const { data: customer } = await supabase
      .from("customers")
      .select("company_name")
      .eq("customer_id", customerId)
      .single();

    return {
      title: customer ? `${customer.company_name} - Customer Profile` : "Customer Not Found",
    };
  } catch {
    return { title: "Customer Profile" };
  }
}

export default async function CustomerProfilePage({ params }: CustomerProfilePageProps) {
  const { customerId } = await params;
  const supabase = await createClient();

  const { data: customer, error } = await supabase
    .from("customers")
    .select("*, customer_products(*)")
    .eq("customer_id", customerId)
    .single();

  if (error || !customer) {
    notFound();
  }

  // A Test User acts as pm on a test customer (task 476), so the buttons match what the API will allow.
  const { data: claims } = await supabase.auth.getClaims();
  const viewer = claims?.claims?.sub ? await getSettingsViewer(claims.claims.sub as string) : null;
  const role = viewer ? effectiveProjectRole(viewer, (customer as { is_test?: boolean }).is_test === true) : null;

  return (
    <div className="px-4 sm:px-8 py-6 max-w-240 mx-auto">
      <CustomerProfileClient
        customer={customer}
        zohoPortalName={process.env.NEXT_PUBLIC_ZOHO_PORTAL_NAME ?? ""}
        role={role}
      />
    </div>
  );
}
