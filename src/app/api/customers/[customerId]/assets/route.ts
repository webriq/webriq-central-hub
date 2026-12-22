import { NextRequest, NextResponse } from "next/server";
import { canManageAssets } from "@/lib/customers/permissions";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/lib/supabase/admin";
import { ASSET_UPLOADER_SELECT, withUploaderName } from "@/lib/uploads/asset-uploader";
import { isHardBlockedFilename } from "@/config/attachment-types";
import { verifyStoredCustomerAsset, removeCustomerAssetObjectIfUnused, isOwnCustomerAssetPath, isIssuedCustomerAssetPath } from "@/lib/uploads/customer-asset-check";

async function getRequesterRole(supabase: Awaited<ReturnType<typeof createClient>>, userId: string) {
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", userId).maybeSingle();
  return profile?.role ?? null;
}

// allowed_user_ids is an additive, OR-combined grant on top of allowed_roles (sharing with
// a specific person doesn't require also matching a role) — see task 138.
function canSeeAsset(
  role: string | null, userId: string | null,
  allowedRoles: string[] | null, allowedUserIds: string[] | null
) {
  if (role === "admin" || role === "super_admin") return true;
  const noRoleRestriction = !allowedRoles || allowedRoles.length === 0;
  const noUserRestriction = !allowedUserIds || allowedUserIds.length === 0;
  if (noRoleRestriction && noUserRestriction) return true;
  const roleMatches = !noRoleRestriction && !!role && allowedRoles.includes(role);
  const userMatches = !noUserRestriction && !!userId && allowedUserIds.includes(userId);
  return roleMatches || userMatches;
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ customerId: string }> }
) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const myRole = await getRequesterRole(supabase, user.id);
    const { customerId } = await params;
    type AssetListRow = Record<string, unknown> & {
      allowed_roles: string[] | null;
      allowed_user_ids: string[] | null;
      uploader?: { full_name: string | null } | null;
    };
    let rows = null as AssetListRow[] | null;
    const first = await supabase
      .from("customer_assets")
      .select(ASSET_UPLOADER_SELECT)
      .eq("customer_id", customerId)
      .order("created_at", { ascending: true });
    let error = first.error;
    rows = first.data as unknown as AssetListRow[] | null;

    // Migration 096 may be unapplied (missing column/FK): retry without the uploader embed so
    // the listing still loads; uploader_name then falls back to null ("Unknown" in the UI).
    if (error) {
      console.warn("GET /api/customers/[customerId]/assets: uploader embed failed, retrying without it:", error.message);
      const retry = await supabase
        .from("customer_assets")
        .select("*")
        .eq("customer_id", customerId)
        .order("created_at", { ascending: true });
      rows = retry.data as unknown as AssetListRow[] | null;
      error = retry.error;
    }

    if (error) {
      console.error("GET /api/customers/[customerId]/assets error:", error);
      return NextResponse.json({ error: "Failed to fetch assets" }, { status: 500 });
    }

    const visible = (rows ?? [])
      .filter((a) => canSeeAsset(myRole, user.id, a.allowed_roles, a.allowed_user_ids))
      .map(({ uploader, ...a }) => ({ ...a, uploader_name: uploader?.full_name ?? null }));
    return NextResponse.json(visible);
  } catch (err) {
    console.error("GET /api/customers/[customerId]/assets unexpected error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ customerId: string }> }
) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    // Task 177 (#8) — file-type creation was already effectively staff-only (every caller
    // uploads via /upload/sign first, which gates on this same role set), but link/credential
    // assets skip that step and had zero server-side gating here — any authenticated user,
    // including client, could attach a fake credential/link to any customer_id.
    const myRole = await getRequesterRole(supabase, user.id);
    if (!(await canManageAssets(myRole, user.id, (await params).customerId))) {
      return NextResponse.json({ error: "Not permitted to create customer assets" }, { status: 403 });
    }

    const { customerId } = await params;
    const body = await request.json();
    const {
      type, label, value, masked, allowed_roles, allowed_user_ids,
      fields, file_path, file_name, file_size, file_mime_type, phase_number, project_id, folder_id,
    } = body as {
      type: "file" | "link" | "credential";
      label: string;
      value?: string;
      masked?: boolean;
      allowed_roles?: string[];
      allowed_user_ids?: string[];
      fields?: { label: string; value: string }[];
      file_path?: string;
      file_name?: string;
      file_size?: number;
      file_mime_type?: string;
      phase_number?: number;
      project_id?: string;
      folder_id?: string | null;
    };

    // Task 670 — a request refused here still leaves the browser-direct upload sitting in Storage. Remove it, but only
    // a path of the exact shape the upload route issues for this customer that no row registers (the helper re-checks that;
    // the caller names the path here, so older shapes and anything else are left alone).
    const refuse = async (message: string) => {
      if (isIssuedCustomerAssetPath(customerId, file_path)) {
        await removeCustomerAssetObjectIfUnused(adminClient, file_path, "POST /api/customers/[customerId]/assets refused register");
      }
      return NextResponse.json({ error: message }, { status: 400 });
    };

    if (!type || !label?.trim()) {
      return refuse("type and label are required");
    }
    if (!["file", "link", "credential"].includes(type)) {
      return refuse("Invalid asset type");
    }

    let cleanFields: { label: string; value: string }[] = [];
    if (type === "credential") {
      cleanFields = (fields ?? [])
        .filter((f) => f?.label?.trim() && f?.value?.trim())
        .map((f) => ({ label: f.label.trim(), value: f.value.trim() }));
      if (cleanFields.length === 0) {
        return refuse("At least one field is required for credential assets");
      }
    }
    if (type === "link" && !value?.trim()) {
      return refuse("value is required for link assets");
    }
    if (type === "file" && (!file_path || !file_name)) {
      return refuse("file_path and file_name are required for file assets");
    }
    // Task 350 — the storage path is server-generated by the upload/upload-sign route; never
    // register a path outside this customer's own tree (the client now sees the path explicitly).
    if (type === "file" && !isOwnCustomerAssetPath(customerId, file_path)) {
      return NextResponse.json({ error: "Invalid file path" }, { status: 400 });
    }

    // Task 669 — content check at the register step (browser-direct uploads never pass through a
    // handler, so this is where the bytes first become visible to the server). Reads only the first
    // 64 KB back from Storage; on a failure the object is deleted and no row is written.
    if (type === "file") {
      // A repeated register call for a path some row already uses must never delete that file.
      const { data: registered, error: registeredError } = await adminClient.from("customer_assets").select("id").eq("file_path", file_path!).limit(1);
      if (registeredError) {
        // Can't tell whether a row uses this file: never risk deleting it. The file stays; the upload can be retried.
        console.error("POST /api/customers/[customerId]/assets registered-path lookup error:", registeredError);
        return NextResponse.json({ error: "Couldn't verify the uploaded file right now. Please try again." }, { status: 500 });
      }
      const alreadyRegistered = !!registered?.length;
      if (isHardBlockedFilename(file_path!) || isHardBlockedFilename(file_name!)) {
        if (!alreadyRegistered) await adminClient.storage.from("customer-assets").remove([file_path!]);
        return NextResponse.json({ error: "This file type isn't allowed." }, { status: 400 });
      }
      const check = await verifyStoredCustomerAsset(adminClient, "customer-assets", file_path!, file_name!, file_mime_type, alreadyRegistered);
      if (!check.ok) {
        // Task 670 — a failed read-back says nothing about the file: answer 503 so the queue offers Retry (the object is
        // removed as before, so the retry uploads afresh and leaves nothing behind).
        if (check.transient) {
          return NextResponse.json({ error: `Couldn't verify ${file_name} right now — please try uploading it again.` }, { status: 503 });
        }
        return NextResponse.json({ error: `${file_name} was refused and removed: ${check.reason}` }, { status: 400 });
      }
    }

    const row = {
        customer_id: customerId,
        type,
        label: label.trim(),
        masked: masked ?? false,
        allowed_roles: allowed_roles && allowed_roles.length > 0 ? allowed_roles : null,
        allowed_user_ids: allowed_user_ids && allowed_user_ids.length > 0 ? allowed_user_ids : null,
        value: type === "link" ? value!.trim() : null,
        fields: type === "credential" ? cleanFields : null,
        file_path: type === "file" ? file_path : null,
        file_name: type === "file" ? file_name : null,
        file_size: type === "file" ? file_size ?? null : null,
        file_mime_type: type === "file" ? file_mime_type ?? null : null,
        phase_number: Number.isInteger(phase_number) ? phase_number : null,
        project_id: project_id ?? null,
        folder_id: folder_id ?? null,
    };
    let { data, error } = await supabase
      .from("customer_assets")
      .insert({ ...row, uploaded_by: user.id })
      .select()
      .single();

    // Migration 096 may be unapplied on this environment: 42703 (Postgres) or PGRST204 (PostgREST
    // schema cache) means `uploaded_by` doesn't exist. Retry once without it; the row then reads
    // back with no uploader ("Unknown" in the UI).
    if (error && (error.code === "42703" || error.code === "PGRST204")) {
      console.warn("POST /api/customers/[customerId]/assets: uploaded_by missing, retrying without it:", error.message);
      ({ data, error } = await supabase.from("customer_assets").insert(row).select().single());
    }

    if (error || !data) {
      console.error("POST /api/customers/[customerId]/assets error:", error);
      return NextResponse.json({ error: "Failed to create asset" }, { status: 500 });
    }

    return NextResponse.json(await withUploaderName(supabase, data), { status: 201 });
  } catch (err) {
    console.error("POST /api/customers/[customerId]/assets unexpected error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ customerId: string }> }
) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { customerId } = await params;
    const id = new URL(request.url).searchParams.get("id");
    if (!id) return NextResponse.json({ error: "id query param required" }, { status: 400 });

    const { data: existing, error: fetchError } = await supabase
      .from("customer_assets")
      .select("id, file_path, allowed_roles, allowed_user_ids")
      .eq("id", id)
      .eq("customer_id", customerId)
      .maybeSingle();

    if (fetchError) {
      console.error("DELETE /api/customers/[customerId]/assets lookup error:", fetchError);
      return NextResponse.json({ error: "Failed to delete asset" }, { status: 500 });
    }
    if (!existing) return NextResponse.json({ error: "Asset not found" }, { status: 404 });

    const myRole = await getRequesterRole(supabase, user.id);
    if (!(await canManageAssets(myRole, user.id, (await params).customerId))) {
      return NextResponse.json({ error: "Not permitted to delete customer assets" }, { status: 403 });
    }
    if (!canSeeAsset(myRole, user.id, existing.allowed_roles, existing.allowed_user_ids)) {
      return NextResponse.json({ error: "Not permitted to delete this asset" }, { status: 403 });
    }

    // Deleting an HTML mockup cascades (DB-level, on delete cascade via source_asset_id) to
    // its paired Mockup Build Spec MD row — but the cascade only removes the DB row, not the
    // storage object it points at. Capture that path before the delete so it can be cleaned
    // up from the bucket too, avoiding an orphaned file (task 199).
    const { data: pairedSpec, error: pairedLookupError } = await supabase
      .from("customer_assets")
      .select("file_path")
      .eq("source_asset_id", id)
      .eq("customer_id", customerId)
      .maybeSingle();

    if (pairedLookupError) {
      console.error("DELETE /api/customers/[customerId]/assets paired-spec lookup error:", pairedLookupError);
    }

    const { error } = await supabase
      .from("customer_assets")
      .delete()
      .eq("id", id)
      .eq("customer_id", customerId);

    if (error) {
      console.error("DELETE /api/customers/[customerId]/assets error:", error);
      return NextResponse.json({ error: "Failed to delete asset" }, { status: 500 });
    }

    // Task 670 — the row is gone; remove its stored file too, unless another row still uses the same path.
    // Storage trouble is logged and never fails the delete (the row is already deleted).
    const context = "DELETE /api/customers/[customerId]/assets";
    // Only inside this customer's own folder (a row can carry an imported or legacy path).
    if (isOwnCustomerAssetPath(customerId, existing.file_path)) {
      await removeCustomerAssetObjectIfUnused(adminClient, existing.file_path, context);
    }
    if (isOwnCustomerAssetPath(customerId, pairedSpec?.file_path) && pairedSpec!.file_path !== existing.file_path) {
      await removeCustomerAssetObjectIfUnused(adminClient, pairedSpec.file_path, `${context} paired-spec`);
    }

    return new NextResponse(null, { status: 204 });
  } catch (err) {
    console.error("DELETE /api/customers/[customerId]/assets unexpected error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
