"use client";

import { useEffect } from "react";

// Task 535 — fire-and-forget beacon: "the current user picked this customer in the By customer
// panel", for the panel's Recent group (customer_views, migration 196). Mirrors
// _shared/_record-project-view.tsx: throttled per browser session, every failure swallowed.
const THROTTLE_MS = 5 * 60 * 1000;

export default function RecordCustomerView({ customerId }: { customerId: string }) {
  useEffect(() => {
    const key = `customer-view:${customerId}`;
    try {
      const last = Number(sessionStorage.getItem(key) ?? 0);
      if (last && Date.now() - last < THROTTLE_MS) return;
      sessionStorage.setItem(key, String(Date.now()));
    } catch {
      // sessionStorage unavailable — record anyway.
    }
    fetch(`/api/v2/customers/${encodeURIComponent(customerId)}/view`, { method: "POST", keepalive: true }).catch(() => {});
  }, [customerId]);

  return null;
}
