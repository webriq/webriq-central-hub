import { NextResponse } from "next/server";
import { z } from "zod";
import { NOTIFICATION_TYPES } from "@/lib/notifications/types";
import { meGate } from "../_auth";

// Task 662 — the caller's per-type push mutes, in the existing notification_preferences table
// (migration 025, own-row RLS from 026). Only catalog types are accepted. `push` is always written
// explicitly: the 025 column default is false, which would otherwise mute by accident.

const putSchema = z.object({
  type: z.string().refine((t) => NOTIFICATION_TYPES.some((e) => e.type === t), "Unknown notification type."),
  push: z.boolean(),
}).strict();

export async function PUT(req: Request) {
  const g = await meGate();
  if ("res" in g) return g.res;
  const parsed = putSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input." }, { status: 400 });
  const { error } = await g.supabase
    .from("notification_preferences")
    .upsert({ profile_id: g.userId, event_type: parsed.data.type, push: parsed.data.push, in_app: true }, { onConflict: "profile_id,event_type" });
  if (error) return NextResponse.json({ error: "Couldn't save that setting. Try again." }, { status: 500 });
  return NextResponse.json({ ok: true });
}
