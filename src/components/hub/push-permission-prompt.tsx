"use client";

import { useEffect } from "react";
import { subscribePush } from "@/lib/push/client";

// Asks once (only while the browser's permission is still "default"); /profile can turn push on or
// off later (task 662). Subscribe logic lives in src/lib/push/client.ts.
export default function PushPermissionPrompt() {
  useEffect(() => {
    if (typeof window === "undefined" || !("Notification" in window) || Notification.permission !== "default") return;
    // Push subscription is non-critical — fail silently
    subscribePush().catch(() => {});
  }, []);

  return null;
}
