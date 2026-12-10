"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { BellOff, BellRing, Loader2 } from "lucide-react";
import { btn } from "@/app/(hub)/hr/_components/ui";
import { pushStatus, subscribePush, unsubscribePush, type PushStatus } from "@/lib/push/client";

const TEXT: Record<PushStatus, string> = {
  on: "On. This browser gets push alerts for your notifications.",
  off: "Off. This browser doesn't get push alerts.",
  denied: "Blocked in this browser's settings. Allow notifications for this site there, then reload.",
  unsupported: "Push alerts aren't available in this browser right now. Try reloading, or use another browser.",
};

// Task 662 — push state for this device only (each browser/phone subscribes separately).
export function PushDevice() {
  const [status, setStatus] = useState<PushStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    pushStatus().then(setStatus).catch(() => setStatus("unsupported"));
  }, []);

  async function toggle() {
    setBusy(true);
    setError(null);
    try {
      const next = status === "on" ? await unsubscribePush() : await subscribePush();
      setStatus(next);
      if (next === "on") toast.success("Push alerts are on for this browser");
      if (next === "off" && status === "on") toast.success("Push alerts are off for this browser");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const canToggle = status === "on" || status === "off";

  return (
    <section aria-labelledby="push-h" className="rounded-xl border border-[#E2E7F2] bg-white p-5">
      <h2 id="push-h" className="text-[14px] font-semibold text-[#0B1533]">Push on this device</h2>
      <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="flex items-center gap-2 text-[13px] text-[#3A4565]" aria-live="polite">
          {status === null ? (
            <><Loader2 size={14} className="animate-spin text-[#5F6A88]" aria-hidden /> Checking this browser…</>
          ) : (
            <>{status === "on" ? <BellRing size={14} className="shrink-0 text-[#177E48]" aria-hidden /> : <BellOff size={14} className="shrink-0 text-[#5F6A88]" aria-hidden />} {TEXT[status]}</>
          )}
        </p>
        {canToggle && (
          <button type="button" className={status === "on" ? btn.ghost : btn.blue} onClick={() => void toggle()} disabled={busy}>
            {busy && <Loader2 size={12} className="animate-spin" aria-hidden />}
            {status === "on" ? "Turn off" : "Turn on"}
          </button>
        )}
      </div>
      {error && <p role="alert" className="mt-2 text-[12px] text-[#C0392B]">{error}</p>}
    </section>
  );
}
