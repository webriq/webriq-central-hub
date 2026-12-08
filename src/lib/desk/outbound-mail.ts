// Shared by the Desk ticket reply (task 316/458) and forward (task 572) routes: recipient parsing and
// the HTML that wraps earlier messages into an outgoing email. Pure — no I/O.

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// Same rule the ticket page renders by (page.tsx isHtml). Every writer, Desk imports included,
// stamps source_meta.contentType, so no tag sniffing — that misread plain text like "<a@b.com>".
export function isHtmlBody(sourceMeta: unknown): boolean {
  return (sourceMeta as { contentType?: string } | null)?.contentType === "text/html";
}

const EMAIL_RE = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;
const MAX_RECIPIENTS = 20;

// Validates the optional to/cc/bcc string arrays: trims, lowercases-for-dedupe, and drops an
// address already present in an earlier list (To beats CC beats BCC) so no one gets it twice.
export function parseRecipients(
  body: Record<string, unknown>
): { to: string[] | null; cc: string[]; bcc: string[] } | { error: string } {
  const seen = new Set<string>();
  const lists: Record<"to" | "cc" | "bcc", string[] | null> = { to: null, cc: null, bcc: null };
  for (const field of ["to", "cc", "bcc"] as const) {
    const raw = body[field];
    if (raw === undefined) continue;
    if (!Array.isArray(raw) || raw.some((v) => typeof v !== "string")) {
      return { error: `"${field}" must be an array of email addresses` };
    }
    const list: string[] = [];
    for (const value of raw as string[]) {
      const email = value.trim();
      if (!EMAIL_RE.test(email)) return { error: `Invalid email address: ${email || "(empty)"}` };
      if (seen.has(email.toLowerCase())) continue;
      seen.add(email.toLowerCase());
      list.push(email);
    }
    lists[field] = list;
  }
  if (seen.size > MAX_RECIPIENTS) return { error: `At most ${MAX_RECIPIENTS} recipients per email` };
  return { to: lists.to, cc: lists.cc ?? [], bcc: lists.bcc ?? [] };
}

// A stored message body as email-safe HTML. Inline images point at relative, auth-gated Hub routes
// (inline-images.ts) that a mail client can't load — swap them for a placeholder rather than send
// broken-image boxes.
export function messageBodyHtml(body: string, isHtml: boolean): string {
  return isHtml
    ? body.replace(/<img\b[^>]*\bsrc=["']\/api\/[^"']*["'][^>]*>/gi, "[image]")
    : escapeHtml(body).replace(/\r?\n/g, "<br>");
}

export type ForwardedMessage = {
  author: string; // "Name <email>" or whatever is known
  createdAt: string;
  body: string;
  isHtml: boolean;
  to: string[] | null; // source_meta.recipients.to on Hub replies; null otherwise
  attachmentNames: string[];
};

export function forwardSubject(subject: string): string {
  return /^(fwd?|fw):/i.test(subject.trim()) ? subject : `Fwd: ${subject}`;
}

// Mail-client-style forward: optional staff note, then one "Forwarded message" block per message.
export function buildForwardHtml(input: { noteHtml: string; subject: string; messages: ForwardedMessage[] }): string {
  const blocks = input.messages.map((m) => {
    const header = [
      `From: ${escapeHtml(m.author)}`,
      `Date: ${escapeHtml(new Date(m.createdAt).toUTCString())}`,
      `Subject: ${escapeHtml(input.subject)}`,
      ...(m.to?.length ? [`To: ${escapeHtml(m.to.join(", "))}`] : []),
      ...(m.attachmentNames.length ? [`Attachments: ${escapeHtml(m.attachmentNames.join(", "))}`] : []),
    ].join("<br>");
    return (
      `<div>---------- Forwarded message ---------<br>${header}</div><br>` +
      `<div>${messageBodyHtml(m.body, m.isHtml)}</div>`
    );
  });
  return [input.noteHtml, ...blocks].filter(Boolean).join("<br><br>");
}
