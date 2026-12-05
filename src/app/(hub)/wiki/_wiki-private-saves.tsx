"use client";

import { useEffect, useMemo, useState } from "react";
import { Loader2, Lock, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import type { WikiPageDetail, WikiWorkingSaveDetail, WikiWorkingSaveSummary } from "@/types/wiki";
import { WikiDiffView, type WikiDiffSide } from "./_wiki-diff-view";
import { WikiChoiceDialog } from "./_wiki-conflict-modal";

// Task 552 — the caller's own private working-copy saves (migration 197) inside the History panel.
// Strictly owner-only: the list/detail/restore routes are session-scoped with owner-only RLS, so
// these rows exist for no one else, and they are tagged "Saved (private)" so they're never mistaken
// for a public revision. Restoring one puts it back into the caller's working copy — nothing live
// changes, so nothing is broadcast.

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

export function WikiPrivateSavesList({
  pageId,
  refreshKey,
  selectedId,
  onSelect,
}: {
  pageId: string;
  // Changes when the page or the working copy changes, so a restore shows up in the list.
  refreshKey: string;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const [saves, setSaves] = useState<WikiWorkingSaveSummary[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/wiki/pages/${pageId}/working-saves`)
      .then((res) => (res.ok ? res.json() : []))
      .then((rows: WikiWorkingSaveSummary[]) => { if (!cancelled) setSaves(rows); })
      .catch(() => { if (!cancelled) setSaves([]); });
    return () => { cancelled = true; };
  }, [pageId, refreshKey]);

  if (!saves || saves.length === 0) return null;

  return (
    <div className="mb-2 pb-2 border-b border-[#EDF0F7]">
      <div className="flex items-center gap-1.5 px-2.5 pt-1 pb-1.5 text-[10.5px] font-bold tracking-[0.03em] text-[#5F6A88]">
        <Lock size={10} /> YOUR UNPUBLISHED SAVES · ONLY YOU
      </div>
      {saves.map((save) => (
        <button
          key={save.id}
          type="button"
          onClick={() => onSelect(save.id)}
          className={cn(
            "w-full text-left rounded-[8px] px-2.5 py-2 mb-0.5 cursor-pointer transition-colors",
            save.id === selectedId ? "bg-[#FDEEE6]" : "hover:bg-[#F4F6FB]"
          )}
        >
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] font-semibold rounded-full px-1.5 py-px bg-[#FFF3D6] text-[#8A5A00]">
              {save.kind === "restore" ? "Restored (private)" : "Saved (private)"}
            </span>
            <span className="text-[11px] text-[#5F6A88]">{formatDateTime(save.createdAt)}</span>
          </div>
          <div className="mt-1 truncate text-[12px] font-semibold text-[#0B1533]">{save.title}</div>
        </button>
      ))}
    </div>
  );
}

export function WikiPrivateSaveDetail({
  detail,
  saveId,
  canWrite,
  editing,
  onRestored,
}: {
  detail: WikiPageDetail;
  saveId: string;
  canWrite: boolean;
  editing: boolean;
  onRestored: (result: { revision: number; workingCopy: true }) => void;
}) {
  const [data, setData] = useState<WikiWorkingSaveDetail | null>(null);
  const [compare, setCompare] = useState<"previous" | "published">("previous");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [restoring, setRestoring] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/wiki/pages/${detail.id}/working-saves/${saveId}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((body: WikiWorkingSaveDetail | null) => { if (!cancelled) setData(body); })
      .catch(() => { if (!cancelled) setData(null); });
    return () => { cancelled = true; };
  }, [detail.id, saveId]);

  const loading = data?.save.id !== saveId;
  const published: WikiDiffSide = useMemo(
    () => ({ title: detail.title, contentHtml: detail.contentHtml, tags: detail.tags }),
    [detail.title, detail.contentHtml, detail.tags]
  );

  const sides = useMemo(() => {
    if (!data || data.save.id !== saveId) return null;
    const save: WikiDiffSide = data.save;
    // The oldest private save has no predecessor: its "changes" are against the published page.
    if (compare === "previous" && data.previous) {
      return { oldSide: data.previous as WikiDiffSide, newSide: save, oldLabel: "Previous save", newLabel: "This save" };
    }
    return { oldSide: published, newSide: save, oldLabel: "Published page", newLabel: "This save" };
  }, [data, saveId, compare, published]);

  async function restore() {
    if (restoring) return;
    setRestoring(true);
    try {
      const res = await fetch(`/api/wiki/pages/${detail.id}/working-saves/${saveId}/restore`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ baseRevision: detail.revision }),
      });
      if (!res.ok) {
        toast.error("Couldn't restore this save.");
        return;
      }
      const body = (await res.json()) as { revision: number };
      toast.success("Restored into your unpublished changes");
      onRestored({ revision: body.revision, workingCopy: true });
    } finally {
      setRestoring(false);
      setConfirmOpen(false);
    }
  }

  return (
    <>
      <div className="flex items-center justify-between gap-3 flex-wrap mb-5">
        <div className="flex items-center gap-3 flex-wrap">
          <span className="flex items-center gap-1.5 text-[11px] font-semibold text-[#8A5A00] bg-[#FFF3D6] rounded-full px-2.5 py-1">
            <Lock size={11} /> Saved (private) — only you can see this
          </span>
          <div className="flex items-center rounded-full border border-[#E2E7F2] bg-white p-0.5" role="group" aria-label="Compare with">
            {(["previous", "published"] as const).map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => setCompare(value)}
                aria-pressed={compare === value}
                className={cn(
                  "text-[11px] font-semibold rounded-full px-2.5 py-1 cursor-pointer transition-colors",
                  compare === value ? "bg-[#0B1533] text-white" : "text-[#5F6A88] hover:text-[#0B1533]"
                )}
              >
                {value === "previous" ? "Changes in this save" : "Compare with published"}
              </button>
            ))}
          </div>
        </div>
        {canWrite && (
          <button
            type="button"
            onClick={() => setConfirmOpen(true)}
            disabled={restoring || editing}
            title={editing ? "Save or cancel your edits before restoring" : undefined}
            className="flex items-center gap-1.5 text-[12px] font-semibold bg-[#FB914E] text-[#471F02] rounded-full px-3.5 py-1.5 cursor-pointer transition-colors hover:bg-[#E2762F] hover:text-white disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <RotateCcw size={12} /> Restore into my changes
          </button>
        )}
      </div>

      {loading || !sides ? (
        <div className="flex items-center gap-2 text-[12px] text-[#94A3B8]">
          <Loader2 size={12} className="animate-spin" /> Loading changes…
        </div>
      ) : (
        <WikiDiffView {...sides} />
      )}

      {confirmOpen && (
        <WikiChoiceDialog
          title="Restore this private save?"
          body="Your unpublished changes will be replaced with this save. The published page is not affected, and the replaced version stays in your private saves, so this can be undone."
          onClose={() => setConfirmOpen(false)}
          actions={[
            { label: "Cancel", onClick: () => setConfirmOpen(false) },
            { label: "Restore", onClick: () => void restore(), variant: "primary", busy: restoring },
          ]}
        />
      )}
    </>
  );
}
