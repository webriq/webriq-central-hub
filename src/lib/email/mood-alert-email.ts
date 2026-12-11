// Task 596 — the mood alert email to a customer's PMs: an IRATE client, or a FRUSTRATED one on a HIGH/CRITICAL ticket. Same look as the
// escalation email (task 524). Only the mood quote from the client's email is included, never the body.
import { transporter, FROM } from "./mailer";
import { addressEmail, type TestSend } from "@/lib/escalation/email-test";

export type MoodAlert = { label: string; subject: string; mood: string; severity: string | null; quote: string; href: string };

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function buildMoodAlertEmail(a: MoodAlert, appUrl: string): { subject: string; text: string; html: string } {
  const link = a.href.startsWith("http") ? a.href : `${appUrl}${a.href}`;
  const sev = a.severity ? ` · ${a.severity.charAt(0)}${a.severity.slice(1).toLowerCase()}` : "";
  const subject = `[Hub] ${a.mood} client: ${a.label} ${a.subject}`.slice(0, 200);
  const text = [
    `A client sounds ${a.mood.toLowerCase()} on ${a.label}${sev}.`,
    "",
    a.subject,
    a.quote ? `“${a.quote}”` : "",
    "",
    link,
    "",
    "WebriQ Central Hub (AI triage, task 596)",
  ].filter((l, i, all) => l !== "" || all[i - 1] !== "").join("\n");
  const html = [
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F4F6FB;padding:32px 16px;font-family:Arial,Helvetica,sans-serif;"><tr><td align="center">`,
    `<table role="presentation" width="520" cellpadding="0" cellspacing="0" style="max-width:520px;width:100%;background:#FFFFFF;border-radius:14px;border:1px solid #E2E7F2;padding:28px 32px;">`,
    `<tr><td><p style="margin:0 0 12px;font-size:15px;color:#0B1533;">A client sounds <strong>${esc(a.mood.toLowerCase())}</strong> on ${esc(a.label)}${esc(sev)}.</p></td></tr>`,
    `<tr><td><p style="margin:0 0 8px;font-size:14px;color:#3A4565;"><a href="${esc(link)}" style="color:#0B1533;">${esc(a.subject)}</a></p></td></tr>`,
    a.quote ? `<tr><td><p style="margin:0;padding-left:10px;border-left:3px solid #E2E7F2;font-size:14px;color:#3A4565;">${esc(a.quote)}</p></td></tr>` : "",
    `<tr><td><p style="margin:20px 0 0;font-size:12px;color:#5F6A88;">WebriQ Central Hub · AI triage</p></td></tr>`,
    `</table></td></tr></table>`,
  ].join("");
  return { subject, text, html };
}

/** Task 615: with test (Settings "Send emails to" = only, or ESCALATION_EMAIL_TEST_TO) it goes to the redirect list, marked "[TEST for <name>]". */
export async function sendMoodAlertEmail(to: string, a: MoodAlert, test?: TestSend | null): Promise<void> {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "https://hub.webriq.com";
  const m = addressEmail(buildMoodAlertEmail(a, appUrl), to, test);
  await transporter.sendMail({ from: FROM, to: m.to, subject: m.subject, text: m.text, html: m.html });
}
