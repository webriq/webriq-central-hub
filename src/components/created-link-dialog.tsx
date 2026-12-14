"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { Check, CheckCircle2, Link2 } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { copyLink } from "@/app/(hub)/projects/_shared/_copy-link-button";

// Task 663 — shown right after a create modal closes (Desk Inbox "File a Ticket from message", Desk Tickets
// New Ticket, project New Task / New Ticket / Add subtask, status report New Task) so a PM can paste the new
// item's URL into a DM. Shell matches `ui/confirm-dialog.tsx`. Callers render it only when they have an href.

export type CreatedLinkInfo = {
  kind: "task" | "ticket";
  displayId: string | null;
  title: string;
  href: string;
  heading?: string;
  contextLine?: string;
};

export function CreatedLinkDialog({
  kind,
  displayId,
  title,
  href,
  heading,
  contextLine,
  onClose,
}: CreatedLinkInfo & { onClose: () => void }) {
  const headingId = useId();
  const copyRef = useRef<HTMLButtonElement>(null);
  const resetRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [copied, setCopied] = useState(false);
  const urlRef = useRef<HTMLInputElement>(null);

  // Show the absolute URL (what Copy link puts on the clipboard); `window` is only read after mount.
  useEffect(() => {
    if (!urlRef.current) return;
    try {
      urlRef.current.value = new URL(href, window.location.origin).href;
    } catch {
      urlRef.current.value = href;
    }
  }, [href]);

  // Callers pass an inline onClose; a ref keeps the mount effect (initial focus + Escape) from re-running on their re-renders.
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    copyRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (resetRef.current) clearTimeout(resetRef.current);
    };
  }, []);

  async function handleCopy() {
    const ok = await copyLink(href);
    if (!ok) {
      toast.error("Couldn't copy link");
      return;
    }
    setCopied(true);
    if (resetRef.current) clearTimeout(resetRef.current);
    resetRef.current = setTimeout(() => setCopied(false), 2000);
  }

  const noun = kind === "task" ? "Task" : "Ticket";

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-[#0B1533]/40 p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        className="w-full max-w-[440px] rounded-[14px] border border-[#E2E7F2] bg-white shadow-[0_8px_24px_rgba(7,17,51,0.10)] p-5 flex flex-col gap-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <div className="flex items-center justify-center shrink-0 w-9 h-9 rounded-full bg-[#E3F5EA] text-[#177E48]">
            <CheckCircle2 size={18} aria-hidden="true" />
          </div>
          <div className="flex min-w-0 flex-col gap-0.5 pt-0.5">
            <h2 id={headingId} className="text-[14px] font-semibold text-[#0B1533]">
              {heading ?? `${noun} created`}
            </h2>
            <p className="truncate text-[12px] text-[#5F6A88]">
              {displayId && <span className="font-mono text-[#3A4565]">{displayId}</span>}
              {displayId && " · "}
              {title}
            </p>
            {contextLine && <p className="truncate text-[12px] text-[#5F6A88]">{contextLine}</p>}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <input
            ref={urlRef}
            readOnly
            defaultValue={href}
            aria-label={`${noun} link`}
            onFocus={(e) => e.currentTarget.select()}
            className="h-8 min-w-0 flex-1 truncate rounded-lg border border-[#E2E7F2] bg-[#F4F6FB] px-2.5 font-mono text-[12px] text-[#3A4565] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#A8C6F5]"
          />
          <button
            ref={copyRef}
            type="button"
            onClick={handleCopy}
            className={cn(
              "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[12px] font-semibold cursor-pointer transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#A8C6F5] focus-visible:ring-offset-1",
              copied ? "bg-[#E3F5EA] text-[#177E48]" : "bg-[#007BFF] text-white hover:bg-[#0063D6]"
            )}
          >
            {copied ? <Check size={14} aria-hidden="true" /> : <Link2 size={14} aria-hidden="true" />}
            {copied ? "Copied" : "Copy link"}
          </button>
        </div>
        <span className="sr-only" aria-live="polite">
          {copied ? "Link copied" : ""}
        </span>

        <div className="flex items-center justify-end gap-2 border-t border-[#EDF0F7] pt-3">
          <Link
            href={href}
            onClick={onClose}
            className="inline-flex h-8 items-center px-3.5 rounded-full text-[12px] font-medium text-[#007BFF] hover:text-[#0063D6] hover:bg-[#F0F7FF] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#A8C6F5]"
          >
            Open {kind}
          </Link>
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-3.5 rounded-full border border-[#E2E7F2] bg-white text-[12px] font-medium text-[#3A4565] hover:border-[#A8C6F5] hover:text-[#0B1533] cursor-pointer transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#A8C6F5]"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
