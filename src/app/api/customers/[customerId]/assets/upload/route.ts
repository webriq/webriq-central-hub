import { NextRequest, NextResponse } from "next/server";
import { canManageAssets } from "@/lib/customers/permissions";
import { createClient } from "@/lib/supabase/server";
import { checkCustomerAssetBytes, isLegacyProjectSegment } from "@/lib/uploads/customer-asset-check";
import { adminClient } from "@/lib/supabase/admin";
import { ALLOWED_MIME_TYPES, MAX_FILE_SIZE, buildCustomerAssetPath } from "@/lib/uploads/customer-asset-storage";

// PREFER `POST ./sign` (task 350): it mints a signed upload URL so the browser PUTs the bytes
// straight to Storage, avoiding Vercel's ~4.5 MB Route Handler body cap that 413s this multipart
// route in production. This handler is kept for the legacy v2 onboarding wizard
// (`src/app/(hub)/projects/[classification]/[projectId]/_onboarding-wizard.tsx`), which still posts multipart
// from its own inline helper — migrating it is a documented follow-up.
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ customerId: string }> }
) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
    const myRole = profile?.role;
    if (!(await canManageAssets(myRole, user.id, (await params).customerId))) {
      return NextResponse.json({ error: "Not permitted to upload customer assets" }, { status: 403 });
    }

    const { customerId } = await params;
    const formData = await request.formData();
    const file = formData.get("file") as File | null;
    const projectId = formData.get("project_id") as string | null;
    // Task 670 — project_id becomes a path segment: a uuid or one safe segment such as a display id (the legacy wizard
    // sends `project.project_id ?? project.id`); never dots or slashes. The sign route stays uuid-only.
    if (projectId && !isLegacyProjectSegment(projectId)) {
      return NextResponse.json({ error: "Invalid project_id" }, { status: 400 });
    }

    if (!file) {
      return NextResponse.json({ error: "No file provided" }, { status: 400 });
    }
    if (!ALLOWED_MIME_TYPES.includes(file.type)) {
      return NextResponse.json(
        { error: `Unsupported file type: ${file.type}. Supported types: images (incl. ICO), PDF, Word docs, Excel spreadsheets, HTML, Markdown, plain text, CSV, XML, JS/TS, ZIP/RAR` },
        { status: 400 }
      );
    }
    if (file.size > MAX_FILE_SIZE) {
      return NextResponse.json(
        { error: `File size exceeds 200MB limit (${(file.size / (1024 * 1024)).toFixed(1)}MB)` },
        { status: 400 }
      );
    }

    // Server-generated path (shared with ./sign) — nested under project_id when the caller has a
    // project context so files are separated per-project in the bucket, flat customer-level path
    // otherwise. Existing stored file_path values are read as-is regardless of shape.
    const storagePath = buildCustomerAssetPath({ customerId, projectId, filename: file.name });

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    // Task 669 — content check before the bytes are stored (same helper as the register step).
    const check = await checkCustomerAssetBytes(buffer, file.name, file.type);
    if (!check.ok) {
      return NextResponse.json({ error: `${file.name} was refused: ${check.reason}` }, { status: 400 });
    }

    const { error: uploadError } = await adminClient.storage
      .from("customer-assets")
      .upload(storagePath, buffer, { contentType: file.type, upsert: false });

    if (uploadError) {
      console.error("Customer asset upload error:", uploadError);
      return NextResponse.json({ error: "Failed to upload file" }, { status: 500 });
    }

    // customer-assets is a private bucket — no public URL; the asset list fetches a
    // short-lived signed URL on demand via the file-url endpoint instead.
    return NextResponse.json(
      { path: storagePath, filename: file.name, size: file.size, mimeType: file.type },
      { status: 201 }
    );
  } catch (err) {
    console.error("POST /api/customers/[customerId]/assets/upload unexpected error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
