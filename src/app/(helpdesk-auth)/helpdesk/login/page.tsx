"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { Info, Mail } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { postLoginGate } from "@/app/(auth)/actions";
import { PasswordInput } from "@/components/auth/password-input";
import { AuthErrorBanner } from "@/components/auth/auth-error-banner";
import { AuthSubmitButton } from "@/components/auth/auth-submit-button";
import { getOrCreateDeviceId } from "@/lib/auth/device-id";
import { HELPDESK_FORGOT_PASSWORD, HELPDESK_VERIFY } from "@/lib/helpdesk/paths";
import { HELPDESK_CANNOT_SIGN_IN, HELPDESK_FROM_HUB_NOTICE } from "@/lib/helpdesk/copy";
import { HelpdeskAuthShell } from "../_components/helpdesk-auth-shell";

// Task 666 (R2b) — WebriQ Helpdesk sign-in. Same Supabase account and server gates as the Hub (postLoginGate with
// surface "helpdesk": staff refused before any code is sent, lockout, device code, removed access).
export default function HelpdeskLoginPage() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const returnTo = searchParams.get("returnTo") ?? undefined;
  const fromHub = searchParams.get("from") === "hub";
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    if (!email.trim() || !password) {
      setError("Enter your email and password.");
      return;
    }
    setLoading(true);

    const supabase = createClient();
    const { error: authError } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (authError) {
      // One message for a wrong password, an unknown email and removed (banned) access (R2b, AC20).
      setError(HELPDESK_CANNOT_SIGN_IN);
      setLoading(false);
      return;
    }

    const { redirect: dest, error: gateError, warning } = await postLoginGate(getOrCreateDeviceId(), returnTo, "helpdesk");
    if (gateError) {
      setError(gateError);
      setLoading(false);
      return;
    }
    const params = new URLSearchParams();
    if (warning) params.set("emailWarning", warning);
    // Keep where they were going across the code step (the verify page hands it back to postLoginGate).
    if (dest === HELPDESK_VERIFY && returnTo) params.set("returnTo", returnTo);
    const query = params.toString();
    router.push(query ? `${dest}?${query}` : dest);
  }

  return (
    <HelpdeskAuthShell title="Sign in" subtitle="Follow your requests and talk to the WebriQ team.">
      {fromHub && (
        <p role="status" className="mb-5 flex items-start gap-2 rounded-lg border border-auth-blue/20 bg-auth-blue/5 px-3 py-2.5 text-sm text-helpdesk-ink">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-auth-blue-700" aria-hidden />
          {HELPDESK_FROM_HUB_NOTICE}
        </p>
      )}
      <form onSubmit={handleSubmit} className="space-y-5" noValidate>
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

        <PasswordInput
          id="password"
          label="Password"
          value={password}
          onChange={setPassword}
          autoComplete="current-password"
          placeholder="Your password"
          headerAction={
            <Link href={HELPDESK_FORGOT_PASSWORD} className="text-sm font-semibold text-auth-blue-700 transition-colors hover:text-auth-navy">
              Forgot password?
            </Link>
          }
        />

        <div aria-live="polite"><AuthErrorBanner message={error} /></div>

        <AuthSubmitButton loading={loading} loadingLabel="Signing in…" label="Sign in" />
      </form>
    </HelpdeskAuthShell>
  );
}
