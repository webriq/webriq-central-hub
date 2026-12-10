import { NextResponse } from "next/server";
import { adminClient } from "@/lib/supabase/admin";
import { meGate } from "../_auth";

// Task 662 (A-4) — upload / remove the caller's own photo. ≤ 2 MB (well under the 4.5 MB Route Handler
// cap, so no signed-URL flow). adminClient: the user-avatars bucket is writable by admins only
// (migration 112); the path is always the caller's own id, never taken from the request.

const BUCKET = "user-avatars";
const MAX_BYTES = 2 * 1024 * 1024;
const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };

/** The caller's previous file in our bucket (`<id>.png` from the Zoho import, or `<id>/<ts>.<ext>`), if any. */
function ownObjectPath(url: string | null, userId: string): string | null {
  const path = url?.split(`/${BUCKET}/`)[1]?.split("?")[0];
  return path && (path === `${userId}.png` || path.startsWith(`${userId}/`)) ? path : null;
}

async function currentAvatar(userId: string): Promise<string | null> {
  const { data } = await adminClient.from("profiles").select("avatar_url").eq("id", userId).maybeSingle();
  return data?.avatar_url ?? null;
}

export async function POST(req: Request) {
  const g = await meGate();
  if ("res" in g) return g.res;
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "Choose an image to upload." }, { status: 400 });
  const ext = EXT[file.type];
  if (!ext) return NextResponse.json({ error: "Use a PNG, JPG or WebP image." }, { status: 400 });
  if (file.size > MAX_BYTES) return NextResponse.json({ error: "That image is over 2 MB. Pick a smaller one." }, { status: 400 });

  const previous = ownObjectPath(await currentAvatar(g.userId), g.userId);
  const path = `${g.userId}/${Date.now()}.${ext}`;
  const { error: upErr } = await adminClient.storage.from(BUCKET).upload(path, Buffer.from(await file.arrayBuffer()), { contentType: file.type });
  if (upErr) return NextResponse.json({ error: "Upload failed. Try again." }, { status: 500 });

  const { data: { publicUrl } } = adminClient.storage.from(BUCKET).getPublicUrl(path);
  const { error } = await adminClient.from("profiles").update({ avatar_url: publicUrl, updated_at: new Date().toISOString() }).eq("id", g.userId);
  if (error) {
    await adminClient.storage.from(BUCKET).remove([path]);
    return NextResponse.json({ error: "Couldn't save your photo. Try again." }, { status: 500 });
  }
  if (previous) await adminClient.storage.from(BUCKET).remove([previous]);
  return NextResponse.json({ avatarUrl: publicUrl });
}

export async function DELETE() {
  const g = await meGate();
  if ("res" in g) return g.res;
  const previous = ownObjectPath(await currentAvatar(g.userId), g.userId);
  const { error } = await adminClient.from("profiles").update({ avatar_url: null, updated_at: new Date().toISOString() }).eq("id", g.userId);
  if (error) return NextResponse.json({ error: "Couldn't remove your photo. Try again." }, { status: 500 });
  if (previous) await adminClient.storage.from(BUCKET).remove([previous]);
  return NextResponse.json({ avatarUrl: null });
}
