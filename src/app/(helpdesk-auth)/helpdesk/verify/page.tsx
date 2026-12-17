"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { postLoginGate, requestPasswordReset, verifyOtpCode, verifyPasswordResetOtp } from "@/app/(auth)/actions";
import { createClient } from "@/lib/supabase/client";
import { AuthErrorBanner } from "@/components/auth/auth-error-banner";
import { AuthSubmitButton } from "@/components/auth/auth-submit-button";
import { OtpInput } from "@/components/auth/otp-input";
import { getDeviceId } from "@/lib/auth/device-id";
import { HELPDESK_SET_PASSWORD } from "@/lib/helpdesk/paths";
import { HelpdeskAuthShell } from "../_components/helpdesk-auth-shell";

const RESEND_COOLDOWN = 60;

function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

// Task 666 (R2b) — the 6-digit email code: a new device after sign-in, or a password reset (?purpose=reset&email=…).
// Same server actions as /auth/verify with surface "helpdesk" (lockout, attempts, resend), Helpdesk pages and copy.
export default function HelpdeskVerifyPage() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const purpose = searchParams.get("purpose") === "reset" ? "reset" : "device";
  const email = searchParams.get("email") ?? "";
  const returnTo = searchParams.get("returnTo") ?? undefined;

  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [attemptsRemaining, setAttemptsRemaining] = useState<number | null>(null);
  const [warning, setWarning] = useState<string | null>(() => searchParams.get("emailWarning"));
  const [loading, setLoading] = useState(false);
  const [cooldown, setCooldown] = useState(RESEND_COOLDOWN);
  const [resending, setResending] = useState(false);
  const [lockedUntil, setLockedUntil] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const locked = useMemo(() => !!lockedUntil && new Date(lockedUntil).getTime() - now > 0, [lockedUntil, now]);

  function startCooldown() {
    setCooldown(RESEND_COOLDOWN);
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = setInterval(() => {
      setCooldown((n) => {
        if (n <= 1 && timerRef.current) clearInterval(timerRef.current);
        return Math.max(0, n - 1);
      });
    }, 1000);
  }

  useEffect(() => {
    startCooldown();
    return () => { if (timerRef.current) clearInterval(timerRef.current); };
  }, []);

  useEffect(() => {
    if (!lockedUntil) return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [lockedUntil]);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setAttemptsRemaining(null);
    setLoading(true);

    if (purpose === "reset") {
      const result = await verifyPasswordResetOtp(email, code.trim(), "helpdesk");
      if (result.locked) { setLockedUntil(result.lockedUntil ?? null); setLoading(false); return; }
      if (result.error || !result.hashedToken) {
        setError(result.error ?? "Incorrect or expired code.");
        setAttemptsRemaining(result.attemptsRemaining ?? null);
        setLoading(false);
        return;
      }
      const { error: sessionErr } = await createClient().auth.verifyOtp({ token_hash: result.hashedToken, type: "recovery" });
      if (sessionErr) { setError("Could not complete verification. Please try again."); setLoading(false); return; }
      router.push(`${HELPDESK_SET_PASSWORD}?mode=reset`);
      return;
    }

    const deviceId = getDeviceId();
    const result = await verifyOtpCode(code.trim(), deviceId, "helpdesk");
    if (result.locked) { setLockedUntil(result.lockedUntil ?? null); setLoading(false); return; }
    if (result.error) {
      setError(result.error);
      setAttemptsRemaining(result.attemptsRemaining ?? null);
      setLoading(false);
      return;
    }
    const gate = await postLoginGate(deviceId, returnTo, "helpdesk");
    if (gate.error) { setError(gate.error); setLoading(false); return; }
    router.push(gate.redirect);
  }

  async function handleResend() {
    if (cooldown > 0 || resending || locked) return;
    setResending(true);
    setError(null);
    setAttemptsRemaining(null);
    setWarning(null);
    if (purpose === "reset") {
      await requestPasswordReset(email, "helpdesk");
    } else {
      const result = await postLoginGate(getDeviceId(), returnTo, "helpdesk");
      if (result.locked) setLockedUntil(result.lockedUntil ?? null);
      else if (result.error) setError(result.error);
      else if (result.warning) setWarning(result.warning);
    }
    startCooldown();
    setResending(false);
  }

  const remainingMs = lockedUntil ? new Date(lockedUntil).getTime() - now : 0;

  return (
    <HelpdeskAuthShell
      title="Check your email"
      subtitle={purpose === "reset"
        ? <>We sent a 6-digit code to <span className="font-semibold text-helpdesk-ink">{email}</span>.</>
        : "We sent a 6-digit code to your email to confirm it's you on this device."}
    >
      {locked ? (
        <AuthErrorBanner
          message="Too many incorrect codes. Sign-in is paused for a while."
          suffix={<>Try again in <span className="font-mono font-semibold">{formatCountdown(remainingMs)}</span>, or ask your WebriQ contact for help.</>}
        />
      ) : (
        <>
          <form onSubmit={handleSubmit} className="space-y-5">
            <div className="space-y-3">
              <p id="code-label" className="text-xs font-semibold leading-none text-helpdesk-ink">Code</p>
              <OtpInput value={code} onChange={setCode} error={!!error} disabled={loading} />
            </div>
            <div aria-live="polite">
              <AuthErrorBanner
                message={error}
                suffix={attemptsRemaining !== null && attemptsRemaining > 0
                  ? `${attemptsRemaining} attempt${attemptsRemaining === 1 ? "" : "s"} left.`
                  : undefined}
              />
            </div>
            <AuthSubmitButton loading={loading} loadingLabel="Checking…" label="Continue" disabled={loading || code.length < 6} />
          </form>

          <p className="mt-6 text-center text-sm text-helpdesk-muted">
            Didn&apos;t get it?{" "}
            {cooldown > 0 ? (
              <span>Resend in {cooldown}s</span>
            ) : (
              <button
                type="button"
                onClick={handleResend}
                disabled={resending}
                className="cursor-pointer font-semibold text-auth-blue-700 transition-colors hover:text-auth-navy disabled:opacity-60"
              >
                {resending ? "Sending…" : "Resend code"}
              </button>
            )}
          </p>
          {warning && <p className="mt-3 text-center text-xs text-helpdesk-muted">{warning}</p>}
        </>
      )}
    </HelpdeskAuthShell>
  );
}
