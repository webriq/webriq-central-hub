// Task 641 — the Desk "due today" reminder email. Rendering lives in src/lib/desk/due-today.ts (pure, checked).
import { transporter, FROM } from "./mailer";
import { renderReminderEmail, type Groups } from "@/lib/desk/due-today";
import { addressEmail, type TestSend } from "@/lib/escalation/email-test";

/** Task 615: with test (Settings "Send emails to" = only, or ESCALATION_EMAIL_TEST_TO) it goes to the redirect list, marked "[TEST for <name>]". */
export async function sendDueTodayEmail(to: string, groups: Groups, todayYmd: string, test?: TestSend | null): Promise<void> {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "https://hub.webriq.com";
  const m = addressEmail(renderReminderEmail(groups, appUrl, todayYmd), to, test);
  await transporter.sendMail({ from: FROM, to: m.to, subject: m.subject, text: m.text, html: m.html });
}
