// Task 618 — AI triage: does the ticket need more information from the client? Run: node_modules/.bin/tsx _docs/task/618-triage-needs-info.check.ts
// Synthetic fixtures only. No network: fake fetches stand in for OpenRouter and Anthropic, so no API call is made. Needs no env vars.
import { readFileSync } from "node:fs";
import { generateObject } from "ai";
import { getLanguageModel } from "../../src/lib/ai/providers";
import { computeLLMCost, LLM_PRICING } from "../../src/config/constants";
import {
  ATTACHMENT_NAMES_MAX, ATTACHMENT_NAME_MAX, attachmentsLine, buildTriagePrompt, EVIDENCE_MAX, NEEDS_INFO_ITEM_MAX, NEEDS_INFO_MAX_ITEMS, TRIAGE_SELECT, TRIAGE_SELECT_WITH_NEEDS_INFO, TRIAGE_SYSTEM_PROMPT, TriageSchema, TriageParseSchema, clampMissing,
  isNeedsInfoMissing, needsInfoColumns, parseTriage, routeTriage, toTriageView, withNeedsInfoFallback,
} from "../../src/lib/desk/triage";
import { buildDigest, digestNotification, renderDigestEmail, type DigestItem } from "../../src/lib/desk/triage-digest";

let fails = 0;
const ok = (name: string, cond: boolean) => { console.log(`${cond ? "ok  " : "FAIL"} ${name}`); if (!cond) fails++; };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const seen = "Subject: site broken\nThe site is broken, please fix";
const base = {
  ticket: { value: "TICKET", reason: null, evidence: "please fix" },
  severity: { value: "HIGH", evidence: "site is broken" },
  mood: { value: "NEUTRAL", evidence: "please fix" },
  confidence: 92,
};

async function main(): Promise<void> {
  // ── Parse and clamp ──────────────────────────────────────────────────────────
  const older = parseTriage(base, seen);
  ok("an older answer (no needs_info) still parses", older !== null && older.ticket === "TICKET");
  ok("the model schema requires needs_info (nullable); the parse schema does not", !TriageSchema.safeParse(base).success && TriageSchema.safeParse({ ...base, needs_info: null }).success && TriageParseSchema.safeParse(base).success);
  ok("…with needsInfo null", older?.needsInfo === null);
  ok("needs_info: null parses, needsInfo null", parseTriage({ ...base, needs_info: null }, seen)?.needsInfo === null);

  const flagged = parseTriage({ ...base, needs_info: { value: true, missing: ["page URL", "screenshot"], evidence: "The site is broken" } }, seen);
  ok("needs_info true keeps the items and the quote", same(flagged?.needsInfo, { value: true, missing: ["page URL", "screenshot"], evidence: "The site is broken" }));
  ok("the ticket, severity and mood answers are unchanged by needs_info", flagged?.severity === "HIGH" && flagged?.mood === "NEUTRAL" && flagged?.confidence === 92);

  const long = "x".repeat(200);
  const clamped = parseTriage({
    ...base,
    needs_info: { value: true, missing: ["  page   URL ", "Page URL", "", "   ", long, "screenshot", "steps to reproduce", "login/access", "browser", "seventh"], evidence: "e".repeat(900) },
  }, seen);
  const m = clamped?.needsInfo?.missing ?? [];
  ok(`at most ${NEEDS_INFO_MAX_ITEMS} items`, m.length === NEEDS_INFO_MAX_ITEMS);
  ok("items trimmed and whitespace collapsed", m[0] === "page URL");
  ok("repeats dropped (case-insensitive) and empties dropped", m.filter((x) => x.toLowerCase() === "page url").length === 1 && !m.includes(""));
  ok(`each item at most ${NEEDS_INFO_ITEM_MAX} characters`, m.every((x) => x.length <= NEEDS_INFO_ITEM_MAX) && m[1] === "x".repeat(NEEDS_INFO_ITEM_MAX));
  ok(`the quote is cut to ${EVIDENCE_MAX} like the other quotes`, clamped?.needsInfo?.evidence.length === EVIDENCE_MAX);
  ok("clampMissing ignores non-strings and non-arrays", same(clampMissing(["a", 3, null, "b"]), ["a", "b"]) && same(clampMissing("a"), []) && same(clampMissing(null), []));

  // Loose shapes must never cost the ticket, severity and mood answers.
  for (const [label, ni, want] of [
    ["{ value: null } (likely for a NON_TICKET-style answer)", { value: null, missing: [], evidence: "" }, null],
    ["{ value: false } only", { value: false }, { value: false, missing: [], evidence: "" }],
    ["{ value: false, missing: [] }", { value: false, missing: [] }, { value: false, missing: [], evidence: "" }],
    ["{ value: true, missing: null, evidence: null }", { value: true, missing: null, evidence: null }, { value: true, missing: [], evidence: "" }],
  ] as const) {
    const t = parseTriage({ ...base, needs_info: ni }, seen);
    ok(`loose ${label}: parses, ticket/severity/mood kept`, t !== null && t.ticket === "TICKET" && t.severity === "HIGH" && t.mood === "NEUTRAL" && same(t.needsInfo, want));
  }

  const enough = parseTriage({ ...base, needs_info: { value: false, missing: ["stray"], evidence: "" } }, seen);
  ok("needs_info false carries no list", same(enough?.needsInfo, { value: false, missing: [], evidence: "" }));

  const non = parseTriage({
    ticket: { value: "NON_TICKET", reason: "newsletter", evidence: "unsubscribe" }, severity: { value: null, evidence: "" }, mood: { value: "NEUTRAL", evidence: "" },
    confidence: 95, needs_info: { value: true, missing: ["page URL"], evidence: "x" },
  }, seen);
  ok("NON_TICKET → needsInfo null even when the model answered it", non !== null && non.needsInfo === null);
  ok("needs_info never changes the route (display only)", same(routeTriage(flagged, "live"), routeTriage(older, "live")) && same(routeTriage(flagged, "dry_run"), routeTriage(older, "dry_run")));

  // ── Stored columns ───────────────────────────────────────────────────────────
  ok("needsInfoColumns: a flagged ticket → the three columns", same(needsInfoColumns(flagged!), { needs_info: true, needs_info_missing: ["page URL", "screenshot"], needs_info_evidence: "The site is broken" }));
  ok("needsInfoColumns: not flagged still stores false", needsInfoColumns(enough!)?.needs_info === false);
  ok("needsInfoColumns: no answer → nothing to store", needsInfoColumns(older!) === null);
  ok("needsInfoColumns: NON_TICKET → nothing to store", needsInfoColumns({ ticket: "NON_TICKET", needsInfo: { value: true, missing: [], evidence: "" } }) === null);

  // ── The view (panel and row chip) ────────────────────────────────────────────
  const row = { ticket: "TICKET", reason: null, severity: "HIGH", mood: "NEUTRAL", mood_current: null, confidence: 92, mode: "dry_run", applied: false, evidence: {} };
  ok("a row read before migration 244 (no columns) → no needs info, the rest still shown", (() => { const v = toTriageView(row); return v !== null && v.needsInfo === null && v.severity === "HIGH"; })());
  ok("a flagged row → items and quote", same(toTriageView({ ...row, needs_info: true, needs_info_missing: ["page URL"], needs_info_evidence: "broken" })?.needsInfo, { missing: ["page URL"], evidence: "broken" }));
  ok("needs_info false → no chip", toTriageView({ ...row, needs_info: false, needs_info_missing: [], needs_info_evidence: "" })?.needsInfo === null);
  ok("needs_info null (an older row after 244) → no chip", toTriageView({ ...row, needs_info: null, needs_info_missing: null, needs_info_evidence: null })?.needsInfo === null);
  ok("a NON_TICKET row never shows needs info", toTriageView({ ...row, ticket: "NON_TICKET", reason: "spam", severity: null, needs_info: true, needs_info_missing: ["x"] })?.needsInfo === null);
  ok("a stored list is clamped again on read", toTriageView({ ...row, needs_info: true, needs_info_missing: ["a", "b", "c", "d", "e", "f", "g"], needs_info_evidence: null })?.needsInfo?.missing.length === NEEDS_INFO_MAX_ITEMS);

  // ── Before migration 244: retry without the new columns ──────────────────────
  ok("isNeedsInfoMissing: 42703 (select of a missing column)", isNeedsInfoMissing({ code: "42703", message: 'column inbox_triage.needs_info does not exist' }));
  ok("isNeedsInfoMissing: PGRST204 (write of a missing column)", isNeedsInfoMissing({ code: "PGRST204", message: "Could not find the 'needs_info' column of 'inbox_triage' in the schema cache" }));
  ok("isNeedsInfoMissing: not for a missing table or another error", !isNeedsInfoMissing({ code: "42P01" }) && !isNeedsInfoMissing({ code: "23505" }) && !isNeedsInfoMissing(null));
  ok("the select with the new columns is the old one plus three", TRIAGE_SELECT_WITH_NEEDS_INFO === `${TRIAGE_SELECT}, needs_info, needs_info_missing, needs_info_evidence`);

  const calls: boolean[] = [];
  const missingCol = { code: "42703", message: "column inbox_triage.needs_info does not exist" };
  const r1 = await withNeedsInfoFallback(async (w) => { calls.push(w); return w ? { data: null, error: missingCol } : { data: "old", error: null }; });
  ok("columns missing → asked again without them, and that answer is used", same(calls, [true, false]) && r1.data === "old" && r1.error === null);
  calls.length = 0;
  const r2 = await withNeedsInfoFallback(async (w) => { calls.push(w); return { data: "new", error: null }; });
  ok("columns present → one call, with them", same(calls, [true]) && r2.data === "new");
  calls.length = 0;
  const r3 = await withNeedsInfoFallback(async (w) => { calls.push(w); return { data: null, error: { code: "42P01" } }; });
  ok("another error (table missing) → no retry, error returned as before", same(calls, [true]) && same(r3.error, { code: "42P01" }));
  calls.length = 0;
  await withNeedsInfoFallback(async (w) => { calls.push(w); return w ? { error: missingCol } : { error: null }; });
  await withNeedsInfoFallback(async (w) => { calls.push(w); return { error: null }; });
  ok("nothing is cached: the next call tries the new columns again (works right after 244 is applied)", same(calls, [true, false, true]));

  // ── The digest section ───────────────────────────────────────────────────────
  const start = new Date("2026-12-10T00:00:04Z");
  const end = new Date("2026-12-11T00:00:05Z");
  const item = (n: number, over: Partial<DigestItem> = {}): DigestItem => ({
    inboxId: `id-${n}`, ticketNumber: 21000 + n, subject: `Subject ${n}`, senderDomain: "client.example", isTest: false, ticket: "TICKET", reason: null,
    severity: "NORMAL", mood: "NEUTRAL", moodCurrent: null, confidence: 95, mode: "dry_run", applied: false, classifiedAt: "2026-12-10T09:00:00Z",
    alertedAt: null, moodOverrideAt: null, kind: null, kindSource: null, kindAt: null, ...over,
  });
  const plain = buildDigest([item(1), item(2)], { start, end, threshold: 80 });
  ok("no flagged tickets → empty section, count 0", plain.needsInfo.length === 0 && plain.counts.needsInfo === 0);
  ok("…and the notification text is exactly as before 618", digestNotification(plain).body === "2 tickets, 0 not a ticket.");
  ok("…and no section in the email", !renderDigestEmail(plain, "https://hub.test").text.includes("Needs more info"));

  const d = buildDigest([
    item(3, { needsInfo: { missing: ["page URL", "<b>screenshot</b>"] } }),
    item(1, { needsInfo: { missing: [] } }),
    item(2),
    item(4, { ticket: "NON_TICKET", reason: "spam", severity: null, needsInfo: { missing: ["x"] } }),
    item(5, { classifiedAt: "2026-12-01T09:00:00Z", needsInfo: { missing: ["y"] } }),
  ], { start, end, threshold: 80 });
  ok("flagged tickets in the period are listed, by ticket number", same(d.needsInfo.map((l) => l.ticketNumber), [21001, 21003]));
  ok("a NON_TICKET and a ticket classified before the period are not", d.counts.needsInfo === 2);
  ok("the line says what is missing", d.needsInfo[1].note === "missing: page URL, <b>screenshot</b>" && d.needsInfo[0].note === "not enough to start");
  ok("the notification adds the count", digestNotification(d).body.endsWith(", 2 need more info.") && digestNotification(buildDigest([item(1, { needsInfo: { missing: [] } })], { start, end, threshold: 80 })).body.endsWith(", 1 needs more info."));
  const unflagged = buildDigest([item(3), item(1), item(2), item(4, { ticket: "NON_TICKET", reason: "spam", severity: null }), item(5, { classifiedAt: "2026-12-01T09:00:00Z" })], { start, end, threshold: 80 });
  ok("the title (and its review count) is the same as without the flags: needs info is not a verdict to review", digestNotification(d).title === digestNotification(unflagged).title);
  const mail = renderDigestEmail(d, "https://hub.test");
  ok("email text has the section", mail.text.includes("Needs more info (2):") && mail.text.includes("TKT-21003 Subject 3 [client.example] — missing: page URL, <b>screenshot</b>"));
  ok("email HTML has the section, model text escaped", mail.html.includes("Needs more info (2)") && mail.html.includes("&lt;b&gt;screenshot&lt;/b&gt;") && !mail.html.includes("<b>screenshot"));
  ok("the section is the same in dry run and live", renderDigestEmail(buildDigest([item(3, { mode: "live", applied: true, needsInfo: { missing: ["page URL"] } })], { start, end, threshold: 80 }), "https://hub.test").text.includes("Needs more info (1):"));

  // ── The prompt ───────────────────────────────────────────────────────────────
  ok("the prompt asks four questions, the fourth is needs_info", TRIAGE_SYSTEM_PROMPT.includes("Answer four questions") && TRIAGE_SYSTEM_PROMPT.includes("4. needs_info (TICKET only; null for NON_TICKET)"));
  ok("the rule: flag only when a developer could not start; don't flag when the email gives enough", TRIAGE_SYSTEM_PROMPT.includes("value = true only when a developer could not start without first asking the client") && TRIAGE_SYSTEM_PROMPT.includes("value = false, with \"missing\" empty, when the email already gives enough to start"));
  // Task 620 — the model sees text only; a referenced attachment, image or colour is not missing information.
  ok("620: the prompt says attachments, inline images, screenshots and colour are not shown", TRIAGE_SYSTEM_PROMPT.includes("You see the email's text only: attachments, inline images, screenshots, colours and formatting are not shown to you."));
  ok("620: …and a referenced attachment/picture/highlight/\"below\" counts as sent, not missing", TRIAGE_SYSTEM_PROMPT.includes('says something is attached, pictured, highlighted, in colour or "below", assume they sent it: that is not missing information.'));
  ok("620: the 618 rule itself is unchanged", TRIAGE_SYSTEM_PROMPT.includes('"login/access", "the new text"). value = false, with "missing" empty, when the email already gives enough to start.'));
  const p0 = { subject: "s", senderDomain: "client.example", senderIsStaff: false, body: "b" };
  ok("620: no attachment names → the prompt is exactly as before", buildTriagePrompt(p0) === buildTriagePrompt({ ...p0, attachmentNames: [] }) && !buildTriagePrompt(p0).includes("Attachments"));
  ok("620: attachment names go in one line before the body", buildTriagePrompt({ ...p0, attachmentNames: ["screenshot.png", "brief.docx"] }).includes("Sender is WebriQ staff: no\nAttachments (not shown to you): 2 (screenshot.png, brief.docx)\n\nBody:"));
  const many = Array.from({ length: 13 }, (_, k) => `file-${k}.png`);
  ok(`620: at most ${ATTACHMENT_NAMES_MAX} names, the rest counted`, attachmentsLine(many) === `Attachments (not shown to you): 13 (${many.slice(0, ATTACHMENT_NAMES_MAX).join(", ")}, and 3 more)`);
  ok(`620: names cut to ${ATTACHMENT_NAME_MAX}, blanks dropped, addresses masked`, (() => {
    const l = attachmentsLine(["x".repeat(200), "  ", "invoice for jane.doe@acme.com.pdf"]) ?? "";
    return l.startsWith("Attachments (not shown to you): 2 (") && l.includes("x".repeat(ATTACHMENT_NAME_MAX) + ",") && !l.includes("x".repeat(ATTACHMENT_NAME_MAX + 1)) && l.includes("…@acme.com") && !l.includes("jane.doe");
  })());
  ok("620: the email poll passes the names it already has (no new fetch)", readFileSync("src/app/api/cron/email-poll/route.ts", "utf8").includes("attachmentNames: (email.attachments ?? []).map((a) => a.fileName)"));
  ok("620: triageNewThread hands them to the prompt", readFileSync("src/lib/desk/triage-server.ts", "utf8").includes("body, attachmentNames: input.attachmentNames })"));

  // Task 620 — OpenRouter cost is logged (it was $0): keyed by the llm_config model_id, which triage logs as model_used.
  ok("620: deepseek/deepseek-v4.1-flash is priced", !!LLM_PRICING["deepseek/deepseek-v4.1-flash"]);
  ok("620: 1M in + 1M out = $0.0498 + $0.1992", Math.abs(computeLLMCost("deepseek/deepseek-v4.1-flash", 1e6, 1e6) - 0.249) < 1e-9);
  ok("620: a typical triage call (800 in / 170 out) costs more than 0 and under a cent", (() => { const c = computeLLMCost("deepseek/deepseek-v4.1-flash", 800, 170); return c > 0 && c < 0.01; })());
  ok("620: triage logs model_used = the llm_config model_id (the pricing key)", readFileSync("src/lib/desk/triage-server.ts", "utf8").includes("model = config.model_id;") && readFileSync("src/lib/desk/triage-server.ts", "utf8").includes('modelUsed: t.log.model ?? "unknown"'));
  ok("620: Haiku pricing unchanged", computeLLMCost("claude-haiku-4-5-20251001", 1e6, 1e6) === 4.8);

  ok("ticket, severity and mood rules still there", ["A real request must never be marked NON_TICKET.", "LOW      = a general question, cosmetic issue", "Use NEUTRAL when the tone is flat."].every((s) => TRIAGE_SYSTEM_PROMPT.includes(s)));

  // ── The server code uses the fallback (source read) ──────────────────────────
  const server = readFileSync("src/lib/desk/triage-server.ts", "utf8");
  ok("recordTriage stores needs_info through the fallback", server.includes("needsInfoColumns(t.triage)") && server.includes("withNeedsInfoFallback(upsert)"));
  const run = readFileSync("src/app/api/cron/desk-triage-digest/run.ts", "utf8");
  ok("the digest run reads both triage queries through the fallback", (run.match(/withNeedsInfoFallback\(\(withNeedsInfo\) => adminClient\.from\("inbox_triage"\)\.select\(triageCols\(withNeedsInfo\)\)/g) ?? []).length === 2);
  for (const page of ["src/app/(hub)/desk/inbox/page.tsx", "src/app/(hub)/desk/inbox/[inboxId]/page.tsx"]) {
    ok(`${page} reads triage through the fallback`, readFileSync(page, "utf8").includes("select(withNeedsInfo ? TRIAGE_SELECT_WITH_NEEDS_INFO : TRIAGE_SELECT)"));
  }

  // ── Both provider paths accept the schema (fake fetches, no network) ─────────
  type Body = Record<string, unknown>;
  const answer = { ...base, needs_info: { value: true, missing: ["page URL"], evidence: "The site is broken" } };
  const orSeen: Body[] = [];
  const orFake = (content: string) => (async (_u: RequestInfo | URL, init?: RequestInit) => {
    orSeen.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({
      id: "gen-1", object: "chat.completion", created: 1, model: "m",
      choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const viaOr = await generateObject({ model: getLanguageModel("openrouter", "m", { openRouterKey: "sk-or-test", fetch: orFake(JSON.stringify(answer)) }), schema: TriageSchema, system: "s", prompt: "p", maxRetries: 0 });
  ok("OpenRouter: an answer with needs_info passes the SDK", parseTriage(viaOr.object, seen)?.needsInfo?.missing[0] === "page URL");
  const viaOrNull = await generateObject({ model: getLanguageModel("openrouter", "m", { openRouterKey: "sk-or-test", fetch: orFake(JSON.stringify({ ...base, needs_info: null })) }), schema: TriageSchema, system: "s", prompt: "p", maxRetries: 0 });
  ok("OpenRouter: needs_info: null (a NON_TICKET-style answer) passes the SDK", parseTriage(viaOrNull.object, seen)?.needsInfo === null);
  const rf = orSeen[0]?.response_format as { type?: string; json_schema?: { strict?: boolean; schema?: { required?: string[] } } } | undefined;
  console.log(`     (OpenRouter response_format sent: type=${rf?.type ?? "none"}, strict=${String(rf?.json_schema?.strict)}, needs_info required=${String(rf?.json_schema?.schema?.required?.includes("needs_info"))})`);
  ok("OpenRouter: strict json_schema lists every property as required, needs_info included (a strict provider would refuse otherwise)", orSeen.length === 2 && rf?.json_schema?.strict === true && !!rf.json_schema.schema?.required?.includes("needs_info"));
  for (const [label, ni] of [["value null", { value: null, missing: [], evidence: "" }], ["value false, empty list", { value: false, missing: [], evidence: "" }]] as const) {
    const o = await generateObject({ model: getLanguageModel("openrouter", "m", { openRouterKey: "sk-or-test", fetch: orFake(JSON.stringify({ ...base, needs_info: ni })) }), schema: TriageSchema, system: "s", prompt: "p", maxRetries: 0 }).catch(() => null);
    const t = o ? parseTriage(o.object, seen) : null;
    ok(`OpenRouter: loose needs_info (${label}) passes the SDK, ticket/severity/mood kept`, t !== null && t.severity === "HIGH" && t.mood === "NEUTRAL");
  }

  const realFetch = globalThis.fetch;
  const envA = process.env.ANTHROPIC_API_KEY;
  const aSeen: Body[] = [];
  globalThis.fetch = (async (_u: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as Body;
    aSeen.push(body);
    const tools = (body.tools ?? []) as { name: string }[];
    return new Response(JSON.stringify({
      id: "msg_1", type: "message", role: "assistant", model: "claude-haiku-4-5-20251001", stop_reason: tools.length ? "tool_use" : "end_turn", stop_sequence: null,
      content: tools.length ? [{ type: "tool_use", id: "tu_1", name: tools[0].name, input: answer }] : [{ type: "text", text: JSON.stringify(answer) }],
      usage: { input_tokens: 1, output_tokens: 1 },
    }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  process.env.ANTHROPIC_API_KEY = "test-a";
  try {
    const viaA = await generateObject({ model: getLanguageModel("anthropic", "claude-haiku-4-5-20251001"), schema: TriageSchema, system: "s", prompt: "p", maxRetries: 0 });
    ok("Anthropic: an answer with needs_info passes the SDK", parseTriage(viaA.object, seen)?.needsInfo?.value === true);
    const schema = (aSeen[0] as { output_config?: { format?: { type?: string; schema?: { required?: string[] } } } } | undefined)?.output_config?.format?.schema;
    ok("Anthropic: the request sends a json_schema (output_config.format) with needs_info required", !!schema && !!schema.required?.includes("needs_info"));
  } catch (err) {
    ok(`Anthropic fake call (${err instanceof Error ? err.message : String(err)})`, false);
  } finally {
    globalThis.fetch = realFetch;
    process.env.ANTHROPIC_API_KEY = envA;
  }

  if (fails) { console.log(`${fails} failed`); process.exit(1); }
  console.log("618: all checks passed");
}

void main();
