"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, ExternalLink, Download, Forward, Link2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Chip } from "../../../dashboard/_components/dashboard-shared";
import { cn } from "@/lib/utils";
import { DATE_TIME_SHORT, LocalDateTime } from "@/components/local-date-time";
import { initialsFrom, colorForName } from "../_resolve";
import { sanitizeMessageHtml } from "./_message-html";
import { ThreadMessageActions } from "./_thread-message-actions";
import { AttachmentAction } from "@/app/(hub)/projects/_shared/_attachment-actions-menu";
import {
  AttachmentGridTile,
  AttachmentThumbnail,
  CommentAttachmentGrid,
  downloadAttachment,
} from "@/app/(hub)/projects/_shared/_attachment-grid-tile";
import { TaskAttachmentViewerModal } from "@/app/(hub)/projects/[classification]/[projectId]/tasks/[taskId]/_task-attachment-viewer-modal";

// Task 514 — `uploaderName` is the email's sender (the message's resolved author, falling back to the
// contact's email); null for system rows, rendered "by Unknown".
export type MessageAttachment = { id: string; filename: string; size: number | null; uploaderName: string | null };

export type MessageItem = {
  id: string;
  authorType: "client" | "staff" | "system" | "llm_draft";
  authorName: string;
  // Task 328 — a matched Hub profile's re-hosted avatar (public user-avatars bucket), or null
  // to fall back to a two-initial monogram. Never a raw Zoho photoURL (auth-gated).
  avatarUrl: string | null;
  body: string;
  isHtml: boolean;
  visibility: "public" | "internal";
  // Task 323 — which conversation stream this message belongs to. Derived server-side from
  // source_meta.zohoSource (imported rows) / visibility (Hub-native rows). "thread" = the
  // real customer<->agent conversation (incl. our outbound replies); "comment" = internal
  // notes + Zoho agent comments + status-change lines. Drives the Threads/Comments tabs.
  kind: "thread" | "comment";
  createdAt: string;
  attachments: MessageAttachment[];
  // Which email this message threads off (task 320) — used to find the message that
  // POST /reply actually replies to, so the reply composer's quoted preview matches it.
  emailMessageId: string | null;
  // Who an outbound Hub reply was sent to (source_meta.recipients); null for every other row.
  recipients: { to: string[]; cc: string[]; bcc: string[] } | null;
};

function RecipientLines({ recipients }: { recipients: NonNullable<MessageItem["recipients"]> }) {
  const rows = (
    [
      ["To", recipients.to],
      ["Cc", recipients.cc],
      ["Bcc", recipients.bcc],
    ] as const
  ).filter(([, list]) => list.length > 0);
  if (rows.length === 0) return null;
  return (
    <div className="mb-2 space-y-0.5 text-[11px] text-[#5F6A88]">
      {rows.map(([label, list]) => (
        <div key={label} className="flex gap-1.5">
          <span className="w-7 shrink-0 font-medium">{label}</span>
          <span className="min-w-0 break-all text-[#3A4565]">{list.join(", ")}</span>
        </div>
      ))}
    </div>
  );
}

// Task 394 — inline per-message attachment grid, replacing the old pill-style AttachmentChip.
// Reuses the exact grid-tile + kebab + viewer-modal combo task 393 already built for the
// Attachments tab, and the CommentAttachmentGrid layout task 368 already built for Task/Ticket
// Comments — first Desk Inbox use of that component.
type FlatAttachment = MessageAttachment & { fetchUrl: string };

function MessageAttachments({
  inboxId,
  messageId,
  attachments,
  copyAttachmentUrl,
}: {
  inboxId: string;
  messageId: string;
  attachments: MessageAttachment[];
  copyAttachmentUrl: (attachmentId: string) => void;
}) {
  const [viewing, setViewing] = useState<FlatAttachment | null>(null);
  if (attachments.length === 0) return null;

  const items: FlatAttachment[] = attachments.map((a) => ({
    ...a,
    fetchUrl: `/api/desk/tickets/${inboxId}/messages/${messageId}/attachments/${a.id}/file-url`,
  }));

  return (
    <>
      <CommentAttachmentGrid
        items={items}
        renderItem={(file) => {
          const actions: AttachmentAction[] = [
            { label: "View", icon: ExternalLink, onClick: () => setViewing(file) },
            { label: "Download", icon: Download, onClick: () => void downloadAttachment(file.fetchUrl) },
            { label: "Copy URL", icon: Link2, onClick: () => copyAttachmentUrl(file.id) },
          ];
          return (
            <AttachmentGridTile
              key={file.id}
              filename={file.filename}
              size={file.size}
              uploaderName={file.uploaderName}
              thumbnail={<AttachmentThumbnail filename={file.filename} fetchUrl={file.fetchUrl} />}
              actions={actions}
              onClick={() => setViewing(file)}
            />
          );
        }}
      />
      {viewing && (
        <TaskAttachmentViewerModal attachment={viewing} fetchUrl={viewing.fetchUrl} onClose={() => setViewing(null)} />
      )}
    </>
  );
}

// One-line snippet for a collapsed message (task 323). Strips tags/entities/quoted-reply
// noise so the collapsed row reads like Zoho Desk's preview line.
function previewText(body: string, isHtml: boolean): string {
  const text = isHtml ? body.replace(/<[^>]+>/g, " ").replace(/&[a-z]+;/gi, " ") : body;
  return text.replace(/\s+/g, " ").trim().slice(0, 160);
}

// Is this message one of our outbound replies to the customer? (vs. an inbound customer
// message or an internal note). Used to tint the card so "the reply from us" is obvious.
function isOutboundReply(m: MessageItem): boolean {
  return m.authorType === "staff" && m.visibility === "public";
}

// Task 328 — round avatar for a conversation row: the matched Hub profile photo when we have
// one, otherwise a deterministic two-initial monogram (colour keyed off the name).
function Avatar({ name, url }: { name: string; url: string | null }) {
  if (url) {
    return (
      <span className="w-7 h-7 rounded-full overflow-hidden bg-[#EDF0F7] shrink-0 inline-flex">
        {/* eslint-disable-next-line @next/next/no-img-element -- Supabase user-avatars bucket URL, not a static/optimizable asset */}
        <img src={url} alt={name} className="w-full h-full object-cover" />
      </span>
    );
  }
  return (
    <span
      className="w-7 h-7 rounded-full flex items-center justify-center text-[11px] font-semibold text-white shrink-0"
      style={{ background: colorForName(name) }}
    >
      {initialsFrom(name)}
    </span>
  );
}

async function setMessageDeleted(inboxId: string, messageId: string, deleted: boolean): Promise<void> {
  const url = `/api/desk/tickets/${inboxId}/messages/${messageId}${deleted ? "" : "/restore"}`;
  const res = await fetch(url, { method: deleted ? "DELETE" : "POST" });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error ?? `HTTP ${res.status}`);
  }
}

// Task 497 — soft delete of a single message (shared ConfirmDialog + Undo toast). The thread itself is untouched.
function MessageDeleteControl({ inboxId, messageId }: { inboxId: string; messageId: string }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  async function handleDelete() {
    setBusy(true);
    try {
      await setMessageDeleted(inboxId, messageId, true);
      setConfirming(false);
      toast.success("Message deleted", {
        action: {
          label: "Undo",
          onClick: () => {
            setMessageDeleted(inboxId, messageId, false)
              .then(() => {
                toast.success("Message restored");
                router.refresh();
              })
              .catch((e) => toast.error(e instanceof Error ? e.message : "Failed to restore message"));
          },
        },
      });
      router.refresh();
    } catch (e) {
      // ConfirmDialog has no error slot; the dialog stays open so the user can retry or cancel.
      toast.error(e instanceof Error ? e.message : "Failed to delete message");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setConfirming(true)}
        aria-label="Delete message"
        title="Delete message"
        className="shrink-0 inline-flex items-center justify-center size-7 max-md:size-11 rounded-full text-[#5F6A88] transition-colors hover:bg-[#FDF1EF] hover:text-[#C0392B] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[#C0392B]/30"
      >
        <Trash2 size={13} />
      </button>
      <ConfirmDialog
        open={confirming}
        title="Delete this message?"
        body="Only this message is removed from the conversation; the rest of the thread stays. You can undo right after deleting."
        confirmLabel={busy ? "Deleting…" : "Delete"}
        confirmDisabled={busy}
        onConfirm={handleDelete}
        onCancel={() => {
          if (!busy) setConfirming(false);
        }}
      />
    </>
  );
}

function MessageCard({
  inboxId,
  ticketDbId,
  subject,
  message,
  open,
  onToggle,
  copyAttachmentUrl,
  canDelete,
  onForward,
}: {
  inboxId: string;
  ticketDbId: string;
  subject: string;
  message: MessageItem;
  open: boolean;
  onToggle: () => void;
  copyAttachmentUrl: (attachmentId: string) => void;
  canDelete: boolean;
  onForward?: (messageId: string) => void;
}) {
  const m = message;
  const tint = isOutboundReply(m)
    ? "bg-[#F4F8FF]"
    : m.visibility === "internal"
      ? "bg-[#FEFCF6]"
      : "bg-white";

  return (
    <div className={cn("px-5 py-3", tint)}>
      {/* Toggle is its own <button>; "File a ticket" (task 333/364) is a sibling — never nest buttons. */}
      <div className="flex w-full flex-wrap items-center gap-x-2 gap-y-1">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          className="flex min-w-0 flex-1 basis-60 flex-wrap items-center gap-x-2 gap-y-1 text-left"
        >
          <Avatar name={m.authorName} url={m.avatarUrl} />
          <span className="min-w-0 max-w-full truncate text-[13px] font-semibold text-[#0B1533]" title={m.authorName}>
            {m.authorName}
          </span>
          {isOutboundReply(m) && (
            <span className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[#007BFF] shrink-0">
              Reply from us
            </span>
          )}
          <Chip tone={m.visibility === "internal" ? "warn" : "neutral"}>
            {m.visibility === "internal" ? "Private" : "Public"}
          </Chip>
          {!open && (
            <span className="text-[13px] text-[#5F6A88] truncate min-w-0 flex-1">
              {previewText(m.body, m.isHtml)}
            </span>
          )}
          <span className="text-[11px] text-[#5F6A88] ml-auto shrink-0"><LocalDateTime iso={m.createdAt} options={DATE_TIME_SHORT} /></span>
          <ChevronDown
            size={14}
            className={cn("text-[#5F6A88] shrink-0 transition-transform", open && "rotate-180")}
          />
        </button>
        {m.authorType === "client" && (
          <ThreadMessageActions subject={subject} message={m} ticketDbId={ticketDbId} />
        )}
        {/* Task 572 — any thread message (customer or staff) can be forwarded; Private notes can't. */}
        {onForward && m.kind === "thread" && (
          <button
            type="button"
            onClick={() => onForward(m.id)}
            aria-label={`Forward the message from ${m.authorName}`}
            className="inline-flex shrink-0 items-center gap-1.5 px-2.5 py-1 max-md:min-h-11 rounded-full border border-[#E2E7F2] bg-white text-[12px] font-medium text-[#3A4565] hover:border-[#A8C6F5] hover:text-[#0B1533] transition-colors cursor-pointer"
          >
            <Forward size={13} className="text-[#5F6A88]" /> Forward
          </button>
        )}
        {canDelete && <MessageDeleteControl inboxId={inboxId} messageId={m.id} />}
      </div>

      {open && (
        <div className="mt-2 pl-9">
          {m.recipients && <RecipientLines recipients={m.recipients} />}
          {m.isHtml ? (
            <div
              className="text-[13px] text-[#3A4565] leading-relaxed break-words overflow-x-auto [&_a]:text-[#007BFF] [&_a]:underline [&_img]:max-w-full [&_img]:h-auto"
              dangerouslySetInnerHTML={{ __html: sanitizeMessageHtml(m.body) }}
            />
          ) : (
            <div className="text-[13px] text-[#3A4565] leading-relaxed whitespace-pre-wrap break-words">{m.body}</div>
          )}
          {m.attachments.length > 0 && (
            <div className="mt-2.5">
              <MessageAttachments
                inboxId={inboxId}
                messageId={m.id}
                attachments={m.attachments}
                copyAttachmentUrl={copyAttachmentUrl}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function ConversationThread({
  inboxId,
  ticketDbId,
  subject,
  messages,
  copyAttachmentUrl,
  canDeleteMessages,
  onForward,
}: {
  inboxId: string;
  ticketDbId: string;
  subject: string;
  messages: MessageItem[];
  copyAttachmentUrl: (attachmentId: string) => void;
  canDeleteMessages: boolean;
  onForward?: (messageId: string) => void;
}) {
  // Collapsed by default like Zoho Desk (task 323) — only the newest message (index 0,
  // since the parent passes newest-first) starts expanded. The parent keys this component
  // on the active view, so switching Conversations/Threads/Comments remounts it and
  // re-seeds this from scratch.
  const newestId = messages[0]?.id;
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => (newestId ? new Set([newestId]) : new Set()));

  function toggle(id: string) {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  if (messages.length === 0) {
    return <div className="px-5 py-10 text-center text-[13px] text-[#5F6A88]">No messages yet.</div>;
  }

  const allExpanded = messages.every((m) => expandedIds.has(m.id));

  return (
    <div>
      <div className="flex justify-end px-5 pt-3">
        <button
          type="button"
          onClick={() =>
            setExpandedIds(allExpanded ? new Set() : new Set(messages.map((m) => m.id)))
          }
          className="text-[11px] font-medium text-[#5F6A88] hover:text-[#0B1533] transition-colors"
        >
          {allExpanded ? "Collapse all" : "Expand all"}
        </button>
      </div>
      <div className="divide-y divide-[#EDF0F7]">
        {messages.map((m) => (
          <MessageCard
            key={m.id}
            inboxId={inboxId}
            ticketDbId={ticketDbId}
            subject={subject}
            message={m}
            open={expandedIds.has(m.id)}
            onToggle={() => toggle(m.id)}
            copyAttachmentUrl={copyAttachmentUrl}
            canDelete={canDeleteMessages}
            onForward={onForward}
          />
        ))}
      </div>
    </div>
  );
}
