"use client";

import { useState } from "react";
import { NOTIFICATION_TYPES } from "@/lib/notifications/types";
import { cn } from "@/lib/utils";

const GROUPS = [...new Set(NOTIFICATION_TYPES.map((e) => e.group))];

// Task 662 — per-type push on/off. Saved on each switch (optimistic, reverted on error). The bell
// always shows every notification; only the push alert is muted.
export function NotificationMutes({ initialMuted }: { initialMuted: string[] }) {
  const [muted, setMuted] = useState(() => new Set(initialMuted));
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function toggle(type: string) {
    const push = muted.has(type); // currently muted → turn push back on
    const flip = (s: Set<string>, mute: boolean) => { const n = new Set(s); if (mute) n.add(type); else n.delete(type); return n; };
    setMuted((s) => flip(s, !push));
    setSaving(type);
    setError(null);
    const res = await fetch("/api/me/notification-preferences", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type, push }) });
    setSaving(null);
    if (!res.ok) {
      setMuted((s) => flip(s, push)); // revert only this type
      const j = (await res.json().catch(() => null)) as { error?: string } | null;
      setError(j?.error ?? "Couldn't save that setting. Try again.");
    }
  }

  return (
    <section aria-labelledby="mutes-h" className="rounded-xl border border-[#E2E7F2] bg-white p-5">
      <h2 id="mutes-h" className="text-[14px] font-semibold text-[#0B1533]">Push alerts by type</h2>
      <p className="mt-1 text-[12px] text-[#5F6A88]">Turn off the push alert for a type you don&rsquo;t need on your phone. The bell in the Hub still shows everything.</p>
      {error && <p role="alert" className="mt-3 text-[12px] text-[#C0392B]">{error}</p>}
      <div className="mt-4 space-y-5">
        {GROUPS.map((g) => (
          <fieldset key={g}>
            <legend className="mb-2 text-[9.5px] font-bold uppercase tracking-[0.09em] text-[#5F6A88]">{g}</legend>
            <ul className="divide-y divide-[#EDF0F7] rounded-lg border border-[#EDF0F7]">
              {NOTIFICATION_TYPES.filter((e) => e.group === g).map((e) => {
                const on = !muted.has(e.type);
                return (
                  <li key={e.type} className="flex items-center justify-between gap-3 px-3 py-2.5">
                    <span id={`mute-${e.type}`} className="text-[13px] text-[#3A4565]">{e.label}</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={on}
                      aria-labelledby={`mute-${e.type}`}
                      disabled={saving === e.type}
                      onClick={() => void toggle(e.type)}
                      className={cn(
                        "relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#007BFF] disabled:opacity-60",
                        on ? "bg-[#007BFF]" : "bg-[#C9D1E3]"
                      )}
                    >
                      <span className={cn("inline-block size-4 rounded-full bg-white shadow transition-transform", on ? "translate-x-4.5" : "translate-x-0.5")} />
                      <span className="sr-only">{on ? "Push on" : "Push off"}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </fieldset>
        ))}
      </div>
    </section>
  );
}
