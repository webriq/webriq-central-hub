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

// Batch lookup for tables whose `uploaded_by` references auth.users (so PostgREST can't embed
// profiles), e.g. `attachments`. One RLS-scoped query; a failed lookup returns an empty map, so
// every row degrades to "Unknown" instead of failing the listing.
export async function uploaderNamesById(
  supabase: SessionClient,
  ids: (string | null | undefined)[]
): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((id): id is string => !!id))];
  const names = new Map<string, string>();
  if (unique.length === 0) return names;
  const { data } = await supabase.from("profiles").select("id, full_name").in("id", unique);
  for (const p of data ?? []) if (p.full_name) names.set(p.id, p.full_name);
  return names;
}
