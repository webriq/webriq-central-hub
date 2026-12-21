"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { confirmPasswordChange, registerFromInvite } from "@/app/(auth)/actions";
import { createClient } from "@/lib/supabase/client";
import { PasswordInput } from "@/components/auth/password-input";
import { PasswordStrength } from "@/components/auth/password-strength-meter";
import { AuthErrorBanner } from "@/components/auth/auth-error-banner";
import { AuthSubmitButton } from "@/components/auth/auth-submit-button";
import { getOrCreateDeviceId } from "@/lib/auth/device-id";
import { HELPDESK_HOME, HELPDESK_LOGIN } from "@/lib/helpdesk/paths";
import { HELPDESK_LINK_EXPIRED } from "@/lib/helpdesk/copy";
import { HelpdeskAuthShell } from "../_components/helpdesk-auth-shell";

type Mode = "invite" | "change";
type SessionState = { status: "loading" } | { status: "error" } | { status: "ready"; mode: Mode; email: string; firstName: string | null };

// Task 666 (R2b) — where a Helpdesk invite (or "Resend invite") lands: ?token_hash=…&type=recovery opens a session and the
// client picks a password (registerFromInvite, surface "helpdesk" → device code → /helpdesk). Without a token it is the
// last step of "Forgot password?" or a forced password change: the existing session sets a new password.
export default function HelpdeskSetPasswordPage() {
  const router = useRouter();
  const [state, setState] = useState<SessionState>({ status: "loading" });
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const supabase = createClient();
    async function init() {
      const params = new URLSearchParams(window.location.search);
      const tokenHash = params.get("token_hash");
      let mode: Mode = "change";
      if (tokenHash && params.get("type") === "recovery") {
        const { error: verifyErr } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: "recovery" });
        // Drop the one-time token from the address bar either way (it can't be reused).
        window.history.replaceState(null, "", window.location.pathname);
        if (verifyErr) { setState({ status: "error" }); return; }
        mode = "invite";
      }
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.user) { setState({ status: "error" }); return; }
      const fullName = (session.user.user_metadata?.full_name as string | undefined)?.trim();
      setState({ status: "ready", mode, email: session.user.email ?? "", firstName: fullName ? fullName.split(/\s+/)[0] : null });
    }
    init();
  }, []);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (state.status !== "ready") return;
    setError(null);
    if (password.length < 8) { setError("Use at least 8 characters."); return; }
    if (password !== confirm) { setError("The two passwords don't match."); return; }
    setLoading(true);

    if (state.mode === "invite") {
      const result = await registerFromInvite(password, getOrCreateDeviceId(), "helpdesk");
      if (result.error) { setError(result.error); setLoading(false); return; }
      router.push(result.redirect ?? HELPDESK_HOME);
      return;
    }
    const result = await confirmPasswordChange(password);
    if (result.error) { setError(result.error); setLoading(false); return; }
    router.push(HELPDESK_HOME);
  }

  if (state.status === "loading") {
    return (
      <HelpdeskAuthShell title="One moment…">
        <p role="status" className="flex items-center gap-3 text-sm text-helpdesk-muted">
          <span className="h-5 w-5 animate-spin rounded-full border-2 border-auth-blue border-t-transparent" aria-hidden />
          Checking your link…
        </p>
      </HelpdeskAuthShell>
    );
  }

  if (state.status === "error") {
    return (
      <HelpdeskAuthShell title="Link expired">
        <AuthErrorBanner message={HELPDESK_LINK_EXPIRED} />
        <Link href={HELPDESK_LOGIN} className="mt-6 inline-flex items-center gap-1.5 text-sm font-semibold text-auth-blue-700 transition-colors hover:text-auth-navy">
          <ArrowLeft className="h-4 w-4" aria-hidden />
          Go to sign in
        </Link>
      </HelpdeskAuthShell>
    );
  }

  const isInvite = state.mode === "invite";
  return (
    <HelpdeskAuthShell
      title={isInvite ? `Welcome${state.firstName ? `, ${state.firstName}` : ""}` : "Choose a new password"}
      subtitle={isInvite ? "Choose a password to finish setting up your WebriQ Helpdesk sign-in." : "Use at least 8 characters."}
    >
      <form onSubmit={handleSubmit} className="space-y-5">
        <div className="space-y-1.5">
          <label htmlFor="email" className="text-xs font-semibold leading-none text-helpdesk-ink">Email</label>
          <input
            id="email"
            type="email"
            value={state.email}
            readOnly
            className="flex h-12 w-full cursor-not-allowed rounded-md border border-helpdesk-line bg-helpdesk-bg px-3 text-sm text-helpdesk-muted"
          />
        </div>
        <PasswordInput
          id="password"
          label="Password"
          value={password}
          onChange={setPassword}
          autoComplete="new-password"
          placeholder="At least 8 characters"
          hint={<PasswordStrength password={password} />}
        />
        <PasswordInput
          id="confirmPassword"
          label="Confirm password"
          value={confirm}
          onChange={setConfirm}
          autoComplete="new-password"
          placeholder="Type it again"
        />
        <div aria-live="polite"><AuthErrorBanner message={error} /></div>
        <AuthSubmitButton loading={loading} loadingLabel="Saving…" label={isInvite ? "Set password" : "Save password"} />
      </form>
    </HelpdeskAuthShell>
  );
}
