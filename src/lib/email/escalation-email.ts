// Task 524 — one escalation email per recipient per run: new risk raises plus the daily overdue digest, linked to the items.
import { transporter, FROM } from "./mailer";
import { emailAddressee, markTestEmail, testName } from "@/lib/escalation/email-test";

export type EscalationEmailItem = { title: string; level: string; digest: boolean; href: string | null };

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const LABEL: Record<string, string> = { stale: "Stale", high_risk: "High risk", critical: "Critical", overdue: "Overdue", all_hands: "All hands" };
const label = (level: string) => LABEL[level] ?? level;

export function buildEscalationEmail(items: readonly EscalationEmailItem[], appUrl: string): { subject: string; text: string; html: string } {
  const abs = (href: string | null) => (href ? (href.startsWith("http") ? href : `${appUrl}${href}`) : null);
  const subject = items.length === 1 ? `[Hub] ${label(items[0].level)}: ${items[0].title}` : `[Hub] ${items.length} items need attention`;
  const text = [
    "These items need attention:",
    "",
    ...items.map((i) => `- ${label(i.level)}${i.digest ? " (still overdue)" : ""}: ${i.title}${abs(i.href) ? ` ${abs(i.href)}` : ""}`),
    "",
    "WebriQ Central Hub",
  ].join("\n");
  const rows = items.map((i) => {
    const link = abs(i.href);
    const name = link ? `<a href="${esc(link)}" style="color:#0B1533;">${esc(i.title)}</a>` : esc(i.title);
    return `<tr><td style="padding:8px 0;border-bottom:1px solid #E2E7F2;font-size:14px;color:#3A4565;"><strong>${esc(label(i.level))}</strong>${i.digest ? " (still overdue)" : ""}: ${name}</td></tr>`;
  });
  const html = [
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F4F6FB;padding:32px 16px;font-family:Arial,Helvetica,sans-serif;"><tr><td align="center">`,
    `<table role="presentation" width="520" cellpadding="0" cellspacing="0" style="max-width:520px;width:100%;background:#FFFFFF;border-radius:14px;border:1px solid #E2E7F2;padding:28px 32px;">`,
    `<tr><td><p style="margin:0 0 16px;font-size:15px;color:#0B1533;">These items need attention:</p></td></tr>`,
    ...rows,
    `<tr><td><p style="margin:20px 0 0;font-size:12px;color:#5F6A88;">WebriQ Central Hub</p></td></tr>`,
    `</table></td></tr></table>`,
  ].join("");
  return { subject, text, html };
}

/** Task 613/614: `test` = test mode (the env override or Settings "only these addresses"): ONE email, to every address in `test.to`,
 *  marked with who it was meant for. */
export async function sendEscalationEmail(to: string, items: readonly EscalationEmailItem[], test?: { to: readonly string[]; fullName: string | null }): Promise<void> {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "https://hub.webriq.com";
  const built = buildEscalationEmail(items, appUrl);
  const { subject, text, html } = test ? markTestEmail(built, testName(test.fullName, to), to) : built;
  await transporter.sendMail({ from: FROM, to: emailAddressee(to, test?.to ?? null), subject, text, html });
}
