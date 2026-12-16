"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { ArrowLeft, ChevronDown, Forward, Loader2, MessageSquare, Reply, RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Chip } from "../../../dashboard/_components/dashboard-shared";
import { DATE_TIME_FULL, LocalDateTime } from "@/components/local-date-time";
import { V2_ROUTES } from "@/config/constants";
import { cn } from "@/lib/utils";
import { RichTextEditor } from "./_rich-text-editor";
import type { MessageItem } from "./_conversation-thread";
import type { ReplyRecipients } from "./_reply-composer";
import type { ScheduledItem } from "./_scheduled-replies";
import { useAttachmentDeepLink } from "@/app/(hub)/projects/_shared/_use-attachment-deeplink";
import { duplicateQualifier, type DuplicateOf } from "../_duplicate";
import { HOLD_REASON_CHIP, HOLD_REASON_LABEL, type HoldReason } from "@/lib/desk/hold";
import { patchTicketStatus } from "@/lib/desk/status-client";
import { KIND_UNAVAILABLE, patchTicketKind } from "@/lib/desk/kind-client";
import type { TicketKind } from "@/lib/desk/ticket-kind";
import { TicketKindPill, TicketTypeSelect } from "../_ticket-type-select";
import { TriagePanel } from "../_mood-pill";
import type { TriageView } from "@/lib/desk/triage";
import { useHoldReasonDialog } from "@/components/reason-dialog/use-hold-reason-dialog";

// ConversationThread uses DOMPurify to render inbound HTML message bodies, which requires a
// DOM — same reason recharts is dynamically imported with ssr:false elsewhere in this codebase
// (CLAUDE.md: "Always import via next/dynamic with ssr: false since [it] uses browser APIs").
const ConversationThread = dynamic(() => import("./_conversation-thread"), {
  ssr: false,
  loading: () => <div className="px-5 py-10 text-center text-[13px] text-[#5F6A88]">Loading conversation…</div>,
});

// RichTextEditor (Tiptap) inside the composer needs `window` — same ssr:false reason as
// ConversationThread. See _reply-composer.tsx header comment.
const ReplyComposer = dynamic(() => import("./_reply-composer"), {
  ssr: false,
  loading: () => <div className="px-3 py-6 text-center text-[12px] text-[#5F6A88]">Loading composer…</div>,
});

const AttachmentsTab = dynamic(() => import("./_attachments-tab"), { ssr: false });
// Task 628 — scheduled Reply/Forward cards (fetched client-side; renders nothing without desk.reply or before migration 250).
const ScheduledReplies = dynamic(() => import("./_scheduled-replies"), { ssr: false });

// Friendly label for `ticket.channel` — a raw capitalize() on "api" would render "Api", and
// more importantly a ticket ingested via task 388's StackShift Desk poll needs to read as
// "StackShift" rather than "Manual" (its literal DB value before that task existed as a
// distinct channel) so staff don't mistake a customer-filed ticket for one typed in by hand.
const CHANNEL_LABELS: Record<string, string> = {
  email: "Email",
  portal: "Portal",
  manual: "Manual",
  api: "StackShift",
  // Task 445 — tickets created straight through the StackShift support API (not via the Desk poll's "api").
  stackshift: "StackShift",
};

export type TicketDetailData = {
  id: string;
  inboxId: string;
  displayId: string;
  subject: string;
  status: "open" | "on_hold" | "escalated" | "closed";
  priority: "low" | "normal" | "high" | "critical";
  channel: string;
  contactName: string;
  contactEmail: string | null;
  contactPhone: string | null;
  accountName: string | null;
  owner: string;
  createdAt: string;
  resolvedAt: string | null;
  firstResponseAt: string | null;
  slaDueAt: string | null;
  zohoTicketNumber: string | null;
  whiteLabel: string | null; // Zoho cf_white_label — shown in the UI as "Business Name"
  stackShiftSite: string | null;
  duplicateOf: DuplicateOf | null; // task 441/443
  // Task 497 — per-message soft delete; false until migration 190 is applied (Delete is hidden then).
  messageDeleteSupported: boolean;
  // Task 509c — what this viewer's role may do (`desk.*` keys); the API enforces them, the UI stops offering the control.
  abilities: { reply: boolean; setStatus: boolean; addNote: boolean; deleteRestore: boolean; suggestReply: boolean };
  // Task 629 — why "Suggest reply" is disabled (llm_excluded customer); null = available.
  suggestReplyBlocked: string | null;
  // Task 632 — the newest public message is ours (shows the note under the Suggest reply bar).
  suggestReplyAnswered: boolean;
  // Task 594 — the non-ticket tag (null = a Request); kindSupported is false until migration 233 is applied.
  ticketKind: TicketKind | null;
  kindSupported: boolean;
  // Task 596 — the AI triage of the first email (staff only); null when there is none or migration 235 is not applied.
  triage: TriageView | null;
  deletedAt: string | null;
  deletedByName: string | null;
  unreadCount: number; // task 490
  // Task 533 — why the ticket is on hold (null when it isn't, or has no reason yet).
  hold: { reason: HoldReason; note: string | null; since: string | null } | null;
};

const STATUS_OPTIONS: TicketDetailData["status"][] = ["open", "on_hold", "escalated", "closed"];

const STATUS_LABELS: Record<TicketDetailData["status"], string> = {
  open: "Open",
  on_hold: "On Hold",
  escalated: "Escalated",
  closed: "Closed",
};

const STATUS_TONE: Record<TicketDetailData["status"], "ok" | "warn" | "neutral"> = {
  open: "neutral",
  on_hold: "warn",
  escalated: "warn",
  closed: "ok",
};

const newestFirst = (a: MessageItem, b: MessageItem) =>
  new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();

const TAB_BASE =
  "py-3 text-[13px] font-medium border-b-2 -mb-px flex items-center gap-1.5 whitespace-nowrap transition-colors";
const TAB_ACTIVE = "border-[#007BFF] text-[#0B1533]";
const TAB_INACTIVE = "border-transparent text-[#5F6A88] hover:text-[#0B1533]";

// Reply / Comment header actions (task 324) — shared shape; only the accent colors differ.
const ACTION_BTN_BASE =
  "inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-semibold transition-colors";
const ACTION_BTN_IDLE = "border border-[#E2E7F2] text-[#3A4565] hover:text-[#0B1533]";

// Which conversation stream is showing on the right-hand card. "conversations" is the merged
// feed (threads + comments); "threads" / "comments" are the split streams reached by expanding
// the view switcher (task 323 — mirrors Zoho Desk's Conversations <-> Threads toggle).
type ConvView = "conversations" | "threads" | "comments";

// The count-labelled tab that carries the Conversations <-> Threads switcher caret. Only one
// instance renders at a time (Conversations in merged view, Threads in split view).
function ViewSwitchTab({
  count,
  label,
  active,
  onSelect,
  menuLabel,
  menuCount,
  onMenuSelect,
}: {
  count: number;
  label: string;
  active: boolean;
  onSelect: () => void;
  menuLabel: string;
  menuCount: number;
  onMenuSelect: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDocClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    // One continuous bottom border under the whole [count · label · caret] unit — the
    // border lives on this wrapper (not the two inner buttons) so the blue active
    // underline never looks "cut" between the label and the caret. -mb-px matches the
    // plain tabs so it sits flush on the tab strip's own border.
    <div
      ref={ref}
      className={cn(
        "relative flex items-center border-b-2 -mb-px transition-colors",
        active ? "border-[#007BFF]" : "border-transparent"
      )}
    >
      <button
        onClick={onSelect}
        className={cn(
          "py-3 pr-1 text-[13px] font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors",
          active ? "text-[#0B1533]" : "text-[#5F6A88] hover:text-[#0B1533]"
        )}
      >
        <span className="font-mono text-[11px] opacity-60">{count}</span>
        {label}
      </button>
      <button
        onClick={() => setOpen((o) => !o)}
        aria-label={`Switch conversation view — currently ${label}`}
        aria-expanded={open}
        className="py-3 pl-0.5 pr-1 text-[#5F6A88] hover:text-[#0B1533] transition-colors"
      >
        <ChevronDown size={13} className={cn("transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div className="absolute left-0 top-[calc(100%+8px)] z-30 min-w-[200px] overflow-hidden rounded-[12px] border border-[#E2E7F2] bg-white shadow-[0_16px_40px_-12px_rgba(11,21,51,0.28)] ring-1 ring-[#0B1533]/[0.04]">
          <button
            onClick={() => {
              setOpen(false);
              onMenuSelect();
            }}
            className="flex w-full items-center gap-2 px-3.5 py-2.5 text-left text-[13px] font-medium text-[#3A4565] hover:bg-[#F0F6FF] hover:text-[#0B1533] transition-colors"
          >
            <span className="font-mono text-[11px] text-[#5F6A88]">{menuCount}</span>
            {menuLabel}
          </button>
        </div>
      )}
    </div>
  );
}

export default function TicketDetail({
  ticket,
  messages,
  fromAddress,
}: {
  ticket: TicketDetailData;
  messages: MessageItem[];
  fromAddress: string | null;
}) {
  const router = useRouter();
  const [status, setStatus] = useState(ticket.status);
  const [statusSaving, setStatusSaving] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  // Task 594 — ticket type tag, saved like the status: optimistic, rolled back with an inline error.
  const [kind, setKind] = useState<TicketKind | null>(ticket.ticketKind);
  const [kindSaving, setKindSaving] = useState(false);
  const [kindError, setKindError] = useState<string | null>(null);
  async function handleKindChange(next: TicketKind | null) {
    const prev = kind;
    setKind(next);
    setKindSaving(true);
    setKindError(null);
    const r = await patchTicketKind(ticket.inboxId, next);
    if (r.ok) router.refresh();
    else {
      setKind(prev);
      setKindError(r.error);
    }
    setKindSaving(false);
  }
  const [hold, setHold] = useState(ticket.hold);
  const holdDialog = useHoldReasonDialog();

  // Task 489 — restore of a deleted thread (banner). Task 497 replaced the thread Delete with per-message Delete;
  // StackShift-direct threads mirror a ticket in the StackShift app, so their messages can't be deleted.
  const canDeleteMessages = ticket.messageDeleteSupported && ticket.channel !== "stackshift" && ticket.abilities.deleteRestore;
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Task 490 — opening a thread marks it read for the whole team (D1). Fire-and-forget: a 503 (migration 186 not
  // applied) or any failure is ignored; the refresh updates the sidebar badge and Inbox counters.
  useEffect(() => {
    if (ticket.unreadCount <= 0) return;
    fetch(`/api/desk/tickets/${ticket.inboxId}/read`, { method: "POST" })
      .then((res) => {
        if (res.ok) router.refresh();
      })
      .catch(() => {});
  }, [ticket.inboxId, ticket.unreadCount, router]);

  const [convView, setConvView] = useState<ConvView>("conversations");
  const [attachmentsOpen, setAttachmentsOpen] = useState(false);
  // Task 393 — a `?attachment=<id>` deep link auto-switches to the Attachments tab and opens
  // that attachment's preview (handled inside AttachmentsTab itself, once its data is ready).
  const { deepLinkedAttachmentId, copyAttachmentUrl } = useAttachmentDeepLink();
  useEffect(() => {
    // Deferred (not called synchronously in the effect body) — same react-hooks/set-state-in-
    // effect avoidance every fetch-driven effect in this codebase already uses (task 368).
    if (deepLinkedAttachmentId) Promise.resolve().then(() => setAttachmentsOpen(true));
  }, [deepLinkedAttachmentId]);
  // Task 324 — the compose surface. "reply" replaces the message list with a full email
  // composer; "comment" shows the internal-note editor above the list. Auto-set to
  // "comment" when the Comments view is opened.
  const [composerMode, setComposerMode] = useState<"none" | "reply" | "comment" | "forward">("none");

  const [noteBody, setNoteBody] = useState("");
  const [noteEmpty, setNoteEmpty] = useState(true);
  const [noteSaving, setNoteSaving] = useState(false);
  const [noteError, setNoteError] = useState<string | null>(null);
  const [noteEditorKey, setNoteEditorKey] = useState(0);

  const [replyBody, setReplyBody] = useState("");
  const [replyEmpty, setReplyEmpty] = useState(true);
  const [replySaving, setReplySaving] = useState(false);
  const [replyError, setReplyError] = useState<string | null>(null);
  const [replyEditorKey, setReplyEditorKey] = useState(0);
  const defaultRecipients = (): ReplyRecipients => ({
    to: ticket.contactEmail ? [ticket.contactEmail] : [],
    cc: [],
    bcc: [],
  });
  const [replyRecipients, setReplyRecipients] = useState<ReplyRecipients>(defaultRecipients);
  // Direct StackShift tickets reply through the outbox, not email — recipients don't apply.
  const recipientsEditable = ticket.channel !== "stackshift";

  // Task 572 — Forward: the whole public thread (forwardMessageId null) or one thread message, to
  // recipients staff type in (never pre-filled with the sender). The note is optional.
  const emptyRecipients = (): ReplyRecipients => ({ to: [], cc: [], bcc: [] });
  const [forwardMessageId, setForwardMessageId] = useState<string | null>(null);
  const [forwardNote, setForwardNote] = useState("");
  const [forwardRecipients, setForwardRecipients] = useState<ReplyRecipients>(emptyRecipients);
  const [forwardSaving, setForwardSaving] = useState(false);
  const [forwardError, setForwardError] = useState<string | null>(null);
  const [forwardEditorKey, setForwardEditorKey] = useState(0);
  // Task 628 — Schedule: the cards refetch when `scheduledRefresh` changes; `editingScheduled` is set while a scheduled message is reopened in the
  // composer (Edit, author only); the initial HTML seeds the editor with the stored body.
  const [scheduledRefresh, setScheduledRefresh] = useState(0);
  const [scheduleAvailable, setScheduleAvailable] = useState(false); // set by the card list: true once GET /scheduled succeeded
  const [editingScheduled, setEditingScheduled] = useState<ScheduledItem | null>(null);
  const [replyInitialHtml, setReplyInitialHtml] = useState("");
  const [forwardInitialHtml, setForwardInitialHtml] = useState("");
  const threadCount = messages.filter((m) => m.kind === "thread").length;
  const forwardMessage = forwardMessageId ? messages.find((m) => m.id === forwardMessageId) : undefined;

  const threads = messages.filter((m) => m.kind === "thread");
  const comments = messages.filter((m) => m.kind === "comment");
  const attachmentCount = messages.reduce((sum, m) => sum + m.attachments.length, 0);

  // In "conversations" the switcher tab reads "N Conversations"; in the split views it reads
  // "N Threads" and a plain "N Comments" tab appears alongside it.
  const splitView = convView !== "conversations";

  const shownMessages = [
    ...(convView === "conversations" ? messages : convView === "threads" ? threads : comments),
  ].sort(newestFirst);

  // Switching the message view also resets the composer: the Comments view opens the
  // note editor by default (Zoho parity), every other view closes any open composer.
  function goToView(view: ConvView) {
    setConvView(view);
    setAttachmentsOpen(false);
    setComposerMode(view === "comments" ? "comment" : "none");
  }

  function goToAttachments() {
    setAttachmentsOpen(true);
    setComposerMode("none");
  }

  function handleCancelNote() {
    setNoteBody("");
    setNoteEmpty(true);
    setNoteError(null);
    setNoteEditorKey((k) => k + 1);
  }

  // Task 533 — putting a ticket On hold (or changing the reason) asks for a reason first; nothing is saved until confirmed.
  function openHoldDialog(changing: boolean) {
    holdDialog.open({
      subject: `${ticket.displayId} · ${ticket.subject}`,
      initialReason: changing ? (hold?.reason ?? null) : null,
      initialNote: changing ? (hold?.note ?? "") : "",
      onSubmit: async (h) => {
        const r = await patchTicketStatus(ticket.inboxId, "on_hold", h);
        if (!r.ok) return r.error;
        setStatus("on_hold");
        setStatusError(null);
        if (r.holdSaved === false) {
          setHold(null);
          toast.message("Status saved; reason not recorded yet");
        } else {
          setHold((prev) => ({ reason: h.reason, note: h.note || null, since: prev && prev.reason === h.reason ? prev.since : new Date().toISOString() }));
        }
        router.refresh();
        return null;
      },
    });
  }

  async function handleStatusChange(next: TicketDetailData["status"]) {
    if (next === "on_hold") {
      if (status !== "on_hold") openHoldDialog(false);
      return;
    }
    const prev = status;
    setStatus(next);
    setStatusSaving(true);
    setStatusError(null);
    const r = await patchTicketStatus(ticket.inboxId, next);
    if (r.ok) {
      setHold(null);
      router.refresh();
    } else {
      setStatus(prev);
      setStatusError(r.error);
    }
    setStatusSaving(false);
  }

  // Shared by the Restore button and the "Thread deleted" toast's Undo.
  async function restoreThread(): Promise<void> {
    const res = await fetch(`/api/desk/tickets/${ticket.inboxId}/restore`, { method: "POST" });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error ?? `HTTP ${res.status}`);
    }
  }

  async function handleRestore() {
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await restoreThread();
      toast.success("Thread restored");
      router.refresh();
    } catch (e) {
      setDeleteError(e instanceof Error ? e.message : "Failed to restore thread");
    } finally {
      setDeleteBusy(false);
    }
  }

  async function handleAddNote() {
    if (noteEmpty) return;
    setNoteSaving(true);
    setNoteError(null);
    try {
      const res = await fetch(`/api/desk/tickets/${ticket.inboxId}/notes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: noteBody }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? `HTTP ${res.status}`);
      }
      setNoteBody("");
      setNoteEmpty(true);
      setNoteEditorKey((k) => k + 1);
      // Stay open on the Comments view (it's the default surface there); collapse elsewhere.
      if (convView !== "comments") setComposerMode("none");
      router.refresh();
    } catch (e) {
      setNoteError(e instanceof Error ? e.message : "Failed to add note");
    } finally {
      setNoteSaving(false);
    }
  }

  async function handleSendReply() {
    if (replyEmpty) return;
    if (recipientsEditable && replyRecipients.to.length === 0) {
      setReplyError("Add at least one To recipient");
      return;
    }
    setReplySaving(true);
    setReplyError(null);
    try {
      const res = await fetch(`/api/desk/tickets/${ticket.inboxId}/reply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          recipientsEditable ? { body: replyBody, ...replyRecipients } : { body: replyBody }
        ),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? `HTTP ${res.status}`);
      }
      setReplyBody("");
      setReplyEmpty(true);
      setReplyEditorKey((k) => k + 1);
      setReplyRecipients(defaultRecipients());
      setComposerMode("none");
      router.refresh();
    } catch (e) {
      setReplyError(e instanceof Error ? e.message : "Failed to send reply");
    } finally {
      setReplySaving(false);
    }
  }

  function openForward(messageId: string | null) {
    setForwardMessageId(messageId);
    setForwardError(null);
    setComposerMode("forward");
  }

  function resetForward() {
    setForwardNote("");
    setForwardError(null);
    setForwardEditorKey((k) => k + 1);
    setForwardRecipients(emptyRecipients());
    setForwardMessageId(null);
  }

  async function handleSendForward() {
    if (forwardRecipients.to.length === 0) {
      setForwardError("Add at least one To recipient");
      return;
    }
    setForwardSaving(true);
    setForwardError(null);
    try {
      const res = await fetch(`/api/desk/tickets/${ticket.inboxId}/forward`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...forwardRecipients, note: forwardNote, messageId: forwardMessageId }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? `HTTP ${res.status}`);
      }
      toast.success(`Forwarded to ${forwardRecipients.to.join(", ")}`);
      resetForward();
      setComposerMode("none");
      router.refresh();
    } catch (e) {
      setForwardError(e instanceof Error ? e.message : "Failed to forward");
    } finally {
      setForwardSaving(false);
    }
  }

  // Task 628 — Schedule (POST) or, while editing, update (PATCH) the scheduled message. Returns an error for the popover, or null.
  async function submitScheduled(payload: Record<string, unknown>, sendAtIso: string): Promise<string | null> {
    const base = `/api/desk/tickets/${ticket.inboxId}/scheduled`;
    try {
      const res = await fetch(editingScheduled ? `${base}/${editingScheduled.id}` : base, {
        method: editingScheduled ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, send_at: sendAtIso }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        if (data.error === "not_migrated") return "Scheduling needs migration 250 (not applied yet).";
        return data.error ?? `HTTP ${res.status}`;
      }
      const when = new Date(sendAtIso).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
      toast.success(editingScheduled ? `Updated: sends ${when}` : `Scheduled for ${when}`);
      setEditingScheduled(null);
      setScheduledRefresh((k) => k + 1);
      return null;
    } catch (e) {
      return e instanceof Error ? e.message : "Failed to schedule";
    }
  }

  async function handleScheduleReply(sendAtIso: string): Promise<string | null> {
    if (replyEmpty) return "Write a message first";
    if (recipientsEditable && replyRecipients.to.length === 0) return "Add at least one To recipient";
    const err = await submitScheduled({ mode: "reply", body: replyBody, ...(recipientsEditable ? replyRecipients : {}) }, sendAtIso);
    if (err) return err;
    setReplyBody("");
    setReplyEmpty(true);
    setReplyInitialHtml("");
    setReplyEditorKey((k) => k + 1);
    setReplyRecipients(defaultRecipients());
    setComposerMode("none");
    return null;
  }

  async function handleScheduleForward(sendAtIso: string): Promise<string | null> {
    if (forwardRecipients.to.length === 0) return "Add at least one To recipient";
    const err = await submitScheduled({ mode: "forward", body: forwardNote, messageId: forwardMessageId, ...forwardRecipients }, sendAtIso);
    if (err) return err;
    resetForward();
    setForwardInitialHtml("");
    setComposerMode("none");
    return null;
  }

  function editScheduled(it: ScheduledItem) {
    setEditingScheduled(it);
    if (it.mode === "reply") {
      setReplyBody(it.bodyHtml);
      setReplyEmpty(false);
      setReplyInitialHtml(it.bodyHtml);
      setReplyEditorKey((k) => k + 1);
      setReplyRecipients(recipientsEditable ? { to: it.to, cc: it.cc, bcc: it.bcc } : defaultRecipients());
      setReplyError(null);
      setComposerMode("reply");
    } else {
      setForwardNote(it.bodyHtml);
      setForwardInitialHtml(it.bodyHtml);
      setForwardEditorKey((k) => k + 1);
      setForwardRecipients({ to: it.to, cc: it.cc, bcc: it.bcc });
      setForwardMessageId(it.forwardMessageId);
      setForwardError(null);
      setComposerMode("forward");
    }
  }

  // Task 629 — the Suggest reply bar hands the new body here (a draft, an Undo, or empty); the editor is remounted with it like a scheduled message.
  function applySuggestion(html: string) {
    const empty = html.replace(/<[^>]*>/g, "").trim().length === 0;
    setReplyInitialHtml(empty ? "" : html);
    setReplyBody(empty ? "" : html);
    setReplyEmpty(empty);
    setReplyError(null);
    setReplyEditorKey((k) => k + 1);
  }

  function handleCancelReply() {
    setEditingScheduled(null);
    setReplyInitialHtml("");
    setReplyBody("");
    setReplyEmpty(true);
    setReplyError(null);
    setReplyEditorKey((k) => k + 1);
    setReplyRecipients(defaultRecipients());
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-[1400px] mx-auto px-4 sm:px-8 py-6">
        <Link
          href={V2_ROUTES.DESK_INBOX}
          className="inline-flex items-center gap-1.5 text-[12px] text-[#5F6A88] hover:text-[#0B1533] transition-colors mb-5"
        >
          <ArrowLeft size={13} /> Back to Inbox
        </Link>

        <div className="grid grid-cols-1 lg:grid-cols-[280px_1fr] gap-5 items-start">
          {/* Left: Ticket Properties (below the thread under lg) */}
          <div className="space-y-4 min-w-0 order-2 lg:order-1">
            <div className="rounded-[14px] border border-[#E2E7F2] bg-white p-4">
              <h2 className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#5F6A88] mb-3">Contact Info</h2>
              <div className="space-y-1.5 text-[13px] text-[#3A4565]">
                <div className="font-semibold text-[#0B1533]">{ticket.contactName}</div>
                {ticket.accountName && <div className="text-[12px] text-[#5F6A88]">{ticket.accountName}</div>}
                {ticket.contactEmail && <div className="truncate">{ticket.contactEmail}</div>}
                {ticket.contactPhone && <div>{ticket.contactPhone}</div>}
              </div>
            </div>

            <div className="rounded-[14px] border border-[#E2E7F2] bg-white p-4">
              <h2 className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#5F6A88] mb-3">Key Information</h2>
              <div className="space-y-3 text-[13px]">
                <div>
                  <div className="text-[11px] text-[#5F6A88] mb-0.5">Owner</div>
                  <div className="text-[#0B1533]">{ticket.owner}</div>
                </div>
                <div>
                  <div className="text-[11px] text-[#5F6A88] mb-0.5">Status</div>
                  <select
                    value={status}
                    onChange={(e) => handleStatusChange(e.target.value as TicketDetailData["status"])}
                    disabled={statusSaving || !ticket.abilities.setStatus}
                    className="w-full h-8 px-2 rounded-[8px] border border-[#E2E7F2] bg-white text-[12px] text-[#3A4565] outline-none focus:border-[#007BFF] disabled:opacity-60 cursor-pointer"
                  >
                    {STATUS_OPTIONS.map((s) => (
                      <option key={s} value={s}>
                        {STATUS_LABELS[s]}
                      </option>
                    ))}
                  </select>
                  {statusError && <div className="text-[11px] text-[#C0392B] mt-1">{statusError}</div>}
                  {status === "on_hold" && (
                    <div className="mt-2 rounded-[8px] bg-[#FFF3D6] px-2.5 py-2 text-[12px] text-[#6B4500]">
                      {hold ? (
                        <>
                          <div className="font-semibold">{HOLD_REASON_LABEL[hold.reason]}</div>
                          {hold.reason === "waiting_on_client" && hold.since && (
                            <div>
                              SLA paused since <LocalDateTime iso={hold.since} options={DATE_TIME_FULL} />
                            </div>
                          )}
                          {hold.note && <div className="mt-1 whitespace-pre-wrap break-words">{hold.note}</div>}
                        </>
                      ) : (
                        <div>On hold with no reason: the SLA clock keeps running.</div>
                      )}
                      {ticket.abilities.setStatus && (
                        <button
                          type="button"
                          onClick={() => openHoldDialog(!!hold)}
                          className="mt-1.5 inline-flex min-h-11 items-center text-[12px] font-semibold text-[#0063D6] underline underline-offset-2 transition-colors hover:text-[#004FAB] focus-visible:outline-2 focus-visible:outline-[#007BFF] md:min-h-0"
                        >
                          {hold ? "Change reason" : "Add a reason"}
                        </button>
                      )}
                    </div>
                  )}
                </div>
                <div>
                  <div className="text-[11px] text-[#5F6A88] mb-0.5">Ticket type</div>
                  <TicketTypeSelect
                    value={kind}
                    onChange={handleKindChange}
                    disabled={!ticket.abilities.setStatus}
                    busy={kindSaving}
                    supported={ticket.kindSupported}
                  />
                  {!ticket.kindSupported && <div className="text-[11px] text-[#5F6A88] mt-1">{KIND_UNAVAILABLE}</div>}
                  {kindError && <div className="text-[11px] text-[#C0392B] mt-1">{kindError}</div>}
                  {kind && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[#5F6A88]">
                      <TicketKindPill kind={kind} />
                      <span>Left out of SLA, On-time and escalation. Choose Request if it is a ticket.</span>
                    </div>
                  )}
                </div>
                {ticket.triage && <TriagePanel ticketId={ticket.inboxId} triage={ticket.triage} canEdit={ticket.abilities.setStatus} />}
                <div>
                  <div className="text-[11px] text-[#5F6A88] mb-0.5">Created</div>
                  <div className="text-[#0B1533]"><LocalDateTime iso={ticket.createdAt} options={DATE_TIME_FULL} /></div>
                </div>
                {ticket.resolvedAt && (
                  <div>
                    <div className="text-[11px] text-[#5F6A88] mb-0.5">Resolved</div>
                    <div className="text-[#0B1533]"><LocalDateTime iso={ticket.resolvedAt} options={DATE_TIME_FULL} /></div>
                  </div>
                )}
              </div>
            </div>

            <div className="rounded-[14px] border border-[#E2E7F2] bg-white p-4">
              <h2 className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#5F6A88] mb-3">Ticket Information</h2>
              <div className="space-y-3 text-[13px]">
                <div>
                  <div className="text-[11px] text-[#5F6A88] mb-0.5">Priority</div>
                  <div className="text-[#0B1533] capitalize">{ticket.priority}</div>
                </div>
                <div>
                  <div className="text-[11px] text-[#5F6A88] mb-0.5">Channel</div>
                  <div className="text-[#0B1533]">{CHANNEL_LABELS[ticket.channel] ?? ticket.channel}</div>
                </div>
                <div>
                  <div className="text-[11px] text-[#5F6A88] mb-0.5">Business Name</div>
                  <div className="text-[#0B1533]">{ticket.whiteLabel ?? "-"}</div>
                </div>
                <div>
                  <div className="text-[11px] text-[#5F6A88] mb-0.5">StackShift Site</div>
                  <div className="text-[#0B1533]">{ticket.stackShiftSite ?? "-"}</div>
                </div>
                <div>
                  <div className="text-[11px] text-[#5F6A88] mb-0.5">SLA Due</div>
                  <div className="text-[#0B1533]"><LocalDateTime iso={ticket.slaDueAt} options={DATE_TIME_FULL} /></div>
                </div>
                <div>
                  <div className="text-[11px] text-[#5F6A88] mb-0.5">First Response</div>
                  <div className="text-[#0B1533]"><LocalDateTime iso={ticket.firstResponseAt} options={DATE_TIME_FULL} /></div>
                </div>
                {ticket.zohoTicketNumber && (
                  <div>
                    <div className="text-[11px] text-[#5F6A88] mb-0.5">Zoho Ticket #</div>
                    <div className="text-[#0B1533]">{ticket.zohoTicketNumber}</div>
                  </div>
                )}
              </div>
            </div>

          </div>

          {/* Right: Subject + Conversation */}
          <div className="space-y-4 min-w-0 order-1 lg:order-2">
            {ticket.deletedAt && (
              <div className="flex items-center justify-between gap-3 flex-wrap rounded-[14px] border border-[#F5C6C0] bg-[#FDF1EF] px-4 py-3">
                <div className="flex items-center gap-2 text-[13px] text-[#8A2A1F]">
                  <Trash2 size={14} className="shrink-0" />
                  <span>
                    Deleted on <LocalDateTime iso={ticket.deletedAt} options={DATE_TIME_FULL} />
                    {ticket.deletedByName ? ` by ${ticket.deletedByName}` : ""}. Hidden from the Inbox.
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {deleteError && <span className="text-[11px] text-[#C0392B]">{deleteError}</span>}
                  {ticket.abilities.deleteRestore && <button
                    type="button"
                    onClick={handleRestore}
                    disabled={deleteBusy}
                    className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[8px] border border-[#E2E7F2] bg-white text-[12px] font-semibold text-[#0B1533] transition-colors hover:bg-[#F0F7FF] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[#007BFF]/20 disabled:opacity-60"
                  >
                    {deleteBusy ? <Loader2 size={13} className="animate-spin" /> : <RotateCcw size={13} />}
                    Restore
                  </button>}
                </div>
              </div>
            )}
            <div>
              <div className="flex items-center gap-2 mb-1">
                <span className="text-[11px] font-mono text-[#5F6A88]">{ticket.displayId}</span>
                <Chip tone={STATUS_TONE[status]}>{STATUS_LABELS[status]}{status === "on_hold" && hold ? ` · ${HOLD_REASON_CHIP[hold.reason]}` : ""}</Chip>
              </div>
              <h1 className="font-heading text-[20px] font-bold tracking-[-0.02em] text-[#0B1533]">{ticket.subject}</h1>
              {ticket.duplicateOf && (
                <p className="mt-1 text-[12px] text-amber-700">
                  Duplicate of ticket{" "}
                  <Link
                    href={`/desk/inbox/${ticket.duplicateOf.inboxId}`}
                    className="font-semibold underline transition-colors hover:text-amber-900"
                  >
                    #{ticket.duplicateOf.ticketNumber}
                  </Link>{" "}
                  — {duplicateQualifier(ticket.duplicateOf.via)}; open it to see the other copy.
                </p>
              )}
              <p className="text-[13px] text-[#5F6A88] mt-0.5">
                {ticket.contactName} · <LocalDateTime iso={ticket.createdAt} options={DATE_TIME_FULL} />
              </p>
            </div>

            <div className="rounded-[14px] border border-[#E2E7F2] bg-white overflow-hidden">
              {/* No overflow-x here: it would create a clipping context that hides the
                  view-switcher dropdown (task 323). The tab set is small (max 3). */}
              <div className="px-5 border-b border-[#EDF0F7] flex items-center gap-5 flex-wrap">
                {splitView ? (
                  <>
                    <ViewSwitchTab
                      count={threads.length}
                      label="Threads"
                      active={!attachmentsOpen && convView === "threads"}
                      onSelect={() => goToView("threads")}
                      menuLabel="Conversations"
                      menuCount={messages.length}
                      onMenuSelect={() => goToView("conversations")}
                    />
                    <button
                      onClick={() => goToView("comments")}
                      className={cn(TAB_BASE, !attachmentsOpen && convView === "comments" ? TAB_ACTIVE : TAB_INACTIVE)}
                    >
                      <span className="font-mono text-[11px] opacity-60">{comments.length}</span>
                      Comments
                    </button>
                  </>
                ) : (
                  <ViewSwitchTab
                    count={messages.length}
                    label="Conversations"
                    active={!attachmentsOpen}
                    onSelect={() => goToView("conversations")}
                    menuLabel="Threads"
                    menuCount={threads.length}
                    onMenuSelect={() => goToView("threads")}
                  />
                )}
                <button
                  onClick={goToAttachments}
                  className={cn(TAB_BASE, attachmentsOpen ? TAB_ACTIVE : TAB_INACTIVE)}
                >
                  <span className="font-mono text-[11px] opacity-60">{attachmentCount}</span>
                  Attachments
                </button>

                {!attachmentsOpen && (
                  <div className="ml-auto flex items-center gap-2 py-1.5">
                    {ticket.abilities.reply && (convView === "conversations" || convView === "threads") && (
                      <button
                        onClick={() => setComposerMode("reply")}
                        aria-label="Reply to the customer"
                        className={cn(
                          ACTION_BTN_BASE,
                          composerMode === "reply"
                            ? "bg-[#007BFF] text-white"
                            : cn(ACTION_BTN_IDLE, "hover:border-[#A8C6F5]")
                        )}
                      >
                        <Reply size={13} /> Reply
                      </button>
                    )}
                    {ticket.abilities.reply && (convView === "conversations" || convView === "threads") && threadCount > 0 && (
                      <button
                        onClick={() => openForward(null)}
                        aria-label="Forward the whole conversation"
                        className={cn(
                          ACTION_BTN_BASE,
                          composerMode === "forward"
                            ? "bg-[#007BFF] text-white"
                            : cn(ACTION_BTN_IDLE, "hover:border-[#A8C6F5]")
                        )}
                      >
                        <Forward size={13} /> Forward
                      </button>
                    )}
                    {ticket.abilities.addNote && (convView === "conversations" || convView === "comments") && (
                      <button
                        onClick={() => setComposerMode("comment")}
                        aria-label="Add an internal comment"
                        className={cn(
                          ACTION_BTN_BASE,
                          composerMode === "comment"
                            ? "bg-[#8A5A00] text-white"
                            : cn(ACTION_BTN_IDLE, "hover:border-[#E0C088]")
                        )}
                      >
                        <MessageSquare size={13} /> Comment
                      </button>
                    )}
                  </div>
                )}
              </div>

              {ticket.abilities.reply && (
                <ScheduledReplies inboxId={ticket.inboxId} refreshKey={scheduledRefresh} onEdit={editScheduled} onSent={() => router.refresh()} onAvailable={setScheduleAvailable} />
              )}

              {attachmentsOpen ? (
                <AttachmentsTab
                  inboxId={ticket.inboxId}
                  messages={messages}
                  copyAttachmentUrl={copyAttachmentUrl}
                  autoOpenAttachmentId={deepLinkedAttachmentId}
                />
              ) : composerMode === "reply" ? (
                <div className="px-5 py-4">
                  <div className="mb-3 text-[13px] font-semibold text-[#0B1533]">
                    Replying to {ticket.contactName}
                  </div>
                  <ReplyComposer
                    fromAddress={fromAddress}
                    recipients={replyRecipients}
                    onRecipientsChange={setReplyRecipients}
                    recipientsEditable={recipientsEditable}
                    editorKey={replyEditorKey}
                    onChange={setReplyBody}
                    onEmptyChange={setReplyEmpty}
                    saving={replySaving}
                    error={replyError}
                    sendDisabled={replySaving || replyEmpty || (!recipientsEditable && !ticket.contactEmail)}
                    onSend={handleSendReply}
                    onCancel={() => {
                      handleCancelReply();
                      setComposerMode("none");
                    }}
                    onSchedule={scheduleAvailable ? handleScheduleReply : undefined}
                    scheduleInitialIso={editingScheduled?.mode === "reply" ? editingScheduled.sendAt : null}
                    hideSend={editingScheduled?.mode === "reply"}
                    initialHtml={replyInitialHtml}
                    suggest={ticket.abilities.suggestReply && editingScheduled?.mode !== "reply" ? {
                      ticketId: ticket.inboxId, disabledReason: ticket.suggestReplyBlocked, answered: ticket.suggestReplyAnswered, currentHtml: replyBody, empty: replyEmpty, onApply: applySuggestion,
                    } : undefined}
                  />
                </div>
              ) : composerMode === "forward" ? (
                <div className="px-5 py-4">
                  <div className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">
                    <span className="font-semibold text-[#0B1533]">
                      {forwardMessage ? (
                        <>
                          Forwarding the message from {forwardMessage.authorName},{" "}
                          <LocalDateTime iso={forwardMessage.createdAt} options={DATE_TIME_FULL} />
                        </>
                      ) : (
                        `Forwarding the whole conversation (${threadCount} message${threadCount === 1 ? "" : "s"})`
                      )}
                    </span>
                    {forwardMessage && (
                      <button
                        type="button"
                        onClick={() => setForwardMessageId(null)}
                        disabled={forwardSaving}
                        className="text-[12px] text-[#007BFF] hover:underline disabled:opacity-40"
                      >
                        Forward the whole conversation instead
                      </button>
                    )}
                  </div>
                  <ReplyComposer
                    fromAddress={fromAddress}
                    recipients={forwardRecipients}
                    onRecipientsChange={setForwardRecipients}
                    recipientsEditable
                    editorKey={forwardEditorKey}
                    onChange={setForwardNote}
                    onEmptyChange={() => {}}
                    saving={forwardSaving}
                    error={forwardError}
                    // Not disabled on an empty To: clicking Send blurs the To input, which commits a typed address
                    // first (same as Reply); handleSendForward still rejects an empty To.
                    sendDisabled={forwardSaving}
                    onSend={handleSendForward}
                    onCancel={() => {
                      resetForward();
                      setEditingScheduled(null);
                      setForwardInitialHtml("");
                      setComposerMode("none");
                    }}
                    onSchedule={scheduleAvailable ? handleScheduleForward : undefined}
                    scheduleInitialIso={editingScheduled?.mode === "forward" ? editingScheduled.sendAt : null}
                    hideSend={editingScheduled?.mode === "forward"}
                    initialHtml={forwardInitialHtml}
                    placeholder="Add a note (optional)…"
                    hint="Sent as a new email with the original attachments. A private note records who it went to."
                    sendLabel="Forward"
                  />
                </div>
              ) : (
                <>
                  {composerMode === "comment" && (
                    <div className="px-5 py-4 border-b border-[#EDF0F7] bg-[#FEFCF6]">
                      <div className="flex items-center justify-between mb-1.5">
                        <div className="text-[11px] font-semibold text-[#8A5A00]">
                          Add internal note (staff only — not sent to the customer)
                        </div>
                        {convView !== "comments" && (
                          <button
                            onClick={() => {
                              handleCancelNote();
                              setComposerMode("none");
                            }}
                            className="text-[11px] text-[#5F6A88] hover:text-[#0B1533] transition-colors"
                          >
                            Cancel
                          </button>
                        )}
                      </div>
                      <RichTextEditor
                        key={noteEditorKey}
                        onChange={setNoteBody}
                        onEmptyChange={setNoteEmpty}
                        placeholder="Write a note visible only to staff…"
                        disabled={noteSaving}
                      />
                      <div className="flex items-center justify-between mt-2">
                        {noteError ? <span className="text-[11px] text-[#C0392B]">{noteError}</span> : <span />}
                        <button
                          onClick={handleAddNote}
                          disabled={noteSaving || noteEmpty}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#0B1533] text-white text-[12px] font-medium hover:bg-[#1a2547] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                        >
                          {noteSaving ? "Adding…" : "Add Note"}
                        </button>
                      </div>
                    </div>
                  )}
                  <ConversationThread
                    key={convView}
                    inboxId={ticket.inboxId}
                    ticketDbId={ticket.id}
                    subject={ticket.subject}
                    messages={shownMessages}
                    copyAttachmentUrl={copyAttachmentUrl}
                    canDeleteMessages={canDeleteMessages}
                    onForward={ticket.abilities.reply ? openForward : undefined}
                  />
                </>
              )}
            </div>
          </div>
        </div>
      </div>
      {holdDialog.dialog}
    </div>
  );
}
