"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Mail } from "lucide-react";
import { requestPasswordReset } from "@/app/(auth)/actions";
import { AuthSubmitButton } from "@/components/auth/auth-submit-button";
import { HELPDESK_LOGIN, HELPDESK_VERIFY } from "@/lib/helpdesk/paths";
import { HelpdeskAuthShell } from "../_components/helpdesk-auth-shell";

// Task 666 (R2b) — Helpdesk "Forgot password?": request a 6-digit code (always the same answer, whether or not the email
// is a Helpdesk user), enter it on /helpdesk/verify, then set a new password on /helpdesk/set-password.
export default function HelpdeskForgotPasswordPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const value = email.trim();
    if (!value) return;
    setLoading(true);
    await requestPasswordReset(value, "helpdesk");
    router.push(`${HELPDESK_VERIFY}?purpose=reset&email=${encodeURIComponent(value)}`);
  }

  return (
    <HelpdeskAuthShell title="Reset your password" subtitle="Enter the email you sign in with and we'll send you a 6-digit code.">
      <form onSubmit={handleSubmit} className="space-y-5">
        <div className="space-y-1.5">
          <label htmlFor="email" className="text-xs font-semibold leading-none text-helpdesk-ink">Email</label>
          <div className="relative">
            <input
              id="email"
              type="email"
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
              autoFocus
              required
              placeholder="you@company.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="peer flex h-12 w-full rounded-md border border-input bg-transparent pl-11 pr-3 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-auth-blue focus-visible:ring-offset-2"
            />
            <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-helpdesk-muted transition-colors peer-focus:text-auth-blue" aria-hidden />
          </div>
        </div>
        <AuthSubmitButton loading={loading} loadingLabel="Sending…" label="Send code" />
      </form>
      <Link href={HELPDESK_LOGIN} className="mt-6 inline-flex items-center gap-1.5 text-sm font-semibold text-auth-blue-700 transition-colors hover:text-auth-navy">
        <ArrowLeft className="h-4 w-4" aria-hidden />
        Back to sign in
      </Link>
    </HelpdeskAuthShell>
  );
}
