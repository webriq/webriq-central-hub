"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, ChevronDown, Clock, Forward, Reply } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

// Task 628 — the "Scheduled for <date time>" cards above the thread. Shown to anyone with desk.reply (the API answers 403 otherwise, and the
// list then renders nothing). Edit is the author's only; Send now and Cancel are for every desk.reply holder (the API says which). A warning
// badge notes a customer reply or a closed ticket since scheduling; the message still sends (Allen, decision 3).

export type ScheduledItem = {
  id: string;
  mode: "reply" | "forward";
  status: "scheduled" | "sending" | "failed";
  error: string | null;
  sendAt: string;
  createdAt: string;
  createdBy: string;
  authorName: string | null;
  bodyHtml: string;
  to: string[];
  cc: string[];
  bcc: string[];
  forwardMessageId: string | null;
  warnings: { customerRepliedSince: boolean; ticketClosed: boolean };
  abilities: { cancel: boolean; sendNow: boolean; edit: boolean };
};

const WHEN: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" };
const REFRESH_MS = 30_000;

const textOf = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

function recipientsSummary(it: ScheduledItem): string {
  const parts = [it.to.length ? `To ${it.to.join(", ")}` : "", it.cc.length ? `Cc ${it.cc.join(", ")}` : "", it.bcc.length ? `Bcc ${it.bcc.join(", ")}` : ""].filter(Boolean);
  return parts.join(" · ") || "The ticket's contact";
}

function Badge({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-[#FFF4E0] px-2 py-0.5 text-[11px] font-medium text-[#8A5A00]">
      <AlertTriangle size={11} aria-hidden="true" /> {children}
    </span>
  );
}

function Card({ it, inboxId, onEdit, onChanged }: { it: ScheduledItem; inboxId: string; onEdit: (it: ScheduledItem) => void; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<"send" | "cancel" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const failed = it.status === "failed";
  const sending = it.status === "sending";
  const preview = textOf(it.bodyHtml);
  const url = `/api/desk/tickets/${inboxId}/scheduled/${it.id}`;

  async function act(kind: "send" | "cancel") {
    setBusy(kind);
    setError(null);
    try {
      const res = await fetch(kind === "send" ? `${url}/send-now` : url, { method: kind === "send" ? "POST" : "DELETE" });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? `HTTP ${res.status}`);
      }
      toast.success(kind === "send" ? "Sent" : failed ? "Dismissed" : "Scheduled message cancelled");
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
      onChanged();
    } finally {
      setBusy(null);
    }
  }

  const btn = "inline-flex min-h-11 items-center justify-center rounded-full border px-3 text-[12px] font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed md:min-h-0 md:py-1";
  return (
    <div className={cn("rounded-[12px] border px-4 py-3", failed ? "border-[#F2C4BE] bg-[#FEF5F4]" : "border-[#D6E4FB] bg-[#F5F9FF]")}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px]">
        {it.mode === "reply" ? <Reply size={13} className="text-[#007BFF]" aria-hidden="true" /> : <Forward size={13} className="text-[#007BFF]" aria-hidden="true" />}
        <span className="font-semibold text-[#0B1533]">
          {failed ? "Scheduled " : sending ? "Sending " : "Scheduled for "}
          {!failed && !sending && new Date(it.sendAt).toLocaleString(undefined, WHEN)}
          {failed && "message not sent"}
          {sending && "now…"}
        </span>
        <span className="text-[#5F6A88]">
          {it.mode === "reply" ? "Reply" : "Forward"} by {it.authorName ?? "a teammate"}
        </span>
        {it.warnings.customerRepliedSince && <Badge>Customer replied since you scheduled this</Badge>}
        {it.warnings.ticketClosed && <Badge>Ticket closed since you scheduled this</Badge>}
      </div>
      <div className="mt-1 break-words text-[12px] text-[#5F6A88]">{recipientsSummary(it)}</div>
      {failed && it.error && <div className="mt-1 break-words text-[12px] text-[#C0392B]">{it.error}</div>}
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="mt-1 inline-flex min-h-11 items-center gap-1 text-[12px] text-[#007BFF] transition-colors hover:underline md:min-h-0"
      >
        <ChevronDown size={12} className={cn("transition-transform", open && "rotate-180")} aria-hidden="true" /> {open ? "Hide message" : "Show message"}
      </button>
      {open && <div className="mt-1 whitespace-pre-wrap break-words rounded-[8px] bg-white px-3 py-2 text-[12.5px] text-[#3A4565]">{preview || "(no text)"}</div>}
      {error && <div className="mt-1 text-[11px] text-[#C0392B]">{error}</div>}
      <div className="mt-2 flex flex-wrap gap-2">
        {it.abilities.edit && (
          <button type="button" onClick={() => onEdit(it)} disabled={busy !== null} className={cn(btn, "border-[#E2E7F2] bg-white text-[#3A4565] hover:border-[#A8C6F5]")}>
            Edit
          </button>
        )}
        {it.abilities.sendNow && (
          <button type="button" onClick={() => act("send")} disabled={busy !== null} className={cn(btn, "border-transparent bg-[#007BFF] text-white hover:bg-[#0066D6]")}>
            {busy === "send" ? "Sending…" : "Send now"}
          </button>
        )}
        {it.abilities.cancel && (
          <button type="button" onClick={() => act("cancel")} disabled={busy !== null} className={cn(btn, "border-[#E2E7F2] bg-white text-[#C0392B] hover:border-[#F2C4BE]")}>
            {busy === "cancel" ? "Cancelling…" : failed ? "Dismiss" : "Cancel"}
          </button>
        )}
      </div>
    </div>
  );
}

export default function ScheduledReplies({ inboxId, refreshKey, onEdit, onSent, onAvailable }: { inboxId: string; refreshKey: number; onEdit: (it: ScheduledItem) => void; onSent: () => void; onAvailable: (available: boolean) => void }) {
  const [items, setItems] = useState<ScheduledItem[]>([]);
  const [tick, setTick] = useState(0);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/desk/tickets/${inboxId}/scheduled`, { cache: "no-store" });
      // Schedule is offered once this list has loaded. It is withdrawn only for 403 (no desk.reply) and 409 (migration 250 not applied); a transient
      // error or a network failure leaves both the button and the cards as they were.
      if (res.ok) onAvailable(true);
      else if (res.status === 403 || res.status === 409) {
        onAvailable(false);
        setItems([]);
        return;
      } else return;
      const data = (await res.json()) as { items: ScheduledItem[] };
      setItems((prev) => {
        // A card that disappeared because it was delivered: refresh the thread so the sent message shows.
        if (prev.some((p) => p.status !== "failed" && !data.items.some((n) => n.id === p.id))) onSent();
        return data.items;
      });
    } catch {
      /* offline: keep what we have */
    }
  }, [inboxId, onSent, onAvailable]);

  useEffect(() => {
    // Deferred, not called synchronously in the effect body (react-hooks/set-state-in-effect), like the other fetch-driven effects here.
    Promise.resolve().then(load);
  }, [load, refreshKey, tick]);

  useEffect(() => {
    if (items.length === 0) return;
    const t = setInterval(() => setTick((n) => n + 1), REFRESH_MS);
    return () => clearInterval(t);
  }, [items.length]);

  if (items.length === 0) return null;
  return (
    <div className="space-y-2 px-5 pt-4" aria-label="Scheduled messages">
      <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#5F6A88]">
        <Clock size={12} aria-hidden="true" /> Scheduled
      </div>
      {items.map((it) => (
        <Card key={it.id} it={it} inboxId={inboxId} onEdit={onEdit} onChanged={() => setTick((n) => n + 1)} />
      ))}
    </div>
  );
}
