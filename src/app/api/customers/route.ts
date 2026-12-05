import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/lib/supabase/admin";
import { generateCustomerId } from "@/lib/customers/generate-id";
import { validateCustomerCreate } from "@/lib/customers/validate";
import { roleCan } from "@/lib/customers/permissions";
import { upsertPrimaryContact } from "@/lib/customers/primary-contact";

export async function GET(request: NextRequest) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { searchParams } = new URL(request.url);
    const status = searchParams.get("status");
    const search = searchParams.get("search");
    const limit = parseInt(searchParams.get("limit") ?? "20", 10);
    const offset = parseInt(searchParams.get("offset") ?? "0", 10);

    let query = supabase
      .from("customers")
      .select("*, customer_products(*)")
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);

    if (status) {
      query = query.eq("status", status);
    }

    if (search) {
      query = query.ilike("company_name", `%${search}%`);
    }

    const { data, error } = await query;

    if (error) {
      console.error("GET /api/customers error:", error);
      return NextResponse.json({ error: "Failed to fetch customers" }, { status: 500 });
    }

    return NextResponse.json(data ?? []);
  } catch (err) {
    console.error("GET /api/customers unexpected error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { data: profile } = await adminClient.from("profiles").select("role").eq("id", user.id).maybeSingle();
    if (!(await roleCan(profile?.role, "customers.create"))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await request.json();

    // Validate
    const validation = validateCustomerCreate(body);
    if (!validation.valid) {
      return NextResponse.json({ error: "Validation failed", details: validation.errors }, { status: 400 });
    }

    // Generate unique customer_id
    const customerId = await generateCustomerId();

    const insertData = {
      customer_id: customerId,
      company_name: body.company_name.trim(),
      status: "onboarding",
    };

    // Use adminClient (secret) to bypass RLS for customer creation.
    // The user may not have an active session during onboarding form submission.
    const { data, error } = await adminClient
      .from("customers")
      .insert(insertData)
      .select()
      .single();

    if (error) {
      console.error("POST /api/customers error:", error);
      return NextResponse.json({ error: "Failed to create customer" }, { status: 500 });
    }

    const contactName = body.contact_name?.trim() ?? null;
    const contactEmail = body.contact_email?.trim() ?? null;
    if (contactName || contactEmail) {
      const { error: contactError } = await upsertPrimaryContact(adminClient, customerId, { name: contactName, email: contactEmail });
      if (contactError) console.error("POST /api/customers primary contact error:", contactError);
    }

    return NextResponse.json({ ...data, contact_name: contactName, contact_email: contactEmail }, { status: 201 });
  } catch (err) {
    console.error("POST /api/customers unexpected error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
