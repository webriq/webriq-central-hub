// Zoho Mail API client (task 318) — replaces Resend as the ticketing email provider.
// helpdesk@webriq.us already lives in Zoho Mail; this polls/sends against Zoho Mail's
// own REST API instead of routing through Resend, eliminating the receiving/sending
// domain-verification blockers tasks 303/316 were stuck on. Separate from src/lib/zoho/index.ts
// (Projects/Desk) in refresh token only (ZOHO_MAIL_REFRESH_TOKEN) — per task 318's Open
// Decision 3, adding/rotating a Mail scope never requires re-touching the already-working
// Projects/Desk token. Client ID/secret are intentionally the SAME as ZOHO_CLIENT_ID/
// ZOHO_CLIENT_SECRET: Zoho allows only one Self Client per account, so both tokens are minted
// from it — a second pair of client env vars would just duplicate the existing ones, a real
// drift risk if the secret is ever rotated in the Zoho console and only one copy gets updated.
// Only the refresh token differs, since each authorization-code exchange (different scopes)
// mints an independent token off the same client.
//
// UNVERIFIED AT IMPLEMENTATION TIME — confirm against a live account before relying on this in
// production (task 318 Open Decisions 1-2 called this out explicitly):
//   - Body field names for Get Email Content (getMessageDetail) — docs show `data.content`;
//     the other fallbacks are kept defensively. Task 456 confirmed this endpoint never returns
//     attachments; those come from Get Attachment Info (getAttachmentInfo) and are downloaded via
//     Get Attachment Content (downloadAttachment) — both confirmed against Zoho's docs.
//   - Reply response's own messageId field name.
//   - Published rate/credit limits — not found; the poll cron interval should be revisited
//     once real limits are confirmed.

import { parseRetryAfter, shouldWaitInline } from "@/lib/zoho/rate-limit";

const ZOHO_MAIL_API_BASE = process.env.ZOHO_MAIL_API_BASE_URL ?? "https://mail.zoho.com";

function requireAccountId(): string {
  const accountId = process.env.ZOHO_MAIL_ACCOUNT_ID;
  if (!accountId) throw new Error("ZOHO_MAIL_ACCOUNT_ID is not configured");
  return accountId;
}

// Module-level token cache — mirrors src/lib/zoho/index.ts's getZohoAccessToken() pattern.
// Client ID/secret are the same ZOHO_CLIENT_ID/ZOHO_CLIENT_SECRET the Projects/Desk
// integration uses (see file header) — only the refresh token is Mail-specific.
let _tokenCache: { value: string; expiresAt: number } | null = null;
let _tokenRefreshPromise: Promise<string> | null = null;

export async function getZohoMailAccessToken(): Promise<string> {
  if (_tokenCache && Date.now() < _tokenCache.expiresAt - 60_000) {
    return _tokenCache.value;
  }
  if (_tokenRefreshPromise) return _tokenRefreshPromise;

  _tokenRefreshPromise = (async () => {
    try {
      const clientId = process.env.ZOHO_CLIENT_ID;
      const clientSecret = process.env.ZOHO_CLIENT_SECRET;
      const refreshToken = process.env.ZOHO_MAIL_REFRESH_TOKEN;

      if (!clientId || !clientSecret || !refreshToken) {
        console.warn(
          "[zoho-mail] OAuth env vars not configured (ZOHO_CLIENT_ID, ZOHO_CLIENT_SECRET, ZOHO_MAIL_REFRESH_TOKEN) — skipping"
        );
        return "";
      }

      const res = await fetch("https://accounts.zoho.com/oauth/v2/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          client_id: clientId,
          client_secret: clientSecret,
          refresh_token: refreshToken,
        }),
      });

      if (!res.ok) {
        console.error("[zoho-mail] token refresh failed:", res.status, await res.text());
        return "";
      }

      const json = await res.json();
      const token = (json.access_token as string) ?? "";
      const expiresIn = (json.expires_in as number) ?? 3600;

      if (token) {
        _tokenCache = { value: token, expiresAt: Date.now() + expiresIn * 1_000 };
      }
      return token;
    } finally {
      _tokenRefreshPromise = null;
    }
  })();

  return _tokenRefreshPromise;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// Thin fetch wrapper: 401 -> force-refresh token and retry once; 429 -> respect
// Retry-After and retry once. Mirrors fetchZohoWithRetry's shape (src/lib/zoho/index.ts)
// without the Projects-specific rolling-throttle handling, which is a distinct Zoho Projects
// error shape that doesn't apply here.
async function zohoMailFetch(path: string, init?: RequestInit, retriesLeft = 1): Promise<Response> {
  const token = await getZohoMailAccessToken();
  if (!token) throw new Error("Zoho Mail OAuth is not configured — cannot call Zoho Mail API");

  const res = await fetch(`${ZOHO_MAIL_API_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Zoho-oauthtoken ${token}`,
      Accept: "application/json",
      "Content-Type": "application/json",
      ...init?.headers,
    },
  });

  if (res.status === 429 && retriesLeft > 0) {
    const retryAfter = parseRetryAfter(res.headers.get("Retry-After"));
    // Task 610 — never sleep a long Retry-After inside the request (the function would time out at 300 s).
    // Return the 429: every caller throws on a non-OK response, and email-poll stops without moving its cursor.
    if (!shouldWaitInline(retryAfter)) {
      console.warn(`[zoho-mail] 429 — Retry-After ${retryAfter}s is too long to wait; giving up this call`);
      return res;
    }
    console.log(`[zoho-mail] 429 — waiting ${retryAfter}s`);
    await sleep(retryAfter * 1000);
    return zohoMailFetch(path, init, retriesLeft - 1);
  }
  if (res.status === 401 && retriesLeft > 0) {
    console.log("[zoho-mail] 401 — forcing token refresh and retrying");
    _tokenCache = null;
    return zohoMailFetch(path, init, retriesLeft - 1);
  }
  return res;
}

export type ZohoMailMessageSummary = {
  messageId: string;
  threadId: string;
  folderId: string;
  subject: string;
  fromAddress: string;
  fromName: string; // sender display name ("" when the From is a bare address) — task 327 intake filter
  fromRaw: string; // decoded "Name <addr>" form, kept for logging/debugging
  toAddress?: string; // first bare recipient address — used to match Sent-folder messages to a ticket (task 441)
  receivedTime: string; // epoch ms, as a string per Zoho's List Emails response
  hasAttachment: boolean;
};

// Zoho Mail's from/to address fields are HTML-entity-encoded display strings
// (e.g. "&quot;rebecca&quot;&lt;rebecca@zylker.com&gt;") — decode before use.
export function decodeHtmlEntities(raw: string): string {
  return raw.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}

// Unwrap a "Name <addr>" display form to the bare address, if present.
export function extractEmailAddress(raw: string): string {
  const match = raw.match(/<([^>]+)>/);
  return (match ? match[1] : raw).trim();
}

// The display-name half of a "Name <addr>" form — "" when the From is a bare address
// (task 327). Quotes around the name are stripped.
export function extractDisplayName(raw: string): string {
  const m = raw.match(/^\s*(.*?)\s*<[^>]+>\s*$/);
  if (!m) return "";
  return m[1].replace(/^["']|["']$/g, "").trim();
}

// Lists messages in a folder, optionally filtered to those received after `sinceReceivedTime`
// (epoch ms as a string — the poll cursor). Zoho's List Emails endpoint has no server-side
// "since" filter, so this pages newest-first and filters client-side (see the paging note below).
export async function listNewMessages(params: {
  folderId: string;
  sinceReceivedTime?: string | null;
  limit?: number;
}): Promise<ZohoMailMessageSummary[]> {
  const accountId = requireAccountId();
  const pageSize = params.limit ?? 100;
  const since = params.sinceReceivedTime ? Number(params.sinceReceivedTime) : null;

  const messages: ZohoMailMessageSummary[] = [];
  // Task 441 — with no sort params Zoho returned the OLDEST messages first (a live Sent listing
  // came back from June 2025), so a fixed window never reached new mail. Ask for newest-first
  // explicitly (UNVERIFIED param names: sortBy=date, sortorder=false = descending; check that
  // the first row's receivedTime is recent) and page back with `start` (1-based offset) until a
  // page reaches the cursor. The page cap bounds a runaway; no cursor = a single page.
  const MAX_PAGES = since == null ? 1 : 10;
  for (let page = 0; page < MAX_PAGES; page++) {
    const qs = new URLSearchParams({
      folderId: params.folderId,
      limit: String(pageSize),
      start: String(page * pageSize + 1),
      status: "all",
      sortBy: "date",
      sortorder: "false",
    });
    const res = await zohoMailFetch(`/api/accounts/${accountId}/messages/view?${qs.toString()}`, { method: "GET" });
    if (!res.ok) {
      throw new Error(`Zoho Mail list messages failed: HTTP ${res.status} ${await res.text().catch(() => "")}`);
    }

    const json = await res.json();
    const rows = (json.data ?? []) as Record<string, string>[];
    if (rows.length === 0) break;

    let reachedCursor = false;
    for (const r of rows) {
      // Sent-folder rows may carry only sentDateInGMT (UNVERIFIED against a live Sent listing).
      const receivedTime = r.receivedTime ?? r.sentDateInGMT;
      if (since != null && Number(receivedTime) <= since) {
        reachedCursor = true;
        continue;
      }
      messages.push({
        messageId: r.messageId,
        // Zoho only assigns a threadId once a reply actually exists on a message — a brand-new,
        // never-replied-to message has no threadId field at all. But once a thread does form,
        // Zoho sets it to the root message's own messageId (observed: a reply's threadId equals
        // the original message's messageId, and the original's own threadId becomes identical to
        // its messageId once it has a reply). Defaulting to our own messageId here means every
        // ticket's stored zoho_mail_thread_id already equals whatever a future reply's real
        // threadId will be — no need to wait for Zoho to backfill it.
        threadId: r.threadId || r.messageId,
        folderId: r.folderId ?? params.folderId,
        subject: r.subject || "(no subject)",
        fromAddress: extractEmailAddress(decodeHtmlEntities(r.fromAddress ?? "")),
        fromName: extractDisplayName(decodeHtmlEntities(r.fromAddress ?? "")),
        fromRaw: decodeHtmlEntities(r.fromAddress ?? ""),
        toAddress: r.toAddress ? extractEmailAddress(decodeHtmlEntities(r.toAddress).split(/[,;]/)[0]) : undefined,
        receivedTime,
        hasAttachment: r.hasAttachment === "1" || r.hasAttachment === "true",
      });
    }
    if (reachedCursor || rows.length < pageSize) break;
  }

  // Oldest first, so the poll route can advance its cursor incrementally as it processes each.
  return messages.sort((a, b) => Number(a.receivedTime) - Number(b.receivedTime));
}

export type ZohoMailMessageDetail = {
  htmlContent: string | null;
  textContent: string | null;
  attachments: { attachmentId: string; fileName: string; size: number }[];
};

export async function getMessageDetail(messageId: string, folderId: string): Promise<ZohoMailMessageDetail> {
  const accountId = requireAccountId();
  const res = await zohoMailFetch(`/api/accounts/${accountId}/folders/${folderId}/messages/${messageId}/content`, {
    method: "GET",
  });
  if (!res.ok) {
    throw new Error(`Zoho Mail get message content failed: HTTP ${res.status} ${await res.text().catch(() => "")}`);
  }

  const json = await res.json();
  const data = json.data ?? {};
  // Docs show `data.content`; the other variants are kept defensively (see file header).
  const htmlContent = (data.content ?? data.htmlContent ?? null) as string | null;
  const textContent = (data.textContent ?? data.plainContent ?? null) as string | null;

  return { htmlContent, textContent, attachments: await getAttachmentInfo(messageId, folderId) };
}

// The /content endpoint returns only { messageId, content } — never attachments, so every
// polled email used to land with zero. Attachment ids come from Get Email Attachment Info
// (zoho.com/mail/help/api/get-attach-info.html). `inline` (cid images) is ignored here; those
// are still resolved via IMAP (task 321).
export async function getAttachmentInfo(
  messageId: string,
  folderId: string
): Promise<ZohoMailMessageDetail["attachments"]> {
  const accountId = requireAccountId();
  const res = await zohoMailFetch(`/api/accounts/${accountId}/folders/${folderId}/messages/${messageId}/attachmentinfo`, {
    method: "GET",
  });
  if (!res.ok) {
    throw new Error(`Zoho Mail get attachment info failed: HTTP ${res.status} ${await res.text().catch(() => "")}`);
  }
  const json = await res.json();
  const rows = (json.data?.attachments ?? []) as { attachmentId: string; attachmentName: string; attachmentSize: number }[];
  return rows.map((a) => ({
    attachmentId: String(a.attachmentId),
    fileName: a.attachmentName || "attachment",
    size: Number(a.attachmentSize ?? 0),
  }));
}

export type ZohoMailMessageMetadata = {
  receivedTime: string | null; // epoch ms as a string, matching ZohoMailMessageSummary
  fromAddress: string | null; // bare address
  rfc822MessageId: string | null; // the original RFC822 Message-ID header, angle brackets stripped
};

// Metadata for a single already-known message id (task 322 backfill correlation). The forward
// poll path gets receivedTime/fromAddress straight off listNewMessages(); a stored
// ticket_messages row only has the Zoho messageId, so this re-derives the correlation inputs.
// Field names are UNVERIFIED against live docs (same caveat as getMessageDetail — see file
// header): parsed defensively across the plausible variants, and against a `headers`/`header`
// map if Zoho returns one. Callers treat a null field as "correlation input unavailable", not
// an error.
export async function getMessageMetadata(messageId: string, folderId: string): Promise<ZohoMailMessageMetadata> {
  const accountId = requireAccountId();
  const res = await zohoMailFetch(
    `/api/accounts/${accountId}/folders/${folderId}/messages/${messageId}/details`,
    { method: "GET" }
  );
  if (!res.ok) {
    throw new Error(`Zoho Mail get message metadata failed: HTTP ${res.status} ${await res.text().catch(() => "")}`);
  }

  const json = await res.json();
  const data = (json.data ?? {}) as Record<string, unknown>;

  const receivedRaw = data.receivedTime ?? data.receivedDate ?? data.sentDateInGMT ?? data.time ?? null;
  const receivedTime = receivedRaw != null ? String(receivedRaw) : null;

  const fromRaw = (data.fromAddress ?? data.sender ?? data.from ?? "") as string;
  const fromAddress = fromRaw ? extractEmailAddress(decodeHtmlEntities(fromRaw)) : null;

  // The RFC822 Message-ID may surface as a top-level field or inside a header map, depending on
  // the endpoint's shape. Accept either; strip angle brackets so it feeds IMAP HEADER search.
  const headerMap = (data.headers ?? data.header ?? {}) as Record<string, unknown>;
  const rawMessageId =
    (data.messageIdHeader ?? data.rfc822MessageId ?? headerMap["Message-ID"] ?? headerMap["Message-Id"] ?? headerMap["message-id"] ?? null) as
      | string
      | null;
  const rfc822MessageId = rawMessageId ? String(rawMessageId).trim().replace(/^<|>$/g, "") || null : null;

  return { receivedTime, fromAddress, rfc822MessageId };
}

// Get Email Attachment Content (zoho.com/mail/help/api/get-attachment-content.html). Callers
// treat a failure as non-fatal (skip the attachment, keep the message) — see
// storeEmailAttachments() in src/lib/email/attachments.ts.
export async function downloadAttachment(
  messageId: string,
  folderId: string,
  attachmentId: string
): Promise<ArrayBuffer> {
  const accountId = requireAccountId();
  const res = await zohoMailFetch(
    `/api/accounts/${accountId}/folders/${folderId}/messages/${messageId}/attachments/${attachmentId}`,
    // Documented Accept for this endpoint; zohoMailFetch defaults to application/json.
    { method: "GET", headers: { Accept: "application/octet-stream" } }
  );
  if (!res.ok) {
    throw new Error(`Zoho Mail attachment download failed: HTTP ${res.status}`);
  }
  return res.arrayBuffer();
}

// Zoho Mail takes To/CC/BCC as comma-separated strings; empty CC/BCC are omitted entirely.
type MailRecipients = { to: string[]; cc?: string[]; bcc?: string[] };

function recipientFields(r: MailRecipients): Record<string, string> {
  return {
    toAddress: r.to.join(","),
    ...(r.cc?.length ? { ccAddress: r.cc.join(",") } : {}),
    ...(r.bcc?.length ? { bccAddress: r.bcc.join(",") } : {}),
  };
}

export async function sendReply(
  input: {
    replyToMessageId: string;
    from: string;
    subject: string;
    content: string;
  } & MailRecipients
): Promise<{ messageId: string | null }> {
  const accountId = requireAccountId();
  const res = await zohoMailFetch(`/api/accounts/${accountId}/messages/${input.replyToMessageId}`, {
    method: "POST",
    body: JSON.stringify({
      fromAddress: input.from,
      ...recipientFields(input),
      subject: input.subject,
      content: input.content,
      action: "reply",
    }),
  });

  if (!res.ok) {
    throw new Error(`Zoho Mail send reply failed: HTTP ${res.status} ${await res.text().catch(() => "")}`);
  }
  return parseSendResponse(res);
}

// Shared by sendReply() / sendNewEmail(): `data` may be an object or a one-element array.
async function parseSendResponse(res: Response): Promise<{ messageId: string | null }> {
  const json = await res.json();
  const data = Array.isArray(json.data) ? json.data[0] : json.data;
  return { messageId: data?.messageId ? String(data.messageId) : null };
}

// Fresh (non-reply) send — for tickets with no Zoho Mail message to thread off (Desk-imported /
// Desk-polled tickets). Same response shape as sendReply(); the returned messageId becomes the
// ticket's first email_message_id, so later customer replies thread on via email-poll match 2.
export async function sendNewEmail(
  input: {
    from: string;
    subject: string;
    content: string;
    // Task 572 — refs returned by uploadAttachment(); omitted when empty.
    attachments?: UploadedAttachment[];
  } & MailRecipients
): Promise<{ messageId: string | null }> {
  const accountId = requireAccountId();
  const res = await zohoMailFetch(`/api/accounts/${accountId}/messages`, {
    method: "POST",
    body: JSON.stringify({
      fromAddress: input.from,
      ...recipientFields(input),
      subject: input.subject,
      content: input.content,
      mailFormat: "html",
      ...(input.attachments?.length ? { attachments: input.attachments } : {}),
    }),
  });

  if (!res.ok) {
    throw new Error(`Zoho Mail send failed: HTTP ${res.status} ${await res.text().catch(() => "")}`);
  }
  return parseSendResponse(res);
}

export type UploadedAttachment = { storeName: string; attachmentPath: string; attachmentName: string };

// Task 572 — Zoho Mail "Upload Attachment": raw bytes in, a store reference out, which a following
// send passes in `attachments`. The reference is only valid for the account that uploaded it.
export async function uploadAttachment(fileName: string, bytes: ArrayBuffer): Promise<UploadedAttachment> {
  const accountId = requireAccountId();
  const res = await zohoMailFetch(
    `/api/accounts/${accountId}/messages/attachments?fileName=${encodeURIComponent(fileName)}`,
    { method: "POST", body: bytes, headers: { "Content-Type": "application/octet-stream" } }
  );
  if (!res.ok) {
    throw new Error(`Zoho Mail attachment upload failed (${fileName}): HTTP ${res.status} ${await res.text().catch(() => "")}`);
  }
  const json = await res.json();
  const data = Array.isArray(json.data) ? json.data[0] : json.data;
  if (!data?.storeName || !data?.attachmentPath) throw new Error(`Zoho Mail attachment upload returned no reference (${fileName})`);
  return { storeName: data.storeName, attachmentPath: data.attachmentPath, attachmentName: data.attachmentName ?? fileName };
}
