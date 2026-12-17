import { Inbox } from "lucide-react";

// Task 666 PR 1 — placeholder for the requests list (PR 2 builds it: tabs, search, filters, New request). It exists now
// so the access boundary and the sign-in flow can be tested end to end.
export default function HelpdeskHomePage() {
  return (
    <div className="mx-auto max-w-md rounded-2xl border border-helpdesk-line bg-white p-8 text-center shadow-sm">
      <Inbox className="mx-auto h-8 w-8 text-helpdesk-muted" aria-hidden />
      <h1 className="mt-3 font-heading text-lg font-semibold text-helpdesk-ink">You&apos;re signed in</h1>
      <p className="mt-1.5 text-helpdesk-muted">
        Your requests will appear here soon: send us support, development and change requests, share files and follow
        our progress.
      </p>
    </div>
  );
}
