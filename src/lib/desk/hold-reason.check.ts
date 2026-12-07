// Task 533 — pure-logic check for src/lib/desk/hold.ts. Run: npx tsx src/lib/desk/hold-reason.check.ts
import { HOLD_NOTE_MIN, holdNoteError, isHoldReason, isMissingHoldColumn, parseHold } from "./hold";

let failed = 0;
function eq(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) return;
  failed++;
  console.error(`FAIL ${name}: got ${g}, want ${w}`);
}
let n = 0;
function t(name: string, got: unknown, want: unknown) { n++; eq(name, got, want); }

const long = "Hosting login, asked 10:12";
t("min length is 10", HOLD_NOTE_MIN, 10);
t("on_hold without hold -> reason required", parseHold("on_hold", undefined), { ok: false, error: "hold_reason_required" });
t("on_hold with null -> reason required", parseHold("on_hold", null), { ok: false, error: "hold_reason_required" });
t("on_hold with a string -> reason required", parseHold("on_hold", "waiting_on_client"), { ok: false, error: "hold_reason_required" });
t("on_hold with empty object -> reason required", parseHold("on_hold", {}), { ok: false, error: "hold_reason_required" });
t("unknown reason -> reason required", parseHold("on_hold", { reason: "because", note: long }), { ok: false, error: "hold_reason_required" });
t("non-string reason -> reason required", parseHold("on_hold", { reason: 3 }), { ok: false, error: "hold_reason_required" });
t("waiting_on_client without note -> note required", parseHold("on_hold", { reason: "waiting_on_client" }), { ok: false, error: "hold_note_required" });
t("waiting_on_client note 'x' -> note required", parseHold("on_hold", { reason: "waiting_on_client", note: "x" }), { ok: false, error: "hold_note_required" });
t("waiting_on_client 9 chars -> note required", parseHold("on_hold", { reason: "waiting_on_client", note: "123456789" }), { ok: false, error: "hold_note_required" });
t("waiting_on_client 9 chars + spaces (trimmed) -> note required", parseHold("on_hold", { reason: "waiting_on_client", note: "  123456789   " }), { ok: false, error: "hold_note_required" });
t("waiting_on_client 10 chars ok", parseHold("on_hold", { reason: "waiting_on_client", note: "1234567890" }), { ok: true, hold: { reason: "waiting_on_client", note: "1234567890" } });
t("waiting_on_client note is trimmed", parseHold("on_hold", { reason: "waiting_on_client", note: `  ${long}  ` }), { ok: true, hold: { reason: "waiting_on_client", note: long } });
t("waiting_on_client non-string note -> note required", parseHold("on_hold", { reason: "waiting_on_client", note: 12345678901 }), { ok: false, error: "hold_note_required" });
t("third_party without note ok, note null", parseHold("on_hold", { reason: "third_party" }), { ok: true, hold: { reason: "third_party", note: null } });
t("third_party blank note -> null", parseHold("on_hold", { reason: "third_party", note: "   " }), { ok: true, hold: { reason: "third_party", note: null } });
t("internal_blocker with a short note ok", parseHold("on_hold", { reason: "internal_blocker", note: "x" }), { ok: true, hold: { reason: "internal_blocker", note: "x" } });
t("open ignores any hold object", parseHold("open", { reason: "waiting_on_client" }), { ok: true, hold: null });
t("closed ignores an invalid hold object", parseHold("closed", "junk"), { ok: true, hold: null });
t("escalated with no hold ok", parseHold("escalated", undefined), { ok: true, hold: null });
t("isHoldReason accepts the three", ["waiting_on_client", "third_party", "internal_blocker"].every(isHoldReason), true);
t("isHoldReason rejects others", [isHoldReason("on_hold"), isHoldReason(null), isHoldReason(undefined), isHoldReason("")], [false, false, false, false]);
t("holdNoteError: no reason", holdNoteError(null, long), "hold_reason_required");
t("holdNoteError: third party no note", holdNoteError("third_party", ""), null);
t("isMissingHoldColumn: 42703 on hold_reason", isMissingHoldColumn({ code: "42703", message: "column inbox.hold_reason does not exist" }), true);
t("isMissingHoldColumn: 42703 on hold_note / hold_since", [isMissingHoldColumn({ code: "42703", message: "column hold_note does not exist" }), isMissingHoldColumn({ code: "42703", message: "column inbox.hold_since does not exist" })], [true, true]);
t("isMissingHoldColumn: other columns / codes / null are not", [isMissingHoldColumn({ code: "42703", message: "column inbox.unread_count does not exist" }), isMissingHoldColumn({ code: "42501", message: "hold_reason" }), isMissingHoldColumn(null), isMissingHoldColumn(undefined)], [false, false, false, false]);

if (failed) { console.error(`${failed} of ${n} FAILED`); process.exit(1); }
console.log(`533 hold reason: all checks passed (${n} cases)`);
