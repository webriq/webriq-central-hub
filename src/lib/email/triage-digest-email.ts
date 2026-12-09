// Task 603 — the AI triage daily review digest email (admins and PMs). Rendering lives in src/lib/desk/triage-digest.ts (pure, checked).
import { transporter, FROM } from "./mailer";
import { renderDigestEmail, type Digest } from "@/lib/desk/triage-digest";

export async function sendTriageDigestEmail(to: string, digest: Digest): Promise<void> {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "https://hub.webriq.com";
  const { subject, text, html } = renderDigestEmail(digest, appUrl);
  await transporter.sendMail({ from: FROM, to, subject, text, html });
}
