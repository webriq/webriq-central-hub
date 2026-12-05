import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/lib/supabase/admin";
import type { ProductName } from "@/types/hub";
import { roleCan } from "@/lib/customers/permissions";
import { asTestRole } from "@/lib/test-data";

const VALID_PRODUCTS: ProductName[] = ["StackShift", "PublishForge", "PipelineForge", "CiteForge"];

async function requireStaff(customerId: string): Promise<{ user: { id: string } } | NextResponse> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { data: profileRow } = await adminClient.from("profiles").select("role").eq("id", user.id).maybeSingle();
  const profile = await asTestRole(profileRow, user.id, { customerId }); // task 476
  if (!(await roleCan(profile?.role, "customers.manage_products"))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  return { user };
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ customerId: string }> }
) {
  try {
    const { customerId } = await params;
    const auth = await requireStaff(customerId);
    if (auth instanceof NextResponse) return auth;

    const body = await request.json();
    const productName = body.product_name as string;

    if (!productName || !VALID_PRODUCTS.includes(productName as ProductName)) {
      return NextResponse.json(
        { error: "Invalid product_name. Must be one of: StackShift, PublishForge, PipelineForge, CiteForge" },
        { status: 400 }
      );
    }

    // Verify customer exists
    const { data: customer, error: customerError } = await adminClient
      .from("customers")
      .select("customer_id")
      .eq("customer_id", customerId)
      .single();

    if (customerError || !customer) {
      return NextResponse.json({ error: "Customer not found" }, { status: 404 });
    }

    // Check if product already associated
    const { data: existing } = await adminClient
      .from("customer_products")
      .select("id")
      .eq("customer_id", customerId)
      .eq("product_name", productName)
      .maybeSingle();

    if (existing) {
      return NextResponse.json({ error: "Product already associated with this customer" }, { status: 409 });
    }

    const { data, error } = await adminClient
      .from("customer_products")
      .insert({
        customer_id: customerId,
        product_name: productName,
        product_instance_id: body.product_instance_id ?? null,
        status: "active",
        onboarding_complete: false,
        onboarding_data: {},
      })
      .select()
      .single();

    if (error) {
      console.error("POST /api/customers/[customerId]/products error:", error);
      return NextResponse.json({ error: "Failed to add product" }, { status: 500 });
    }

    return NextResponse.json(data, { status: 201 });
  } catch (err) {
    console.error("POST /api/customers/[customerId]/products unexpected error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ customerId: string }> }
) {
  try {
    const { customerId } = await params;
    const auth = await requireStaff(customerId);
    if (auth instanceof NextResponse) return auth;

    const { searchParams } = new URL(request.url);
    const productName = searchParams.get("product_name");

    if (!productName || !VALID_PRODUCTS.includes(productName as ProductName)) {
      return NextResponse.json(
        { error: "product_name query param is required and must be a valid product" },
        { status: 400 }
      );
    }

    const { error } = await adminClient
      .from("customer_products")
      .delete()
      .eq("customer_id", customerId)
      .eq("product_name", productName);

    if (error) {
      console.error("DELETE /api/customers/[customerId]/products error:", error);
      return NextResponse.json({ error: "Failed to remove product" }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("DELETE /api/customers/[customerId]/products unexpected error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
