import type { createClient } from "@/lib/supabase/server";

type SessionClient = Awaited<ReturnType<typeof createClient>>;

// Embed used by the assets listing; needs migration 096 (customer_assets.uploaded_by).
export const ASSET_UPLOADER_SELECT = "*, uploader:profiles!customer_assets_uploaded_by_fkey(full_name)";

// POST/PATCH return the bare row, so attach `uploader_name` with a separate, non-fatal lookup.
// A failed lookup (or a row without `uploaded_by`, e.g. migration 096 unapplied) degrades to
// null, which the UI renders as "Unknown". Never retry the write itself.
export async function withUploaderName<T extends { uploaded_by?: string | null }>(
  supabase: SessionClient,
  row: T
): Promise<T & { uploader_name: string | null }> {
  if (!row.uploaded_by) return { ...row, uploader_name: null };
  const { data } = await supabase.from("profiles").select("full_name").eq("id", row.uploaded_by).maybeSingle();
  return { ...row, uploader_name: data?.full_name ?? null };
}
