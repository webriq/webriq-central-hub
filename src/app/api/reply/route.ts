import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import { z } from "zod";
import { generateReplyDraft } from "@/lib/ai/reply";

const PostSchema = z.object({
  classificationId: z.string().min(1),
  customerId: z.string().min(1),
  executionRecordId: z.string().uuid(),
  whatWasDone: z.string().min(1),
});

export async function POST(req: NextRequest) {
  // Internal route — fails closed (task 546): without REPLY_SECRET configured it refuses to run,
  // and the shared secret is compared timing-safe.
  const secret = process.env.REPLY_SECRET;
  if (!secret) {
    console.error("[reply] REPLY_SECRET is not configured");
    return NextResponse.json({ error: "Reply endpoint not configured" }, { status: 503 });
  }
  const provided = Buffer.from(req.headers.get("x-reply-secret") ?? "");
  const expected = Buffer.from(secret);
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json().catch(() => null);
  const parsed = PostSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  try {
    await generateReplyDraft(parsed.data);
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[reply] generateReplyDraft failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Reply generation failed" }, { status: 500 });
  }
}
