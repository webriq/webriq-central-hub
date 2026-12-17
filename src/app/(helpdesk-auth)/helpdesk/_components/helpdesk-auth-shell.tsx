import { HelpdeskLogo } from "@/components/helpdesk/helpdesk-logo";

// Task 666 (R2b, U3) — the WebriQ Helpdesk sign-in frame: light, one card centred on the screen, no Hub links.
// `helpdesk-light` (globals.css) puts the shared auth inputs back on light colours: <html> is always `dark` for the Hub.
// On short screens the column grows past the viewport and scrolls instead of clipping (min-h + my-auto, not fixed centring).
export function HelpdeskAuthShell({ title, subtitle, children }: { title: string; subtitle?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="helpdesk-light flex min-h-dvh flex-col bg-helpdesk-bg px-4 py-8 font-sans text-helpdesk-text sm:py-12">
      <div className="mx-auto my-auto flex w-full max-w-md flex-col gap-7">
        <HelpdeskLogo size="lg" className="self-center" />
        <main className="rounded-2xl border border-helpdesk-line bg-white p-6 shadow-sm sm:p-8">
          <h1 className="font-heading text-2xl font-bold tracking-tight text-helpdesk-ink">{title}</h1>
          {subtitle && <p className="mt-1.5 text-sm text-helpdesk-muted">{subtitle}</p>}
          <div className="mt-6">{children}</div>
        </main>
        <p className="text-center text-xs text-helpdesk-muted">Need access? Ask your WebriQ project manager to add you.</p>
      </div>
    </div>
  );
}
