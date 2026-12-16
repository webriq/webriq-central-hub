// Task 632 — Suggest reply when staff already replied. Run: node_modules/.bin/tsx _docs/task/632-suggest-reply-already-answered.check.ts
// Proves: the rule (newest public non-deleted client/staff message, any order, tie = client); the prompt changes by exactly the part C sentence for the default case
// (against the golden captured before 632); the follow-up wording with/without instruction, house rules, three lengths, regenerate; the newest-200 thread read on a long ticket;
// the screen note wiring; the gates still run before any thread read.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { alreadyAnswered, buildPrompt, buildSystemPrompt, trimThread, FOLLOW_UP_WORDS, type AnsweredMessage } from "../../src/lib/desk/suggest-reply-context";
import { LENGTH_WORDS } from "../../src/lib/desk/reply-settings";
import { GOLDEN_INPUTS } from "./631-golden-inputs";

process.env.NEXT_PUBLIC_SUPABASE_URL ??= "http://127.0.0.1:1"; process.env.SUPABASE_SECRET_KEY ??= "x"; process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= "x";
let n = 0;
const t = (name: string, fn: () => void | Promise<void>) => Promise.resolve().then(fn).then(() => { n++; }, (e) => { console.error("FAIL", name); throw e; });
const read = (p: string) => readFileSync(p, "utf8");
const PART_C = " Never state a cause or diagnosis as fact unless the thread, a knowledge base article or <staff_instruction> gives it; say what the team will check instead.";
const m = (author_type: string, created_at: string, extra: Partial<AnsweredMessage> = {}): AnsweredMessage => ({ author_type, created_at, visibility: "public", ...extra });
const base = GOLDEN_INPUTS[0];

async function main() {
  // ── rule ──
  await t("empty / client newest = not answered; staff newest = answered", () => {
    assert.equal(alreadyAnswered([]), false);
    assert.equal(alreadyAnswered([m("client", "2026-12-01T00:00:00Z")]), false);
    assert.equal(alreadyAnswered([m("client", "2026-12-01T00:00:00Z"), m("staff", "2026-12-02T00:00:00Z")]), true);
    assert.equal(alreadyAnswered([m("staff", "2026-12-01T00:00:00Z"), m("client", "2026-12-02T00:00:00Z")]), false);
  });
  await t("order of the input does not matter", () => {
    const a = [m("client", "2026-12-01T00:00:00Z"), m("staff", "2026-12-02T00:00:00Z"), m("client", "2026-12-03T00:00:00Z"), m("staff", "2026-12-04T00:00:00Z")];
    for (let i = 0; i < 24; i++) { const p = [...a]; let s = i; for (let k = p.length; k > 1; k--) { const j = s % k; s = Math.floor(s / k); [p[k - 1], p[j]] = [p[j], p[k - 1]]; } assert.equal(alreadyAnswered(p), true); assert.equal(alreadyAnswered(p.slice().reverse()), true); }
  });
  await t("an internal note or a deleted staff message after the client's message does not count", () => {
    assert.equal(alreadyAnswered([m("client", "2026-12-01T00:00:00Z"), m("staff", "2026-12-02T00:00:00Z", { visibility: "internal" })]), false);
    assert.equal(alreadyAnswered([m("client", "2026-12-01T00:00:00Z"), m("staff", "2026-12-02T00:00:00Z", { deleted_at: "2026-12-03T00:00:00Z" })]), false);
    assert.equal(alreadyAnswered([m("staff", "2026-12-01T00:00:00Z"), m("client", "2026-12-02T00:00:00Z", { deleted_at: "2026-12-03T00:00:00Z" })]), true, "a deleted client message is ignored too");
    assert.equal(alreadyAnswered([m("system", "2026-12-05T00:00:00Z"), m("client", "2026-12-01T00:00:00Z")]), false, "other author types are ignored");
  });
  await t("tie: same created_at for a client and a staff message = not answered (client wins), also across timezone spellings", () => {
    assert.equal(alreadyAnswered([m("staff", "2026-12-02T00:00:00Z"), m("client", "2026-12-02T00:00:00Z")]), false);
    assert.equal(alreadyAnswered([m("client", "2026-12-02T00:00:00Z"), m("staff", "2026-12-02T08:00:00+08:00")]), false);
    assert.equal(alreadyAnswered([m("staff", "2026-12-02T00:00:00Z"), m("staff", "2026-12-02T00:00:00Z")]), true);
  });

  // ── prompt: criterion 1 (byte proof against the golden captured before 632) ──
  const before = JSON.parse(read("_docs/task/632-prompt-golden-before.json")) as { system: string; prompt: string }[];
  const golden = JSON.parse(read("_docs/task/631-prompt-golden.json")) as { system: string; prompt: string }[];
  await t("not answered: the prompt equals the 631 golden apart from exactly the part C sentence", () => {
    GOLDEN_INPUTS.forEach((input, i) => {
      for (const p of [buildPrompt(input), buildPrompt({ ...input, alreadyAnswered: false })]) {
        assert.equal(p.prompt, before[i].prompt, `user prompt unchanged, input ${i}`);
        assert.equal(p.system.split(PART_C).length, 2, "the sentence is there exactly once");
        assert.equal(p.system.replace(PART_C, ""), before[i].system, `system minus the sentence = the old system, input ${i}`);
        assert.deepEqual(p, golden[i], `the updated golden holds exactly that change, input ${i}`);
      }
    });
  });
  await t("the normal prompt keeps 'It is delimited:' and the never-invent line", () => {
    const s = buildSystemPrompt(); assert.ok(s.includes(" It is delimited:") && s.includes("ask the client for the missing detail.") && !s.includes("The material is delimited"));
  });
  await t("part C is in every variant (house rules, lengths, follow-up)", () => {
    for (const hr of [false, true]) for (const w of Object.values(LENGTH_WORDS)) for (const f of [undefined, "short", "instructed"] as const) assert.ok(buildSystemPrompt(w, hr, f).includes(PART_C.trim()));
  });

  // ── prompt: follow-up ──
  const LATEST = /latest message/i;
  await t("staff newest, no instruction: short follow-up, no 'latest message' line left, one 60-word limit", () => {
    for (const hr of ["", "Be warm."]) for (const w of Object.values(LENGTH_WORDS)) for (const regenerate of [false, true]) {
      const p = buildPrompt({ ...base, alreadyAnswered: true, houseRules: hr, draftWords: w, regenerate });
      assert.ok(!LATEST.test(p.system) && !LATEST.test(p.prompt), "no line still says to answer the client's latest message");
      assert.ok(/short follow-up/.test(p.system) && /short follow-up/.test(p.prompt));
      assert.ok(p.system.includes(`At most about ${FOLLOW_UP_WORDS} words.`));
      assert.ok(!/Under about \d+ words/.test(p.system), "only one limit");
      assert.ok(/Do not repeat the answer or add new facts/.test(p.system) && !/ask for details again/.test(p.system), "the reminder case is not blocked");
      // N1: the follow-up is chosen by what our last reply did
      for (const part of ["gave an answer or a fix, ask whether it solved the problem", "asked the client for something (details, a review, approval), politely remind them of that same request and ask for nothing else",
        "still with the team and that we will write when there is news, without asking whether it is solved and without claiming progress, completion or a date", "unclear, ask briefly whether they need anything else on this"]) assert.ok(p.system.includes(part), part);
      assert.ok(!p.system.includes("ask the client for the missing detail") && p.system.includes("do not ask the client for new information"), "no new question from the never-invent line");
      assert.ok(p.system.includes(" The material is delimited:") && !p.system.includes(" It is delimited:"));
      if (hr) assert.ok(/never turn the short follow-up into a full answer/.test(p.system), "house rules cannot undo it");
      if (regenerate) assert.ok(p.prompt.includes("vary the wording") && /short follow-up/.test(p.prompt), "regenerate stays a short follow-up");
    }
  });
  await t("staff newest, with an instruction: the instruction leads, normal length applies, still after-our-reply", () => {
    for (const hr of ["", "Be warm."]) for (const w of Object.values(LENGTH_WORDS)) {
      const p = buildPrompt({ ...base, alreadyAnswered: true, instruction: "send them the formula", houseRules: hr, draftWords: w });
      assert.ok(!LATEST.test(p.system) && !LATEST.test(p.prompt));
      assert.ok(p.system.includes("do what <staff_instruction> says") && p.system.includes("not a first reply"));
      assert.ok(p.system.includes(`Under about ${w} words unless the staff instruction asks for more.`) && !p.system.includes("At most about"));
      assert.ok(p.prompt.includes("<staff_instruction>\nsend them the formula\n</staff_instruction>") && p.prompt.includes("as the staff instruction says"));
      assert.ok(!/short follow-up/.test(p.system + p.prompt), "an instruction does not force the short follow-up");
      assert.ok(!/never turn the short follow-up/.test(p.system));
      assert.ok(p.system.includes(" The material is delimited:") && p.system.includes("ask the client for the missing detail"), "instructed: delimited wording fixed, never-invent line unchanged");
      assert.ok(!/gave an answer or a fix/.test(p.system), "the case list is only for the short follow-up");
    }
  });
  await t("a blank instruction counts as none; client-newest prompts are untouched by the flag", () => {
    assert.ok(/short follow-up/.test(buildPrompt({ ...base, alreadyAnswered: true, instruction: "   " }).prompt));
    assert.deepEqual(buildPrompt({ ...base, alreadyAnswered: false, houseRules: "X", draftWords: 300 }), buildPrompt({ ...base, houseRules: "X", draftWords: 300 }));
  });
  await t("house rules still replace their three spots with the follow-up wording (no throw, no leftover contradiction)", () => {
    for (const f of ["short", "instructed"] as const) { const s = buildSystemPrompt(180, true, f); assert.ok(!s.includes("ONLY instruction") && s.includes("<house_rules> blocks")); }
  });

  // ── long ticket: newest-200 read ──
  const { loadThread } = await import("../../src/lib/desk/suggest-reply");
  type Row = { inbox_id?: string; id: string; author_type: string; body: string; created_at: string; visibility: string; deleted_at: string | null };
  const mk = (total: number, lastAuthor: "staff" | "client"): Row[] => Array.from({ length: total }, (_, i) => ({
    id: `m${String(i).padStart(4, "0")}`, author_type: i === 0 ? "client" : i === total - 1 ? lastAuthor : i % 2 ? "staff" : "client", body: `Hello team, this is message number ${i} about my website.`,
    created_at: new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString(), visibility: "public", deleted_at: null, inbox_id: "x" }));
  // a fake that really applies eq / order / limit / count, so the read strategy is exercised for real
  const fake = (rows: Row[]) => ({ from() {
    const f: { eq: [string, unknown][]; order: [string, boolean][]; limit: number; head: boolean } = { eq: [], order: [], limit: Infinity, head: false };
    const run = () => { let r = rows.filter((x) => f.eq.every(([k, v]) => (x as never)[k] === v)); for (const [k, asc] of [...f.order].reverse()) r = [...r].sort((a, b) => ((a as never)[k] < (b as never)[k] ? -1 : 1) * (asc ? 1 : -1)); return r.slice(0, f.limit); };
    const q: Record<string, unknown> = {
      select(_c: string, o?: { head?: boolean }) { f.head = !!o?.head; return q; },
      eq(k: string, v: unknown) { f.eq.push([k, v]); return q; }, is(k: string, v: unknown) { f.eq.push([k, v]); return q; },
      order(k: string, o: { ascending: boolean }) { f.order.push([k, o.ascending]); return q; }, limit(l: number) { f.limit = l; return q; },
      then(res: (v: unknown) => void) { const r = run(); res(f.head ? { count: r.length, data: null, error: null } : { data: r, error: null }); },
    };
    return q;
  } } as never);
  const ids = (s: { lines: string[] }) => s.lines.join("\n");
  await t("200 messages or fewer: the same thread as the old oldest-200 read", async () => {
    for (const total of [1, 2, 57, 199, 200]) {
      const rows = mk(total, "staff"); const r = await loadThread(fake(rows), "x");
      assert.deepEqual(r.thread, trimThread(rows, (b) => b), `total ${total}`);
      assert.equal(r.answered, total > 1);
    }
  });
  await t("250 messages, staff newest: answered, the thread ends with our last reply, the first client message is kept, the marker counts the unread ones", async () => {
    const rows = mk(250, "staff"); const r = await loadThread(fake(rows), "x");
    assert.equal(r.answered, true);
    assert.ok(r.thread.lines[0] === "Client: Hello team, this is message number 0 about my website.", "first client message first");
    assert.ok(r.thread.lines[r.thread.lines.length - 1] === "Staff: Hello team, this is message number 249 about my website.", "our last reply is the last line");
    assert.ok(r.thread.omitted > 0 && /\[… \d+ earlier messages? omitted\]/.test(ids(r.thread)), "marker present");
    // exact: every message is either shown or omitted, so lines(without markers) + omitted = 250
    assert.equal(r.thread.lines.filter((l) => !l.startsWith("[…")).length + r.thread.omitted, 250, "no wrong number");
  });
  await t("250 messages, client newest: not answered; last client message is the newest", async () => {
    const r = await loadThread(fake(mk(250, "client")), "x"); assert.equal(r.answered, false); assert.equal(r.lastClient?.body, "Hello team, this is message number 249 about my website.");
  });
  await t("order the rows are stored in does not change the result", async () => {
    const rows = mk(260, "staff"); const a = await loadThread(fake(rows), "x"); const b = await loadThread(fake([...rows].reverse()), "x");
    assert.deepEqual(a.thread, b.thread); assert.equal(a.answered, b.answered);
  });
  await t("internal notes and deleted messages are never read into the thread", async () => {
    const rows = mk(10, "client"); rows.push({ id: "n1", author_type: "staff", body: "private note text here", created_at: "2027-01-01T00:00:00Z", visibility: "internal", deleted_at: null, inbox_id: "x" }, { id: "d1", author_type: "staff", body: "gone message text here", created_at: "2027-01-02T00:00:00Z", visibility: "public", deleted_at: "2027-01-03T00:00:00Z", inbox_id: "x" });
    const r = await loadThread(fake(rows), "x"); assert.equal(r.answered, false); assert.ok(!ids(r.thread).includes("private note") && !ids(r.thread).includes("gone message"));
  });

  // ── wiring ──
  const srv = read("src/lib/desk/suggest-reply.ts");
  await t("gates and settings still run before any thread read; the flag reaches buildPrompt", () => {
    const call = srv.indexOf("await loadThread(supabase"); const off = srv.indexOf('"suggest_reply_off"'); const gate = srv.indexOf("aiAllowedForCustomer(customer");
    assert.ok(gate > 0 && off > gate && call > off, "customer gate, settings, then the thread");
    assert.ok(srv.indexOf("loadThread(") > 0 && /alreadyAnswered: answered/.test(srv));
  });
  const comp = read("src/app/(hub)/desk/inbox/[inboxId]/_reply-composer.tsx"); const page = read("src/app/(hub)/desk/inbox/[inboxId]/page.tsx");
  await t("screen: same rule function, note text, hidden when the button is disabled, linked with aria-describedby, not an alert or status", () => {
    assert.ok(/suggestReplyAnswered: alreadyAnswered\(messageRows\)/.test(page));
    assert.ok(comp.includes("Our reply is the latest message. Without an instruction, the suggestion will be a short follow-up, not a new answer."));
    assert.ok(/!blocked && suggest\.answered && <p id=\{answeredId\}/.test(comp));
    assert.ok(/aria-describedby=\{!blocked && suggest\.answered \? answeredId : undefined\}/.test(comp));
    const note = comp.slice(comp.indexOf("<p id={answeredId}"), comp.indexOf("</p>", comp.indexOf("<p id={answeredId}")));
    assert.ok(!/role=|aria-live/.test(note) && /min-w-0/.test(note) && !/\bdisabled\b/.test(note), "plain text, wraps, does not touch the button");
  });
  console.log(`632 suggest-reply already answered: all checks passed (${n} assertions)`);
}
main().catch((e) => { console.error(e); process.exit(1); });
