// Task 628 — Desk schedule-send: pure checks. Run with `node node_modules/tsx/dist/cli.mjs _docs/task/628-schedule-send.check.ts` (or npx tsx).
// Synthetic fixtures only. The last blocks read route / migration / component source for rules that live outside the pure functions.
import { readFileSync } from "node:fs";
import {
  CRON_BATCH, MAX_LEAD_MS, MIN_LEAD_MS, SENDING_STALE_MS, canClaim, dueRows, gmtLabel, isStuckSending, localToIso, scheduledAbilities, validateScheduledInput, validateSendAt, warningsFor,
  type ScheduledStatus,
} from "../../src/lib/desk/schedule-rules";

let fails = 0;
const ok = (name: string, cond: boolean) => { console.log(`${cond ? "ok  " : "FAIL"} ${name}`); if (!cond) fails++; };
const NOW = new Date("2026-12-14T10:00:00Z");
const at = (ms: number) => new Date(NOW.getTime() + ms).toISOString();
const src = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");

// ── time window ───────────────────────────────────────────────────────────────
ok("window: 1 minute exactly is accepted", validateSendAt(at(MIN_LEAD_MS), NOW).ok);
ok("window: 59 s ahead is refused", !validateSendAt(at(MIN_LEAD_MS - 1000), NOW).ok);
ok("window: in the past is refused", !validateSendAt(at(-60_000), NOW).ok);
ok("window: 60 days exactly is accepted", validateSendAt(at(MAX_LEAD_MS), NOW).ok);
ok("window: 60 days + 1 s is refused", !validateSendAt(at(MAX_LEAD_MS + 1000), NOW).ok);
ok("window: no offset / date only / garbage / non-string refused", ["2026-12-15T10:00:00", "2026-12-15", "tomorrow", "", 5, null, undefined].every((v) => !validateSendAt(v, NOW).ok));
ok("window: +08:00 offset is accepted and stored as the same UTC instant", (() => { const r = validateSendAt("2026-12-15T18:00:00+08:00", NOW); return r.ok && r.sendAt.toISOString() === "2026-12-15T10:00:00.000Z"; })());
ok("window: Z and minutes-only forms accepted", validateSendAt("2026-12-15T10:00Z", NOW).ok && validateSendAt("2026-12-15T10:00:00.000Z", NOW).ok);

// ── validation ────────────────────────────────────────────────────────────────
const when = at(3 * 3600_000);
const P = (to: string[] | null, cc: string[] = [], bcc: string[] = []) => ({ to, cc, bcc });
ok("reply: body required", !validateScheduledInput({ mode: "reply", body: "", send_at: when }, P(["a@x.com"]), NOW, false).ok);
ok("reply: empty editor (<p></p>) refused like Send", !validateScheduledInput({ mode: "reply", body: "<p></p>", send_at: when }, P(["a@x.com"]), NOW, false).ok);
ok("reply: ok with a body and a To", validateScheduledInput({ mode: "reply", body: "<p>Hi</p>", send_at: when }, P(["a@x.com"]), NOW, false).ok);
ok("reply: an explicitly empty To is refused on email channels", !validateScheduledInput({ mode: "reply", body: "<p>Hi</p>", send_at: when }, P([]), NOW, false).ok);
ok("reply: an absent To is fine (the contact default applies at send)", validateScheduledInput({ mode: "reply", body: "<p>Hi</p>", send_at: when }, P(null), NOW, false).ok);
ok("reply: a StackShift-direct ticket needs no recipients", validateScheduledInput({ mode: "reply", body: "<p>Hi</p>", send_at: when }, P(null), NOW, true).ok);
ok("forward: needs a To", !validateScheduledInput({ mode: "forward", body: "", send_at: when }, P(null), NOW, false).ok && !validateScheduledInput({ mode: "forward", body: "", send_at: when }, P([]), NOW, false).ok);
ok("forward: an empty note is allowed (stored as empty)", (() => { const r = validateScheduledInput({ mode: "forward", body: "<p></p>", send_at: when }, P(["a@x.com"]), NOW, false); return r.ok && r.value.bodyHtml === ""; })());
ok("forward: messageId must be a uuid or null", !validateScheduledInput({ mode: "forward", body: "", messageId: "nope", send_at: when }, P(["a@x.com"]), NOW, false).ok
  && validateScheduledInput({ mode: "forward", body: "", messageId: "0b1c2d3e-0000-4000-8000-000000000001", send_at: when }, P(["a@x.com"]), NOW, false).ok
  && validateScheduledInput({ mode: "forward", body: "", messageId: null, send_at: when }, P(["a@x.com"]), NOW, false).ok);
ok("mode: comment (internal) and anything else cannot be scheduled", ["comment", "note", "", undefined, 1].every((m) => !validateScheduledInput({ mode: m, body: "<p>x</p>", send_at: when }, P(["a@x.com"]), NOW, false).ok));
ok("send_at is checked before anything else is stored", !validateScheduledInput({ mode: "reply", body: "<p>x</p>", send_at: at(1000) }, P(["a@x.com"]), NOW, false).ok);

// ── claim / stale delivery / cron selection ───────────────────────────────────
const row = (status: ScheduledStatus, version = 1, sendAtMs = -1000) => ({ status, version, send_at: at(sendAtMs) });
ok("claim: a due scheduled row at the right version", canClaim(row("scheduled"), { version: 1, requireDue: true, now: NOW }));
ok("claim: a stale delivery (older version after an edit) is refused", !canClaim(row("scheduled", 2), { version: 1, requireDue: true, now: NOW }));
ok("claim: not yet due is refused for QStash/cron", !canClaim(row("scheduled", 1, 60_000), { version: 1, requireDue: true, now: NOW }));
ok("claim: Send now ignores the due time", canClaim(row("scheduled", 1, 3600_000), { requireDue: false, now: NOW }));
ok("claim: only 'scheduled' can be claimed (sending/sent/cancelled/failed refused)", (["sending", "sent", "cancelled", "failed"] as ScheduledStatus[]).every((s) => !canClaim(row(s), { requireDue: false, now: NOW })));
ok("claim: the cron (no version) claims the current version whatever it is", canClaim(row("scheduled", 7), { requireDue: true, now: NOW }));
ok("claim: exactly one of two competing deliveries wins (simulated)", (() => {
  const r = { ...row("scheduled") };
  const attempt = () => { if (!canClaim(r, { version: 1, requireDue: true, now: NOW })) return false; r.status = "sending"; return true; };
  const wins = [attempt(), attempt()].filter(Boolean).length;
  return wins === 1;
})());
ok("cron: due rows only, oldest first, capped", (() => {
  const rows = [row("scheduled", 1, -5000), row("scheduled", 1, -9000), row("scheduled", 1, 5000), row("sent", 1, -9000)];
  const d = dueRows(rows, NOW);
  return d.length === 2 && new Date(d[0].send_at) < new Date(d[1].send_at);
})());
ok("cron: batch cap", dueRows(Array.from({ length: CRON_BATCH + 10 }, () => row("scheduled")), NOW).length === CRON_BATCH);
ok("sweep: 'sending' older than the stale window is stuck; fresh and other statuses are not", isStuckSending({ status: "sending", claimed_at: at(-SENDING_STALE_MS - 1000) }, NOW)
  && !isStuckSending({ status: "sending", claimed_at: at(-1000) }, NOW) && !isStuckSending({ status: "scheduled", claimed_at: null }, NOW) && !isStuckSending({ status: "sending", claimed_at: null }, NOW));

// ── warnings and abilities ────────────────────────────────────────────────────
ok("warn: a customer message after scheduling", warningsFor(at(-3600_000), at(-1000), "open").customerRepliedSince);
ok("warn: a customer message BEFORE scheduling is no warning", !warningsFor(at(-3600_000), at(-7200_000), "open").customerRepliedSince);
ok("warn: no customer message at all", !warningsFor(at(-3600_000), null, "open").customerRepliedSince);
ok("warn: ticket closed", warningsFor(at(-3600_000), null, "closed").ticketClosed && !warningsFor(at(-3600_000), null, "on_hold").ticketClosed);
ok("abilities: any desk.reply holder may cancel and send now; only the author may edit", (() => {
  const r = { created_by: "u1", status: "scheduled" as ScheduledStatus };
  const author = scheduledAbilities(r, "u1", true), other = scheduledAbilities(r, "u2", true);
  return author.edit && author.cancel && author.sendNow && !other.edit && other.cancel && other.sendNow;
})());
ok("abilities: without desk.reply nothing is allowed", (() => { const a = scheduledAbilities({ created_by: "u1", status: "scheduled" }, "u1", false); return !a.edit && !a.cancel && !a.sendNow; })());
ok("abilities: sent / cancelled rows allow nothing; a failed row can only be dismissed", (() => {
  const sent = scheduledAbilities({ created_by: "u1", status: "sent" }, "u1", true), failed = scheduledAbilities({ created_by: "u1", status: "failed" }, "u1", true);
  return !sent.cancel && !sent.sendNow && !sent.edit && failed.cancel && !failed.sendNow && !failed.edit;
})());

// ── popover helpers ───────────────────────────────────────────────────────────
ok("gmt: +08:00 / -05:30 / +00:00", gmtLabel(480) === "GMT +08:00" && gmtLabel(-330) === "GMT -05:30" && gmtLabel(0) === "GMT +00:00");
ok("local → iso keeps the browser offset, and validateSendAt accepts it", (() => { const iso = localToIso("2026-12-15", "18:00", 480); return iso === "2026-12-15T18:00:00+08:00" && validateSendAt(iso, NOW).ok; })());
ok("local → iso: incomplete input is null", localToIso("", "18:00", 480) === null && localToIso("2026-12-15", "", 480) === null);

// ── rules that live outside the pure functions (source checks) ────────────────
const sendReply = src("src/lib/desk/send-reply.ts"), replyRoute = src("src/app/api/desk/tickets/[ticketId]/reply/route.ts"), fwdRoute = src("src/app/api/desk/tickets/[ticketId]/forward/route.ts");
ok("Send routes call the shared send functions (no second copy of the send code)", replyRoute.includes("sendDeskReply(") && fwdRoute.includes("sendDeskForward(") && !/sendNewEmail|sendReply\(/.test(replyRoute + fwdRoute));
ok("send-reply keeps StackShift-direct, Zoho thread reply, fresh-email fallback and the do-not-resend message", /replyOnDirectTicket/.test(sendReply) && /sendReply\(\{/.test(sendReply) && /sendNewEmail\(\{/.test(sendReply) && /do not resend/.test(sendReply));
ok("a scheduled forward fails before sending when an attachment was removed", /minAttachments/.test(sendReply) && /nothing was sent/.test(sendReply) && sendReply.indexOf("minAttachments !== undefined") < sendReply.indexOf("await sendNewEmail({\n      from,\n      to,\n      cc,\n      bcc,\n      subject: forwardSubject"));
const deliver = src("src/lib/desk/deliver-scheduled.ts");
ok("delivery claims with one conditional update (status scheduled, version, due) and skips soft-deleted tickets", /\.eq\("status", "scheduled"\)/.test(deliver) && /\.eq\("version", opts\.version\)/.test(deliver) && /\.lte\("send_at", nowIso\)/.test(deliver) && /ticket deleted/.test(deliver) && /status: "cancelled"/.test(deliver));
ok("a failed or cancelled-for-deleted send notifies the author through the test-data posture", /notifyAuthor/.test(deliver) && /is_test_user/.test(deliver));
ok("no 'sending' row is ever re-claimed: the sweep fails it", /status: "failed", error: "interrupted/.test(deliver) && !/eq\("status", "sending"\)\s*\.update/.test(deliver));
const cron = src("src/app/api/cron/desk-scheduled-replies/route.ts"), qs = src("src/app/api/desk/scheduled-replies/qstash-deliver/route.ts");
ok("cron route uses authorizeCronOrStaff; QStash route verifies the signature and passes the version", /authorizeCronOrStaff/.test(cron) && /verifySignatureAppRouter/.test(qs) && /version/.test(qs));
const list = src("src/app/api/desk/tickets/[ticketId]/scheduled/route.ts"), one = src("src/app/api/desk/tickets/[ticketId]/scheduled/[id]/route.ts"), api = src("src/lib/desk/scheduled-api.ts");
ok("every scheduled endpoint is behind the desk.reply gate (403) and reads the ticket with the session client", /deskCan\(profile\?\.role, "desk\.reply"\)/.test(api) && /Forbidden/.test(api) && /supabase\.from\("inbox"\)/.test(api) && [list, one].every((f) => /scheduledCtx\(/.test(f)));
ok("edit is author-only and bumps the version, republishes and cancels the old QStash message", /created_by !== ctx\.userId/.test(one) && /version: row\.version \+ 1/.test(one) && /publishAt\(/.test(one) && /cancelMessage\(row\.qstash_message_id\)/.test(one));
const mig = src("supabase/migrations/250_desk_scheduled_replies.sql"), down = src("supabase/rollbacks/250_down.sql");
ok("migration: RLS through my_permission('desk.reply'), restrictive test-data policy, no delete grant, guarded cron, written-not-applied header", /my_permission\('desk\.reply'\)/.test(mig) && /as restrictive/.test(mig) && /is_test_inbox\(inbox_id\)/.test(mig) && !/grant[^;]*delete/.test(mig) && /NOT scheduled/.test(mig) && /WRITTEN, NOT APPLIED/.test(mig) && !/https?:\/\/[a-z]/.test(mig.replace(/--.*$/gm, "")));
ok("rollback drops the table, the guard function and the cron job", /drop table if exists public\.desk_scheduled_replies/.test(down) && /drop function if exists public\.desk_scheduled_replies_guard/.test(down) && /unschedule\('desk-scheduled-replies'\)/.test(down));
const composer = src("src/app/(hub)/desk/inbox/[inboxId]/_reply-composer.tsx"), detail = src("src/app/(hub)/desk/inbox/[inboxId]/_ticket-detail.tsx");
ok("Schedule exists for Reply and Forward only (not the internal comment) and is labelled", /aria-label=\{hideSend/.test(composer) && (detail.match(/onSchedule=\{scheduleAvailable \? handleSchedule(Reply|Forward) : undefined\}/g) ?? []).length === 2 && !/handleScheduleNote/.test(detail));

// ── review fixes F1-F4 ─────────────────────────────────────────────────────────
ok("F1: the guard trigger also freezes forward_message_id and expected_attachments", /new\.forward_message_id is distinct from old\.forward_message_id/.test(mig) && /new\.expected_attachments is distinct from old\.expected_attachments/.test(mig));
ok("F2: delivery re-checks the author's desk.reply after the claim and before sending", /deskCan\(author\?\.role, "desk\.reply"\)/.test(deliver) && /author can no longer reply/.test(deliver)
  && deliver.indexOf("author can no longer reply") < deliver.indexOf("await sendDeskReply(") && deliver.indexOf("deskCan(author") > deliver.indexOf('.update({ status: "sending"'));
ok("F2: the refusal is a 'failed' row plus the author's failure notice", /finish\(row, \{ status: "failed", error: "author can no longer reply" \}\);\s*await notifyAuthor/.test(deliver));
ok("F3: Schedule is offered only after the list GET succeeded (flag from the card, default false)", /useState\(false\);? ?\/\/ set by the card list/.test(detail) && /if \(res\.ok\) onAvailable\(true\)/.test(src("src/app/(hub)/desk/inbox/[inboxId]/_scheduled-replies.tsx")) && /onAvailable=\{setScheduleAvailable\}/.test(detail));
ok("F4: a failed live-ticket lookup releases the claim and does not send", (() => {
  const i = deliver.indexOf("if (liveError) {"), j = deliver.indexOf("await sendDeskReply(");
  return i > 0 && i < j && /status: "scheduled", claimed_at: null/.test(deliver.slice(i, j)) && /\.eq\("status", "sending"\)/.test(deliver.slice(i, j)) && /return \{ outcome: "skipped"/.test(deliver.slice(i, j));
})());
ok("F4: only a successful lookup that finds no live ticket cancels with 'ticket deleted'", /if \(!live\) \{\s*await finish\(row, \{ status: "cancelled", error: "ticket deleted" \}\)/.test(deliver) && !/!liveError && !live/.test(deliver));
ok("popover: a click outside closes it on desktop too (backdrop is not hidden from md)", !/bg-\[#0B1533\]\/30 md:hidden/.test(src("src/app/(hub)/desk/inbox/[inboxId]/_schedule-popover.tsx")));

// ── review nits N1, N2 ─────────────────────────────────────────────────────────
const sendNow = src("src/app/api/desk/tickets/[ticketId]/scheduled/[id]/send-now/route.ts"), cards = src("src/app/(hub)/desk/inbox/[inboxId]/_scheduled-replies.tsx");
ok("N1: Send now answers the lookup-failed release with its own error (503), not 'already sent or cancelled'", /result\.error\s*\?\s*NextResponse\.json\(\{ error: result\.error \}, \{ status: 503 \}\)/.test(sendNow) && /already sent or cancelled/.test(sendNow) && sendNow.indexOf("status: 503") < sendNow.indexOf("already sent or cancelled"));
ok("N1: the release outcome carries the error text", /outcome: "skipped", error: "ticket lookup failed; will retry"/.test(deliver) && /outcome: "skipped" \};/.test(deliver));
ok("N2: scheduleAvailable drops only on 403 / 409; other errors and network failures change nothing", /res\.status === 403 \|\| res\.status === 409/.test(cards) && /if \(res\.ok\) onAvailable\(true\)/.test(cards) && !/onAvailable\(res\.ok\)/.test(cards) && /catch \{\s*\/\* offline/.test(cards));

console.log(fails === 0 ? "\nALL PASS" : `\n${fails} FAILED`);
process.exit(fails === 0 ? 0 : 1);
