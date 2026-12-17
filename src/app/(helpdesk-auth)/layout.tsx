import { Suspense } from "react";
import type { Metadata } from "next";

// Task 666 (R2b) — the WebriQ Helpdesk sign-in pages (/helpdesk/login, /verify, /forgot-password, /set-password).
// No session gate here: src/proxy.ts lets exactly these paths through signed out. Separate route group so the signed-in
// Helpdesk shell (`(helpdesk)/layout.tsx`, which requires a client session) doesn't wrap them.
// absolute: the root template would add "| WebriQ Central Hub" to a client-facing tab (task 666).
export const metadata: Metadata = { title: { absolute: "WebriQ Helpdesk", template: "%s | WebriQ Helpdesk" } };

export default function HelpdeskAuthLayout({ children }: { children: React.ReactNode }) {
  return <Suspense>{children}</Suspense>;
}
