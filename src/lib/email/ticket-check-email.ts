// Task 625 — the Tickets daily check email. Rendering lives in src/lib/desk/ticket-check.ts (pure, checked).
import { transporter, FROM } from "./mailer";
import { renderDigestEmail, type Digest } from "@/lib/desk/ticket-check";
import { addressEmail, type TestSend } from "@/lib/escalation/email-test";

/** Task 615: with test (Settings "Send emails to" = only, or ESCALATION_EMAIL_TEST_TO) it goes to the redirect list, marked "[TEST for <name>]". */
export async function sendTicketCheckEmail(to: string, digest: Digest, canOpenList: boolean, test?: TestSend | null): Promise<void> {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "https://hub.webriq.com";
  const m = addressEmail(renderDigestEmail(digest, appUrl, canOpenList), to, test);
  await transporter.sendMail({ from: FROM, to: m.to, subject: m.subject, text: m.text, html: m.html });
}
