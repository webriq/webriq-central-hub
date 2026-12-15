import { NextResponse } from "next/server";
import { verifySignatureAppRouter } from "@upstash/qstash/nextjs";
import { deliverScheduledReply } from "@/lib/desk/deliver-scheduled";

// Task 628 — QStash callback at a scheduled reply's exact send time. Signature-verified (QSTASH_CURRENT/NEXT_SIGNING_KEY), like the onboarding
// qstash-start route. Idempotent: the claim only succeeds for a row still 'scheduled' at THIS version, so a double delivery, a delivery that
// lost the race to the cron, a cancelled row and a delivery of an edited message's older version all answer 200 and do nothing.
export const maxDuration = 60;

async function handler(request: Request) {
  const body = await request.json().catch(() => ({}));
  const id = typeof body?.id === "string" ? body.id : "";
  const version = Number(body?.version);
  if (!/^[0-9a-f-]{36}$/i.test(id) || !Number.isInteger(version)) return NextResponse.json({ error: "Bad payload" }, { status: 400 });
  const result = await deliverScheduledReply(id, { version, requireDue: true });
  console.log("[desk-scheduled] qstash", id, JSON.stringify(result));
  return NextResponse.json(result); // 200 even on failed: the row records the failure; a QStash retry would only skip
}

export const POST = verifySignatureAppRouter(handler);
