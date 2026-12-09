"use client";

import { useEffect } from "react";
import { toast } from "sonner";

// Task 592 — one-time notice after a legacy URL redirected here (?moved=legacy). The param is
// dropped with history.replaceState, not router.replace: these pages are force-dynamic, so a Next
// navigation would re-run the server layout (task 359), and a reload must not toast again.
export default function MovedToast({ label }: { label: string }) {
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("moved") !== "legacy") return;
    url.searchParams.delete("moved");
    window.history.replaceState(window.history.state, "", url);
    toast.info(`This project moved to ${label}. Update any bookmarks.`);
  }, [label]);
  return null;
}
