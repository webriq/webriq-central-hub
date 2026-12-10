// Task 610 — Zoho 429 stops cleanly. Run: node_modules/.bin/tsx _docs/task/610-zoho-desk-429.check.ts
// Stubbed fetch and sleep only: no network, no database, no AI.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// @/lib/zoho builds the Supabase admin client at import time: dummy values, never used.
process.env.NEXT_PUBLIC_SUPABASE_URL ??= "http://127.0.0.1:1";
process.env.SUPABASE_SECRET_KEY ??= "check-only";
process.env.ZOHO_CLIENT_ID = "cid";
process.env.ZOHO_CLIENT_SECRET = "csecret";
process.env.ZOHO_REFRESH_TOKEN = "rt";
process.env.ZOHO_MAIL_REFRESH_TOKEN = "mrt";
process.env.ZOHO_MAIL_ACCOUNT_ID = "acct";
process.env.ZOHO_DESK_ORG_ID = "org";

type Reply = { status: number; headers?: Record<string, string>; body?: unknown };
let script: Reply[] = [];
let calls: { url: string; auth: string }[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  if (url.startsWith("https://accounts.zoho.com/oauth/v2/token")) {
    return new Response(JSON.stringify({ access_token: "fresh", expires_in: 3600 }), { status: 200 });
  }
  const headers = (init?.headers ?? {}) as Record<string, string>;
  calls.push({ url, auth: headers.Authorization ?? "" });
  const r = script.shift() ?? { status: 200, body: { data: [] } };
  return new Response(r.status === 204 ? null : JSON.stringify(r.body ?? {}), { status: r.status, headers: r.headers });
}) as typeof fetch;

const read = (p: string) => readFileSync(p, "utf8");

async function main() {
  const rl = await import("../../src/lib/zoho/rate-limit");
  const { fetchZohoWithRetry } = await import("../../src/lib/zoho");
  const { fetchDeskPage, enrichThreadContent } = await import("../../src/lib/zoho/desk");
  const { walkCandidates, rateLimitAlertDue } = await import("../../src/lib/desk/poll-run");
  const { listNewMessages } = await import("../../src/lib/zoho/mail");

  // --- Retry-After parsing and the threshold
  assert.equal(rl.ZOHO_MAX_INLINE_RETRY_AFTER_S, 30);
  assert.equal(rl.parseRetryAfter("12"), 12);
  assert.equal(rl.parseRetryAfter(null), 5, "missing → 5 s default (old behaviour)");
  assert.equal(rl.parseRetryAfter("soon"), 5, "unparsable → default, never NaN");
  assert.equal(rl.parseRetryAfter(new Date(Date.parse("2026-12-10T08:00:00Z")).toUTCString(), Date.parse("2026-12-10T07:00:00Z")), 3600, "HTTP date form");
  assert.equal(rl.shouldWaitInline(30), true);
  assert.equal(rl.shouldWaitInline(31), false);
  assert.equal(rl.manilaClock("2026-12-10T08:00:00.000Z"), "16:00", "Manila is UTC+8");

  const sleeps: number[] = [];
  const sleep = async (ms: number) => { sleeps.push(ms); };
  const reset = (s: Reply[]) => { script = s; calls = []; sleeps.length = 0; };

  // --- short Retry-After: one sleep, one retry
  reset([{ status: 429, headers: { "Retry-After": "3" } }, { status: 200, body: { ok: 1 } }]);
  let r = await fetchZohoWithRetry("https://desk.zoho.com/x", "t0", { sleep });
  assert.equal(r.res.status, 200);
  assert.deepEqual(sleeps, [3000]);
  assert.equal(calls.length, 2);
  assert.equal(r.rateLimited, null);

  // --- long Retry-After: no sleep, typed signal, the 429 is returned
  reset([{ status: 429, headers: { "Retry-After": "12600" } }]);
  const before = Date.now();
  r = await fetchZohoWithRetry("https://desk.zoho.com/x", "t0", { sleep });
  assert.deepEqual(sleeps, [], "a 3.5 h Retry-After is never slept");
  assert.equal(calls.length, 1);
  assert.equal(r.res.status, 429);
  assert.equal(r.rateLimited?.retryAfterSeconds, 12600);
  const untilMs = Date.parse(r.rateLimited!.until);
  assert.ok(untilMs >= before + 12600_000 && untilMs <= Date.now() + 12600_000, "until = now + Retry-After");
  assert.equal(r.throttleExhausted, false);

  // --- still 429 after the short wait → rateLimited, no second sleep
  reset([{ status: 429, headers: { "Retry-After": "2" } }, { status: 429, headers: { "Retry-After": "9000" } }]);
  r = await fetchZohoWithRetry("https://desk.zoho.com/x", "t0", { sleep });
  assert.deepEqual(sleeps, [2000]);
  assert.equal(r.rateLimited?.retryAfterSeconds, 9000);

  // --- rolling throttle unchanged: 9 then 12 minute waits, then success
  const rolling = { status: 400, body: { error: { title: "URL_ROLLING_THROTTLES_LIMIT_EXCEEDED" } } };
  reset([rolling, rolling, { status: 200 }]);
  r = await fetchZohoWithRetry("https://projectsapi.zoho.com/x", "t0", { sleep });
  assert.deepEqual(sleeps, [9 * 60_000, 12 * 60_000]);
  assert.equal(r.res.status, 200);
  assert.equal(r.throttleExhausted, false);
  assert.equal(r.rateLimited, null);
  reset([rolling, rolling]);
  r = await fetchZohoWithRetry("https://projectsapi.zoho.com/x", "t0", { sleep, maxRollingRetries: 1 });
  assert.equal(r.throttleExhausted, true, "rolling retries exhausted still reported");

  // --- 401 unchanged: forced refresh, one retry with the fresh token
  reset([{ status: 401 }, { status: 200 }]);
  r = await fetchZohoWithRetry("https://desk.zoho.com/x", "stale", { sleep });
  assert.equal(r.res.status, 200);
  assert.equal(r.token, "fresh");
  assert.deepEqual(calls.map((c) => c.auth), ["Zoho-oauthtoken stale", "Zoho-oauthtoken fresh"]);

  // --- every Desk call goes through fetchDeskPage, which throws the typed error (never an empty page)
  reset([{ status: 429, headers: { "Retry-After": "12600" } }]);
  await assert.rejects(fetchDeskPage("/tickets/search", "t0", {}, "poll"), (e: unknown) => rl.isZohoRateLimited(e) && e.retryAfterSeconds === 12600);
  // ...and the thread-content fill no longer swallows it into an empty body
  reset([{ status: 429, headers: { "Retry-After": "12600" } }]);
  await assert.rejects(enrichThreadContent([{ id: "th1", content: "" }], "tk", "t0", "sync"), (e: unknown) => rl.isZohoRateLimited(e));
  // an ordinary failure still falls back to the list row
  reset([{ status: 500 }]);
  const filled = await enrichThreadContent([{ id: "th1", content: "" }], "tk", "t0", "sync");
  assert.equal(filled.items[0].id, "th1");

  // --- the poll's per-ticket walk: a rate limit stops BEFORE the cursor moves
  const limitErr = new rl.ZohoRateLimitedError("poll", { retryAfterSeconds: 12600, until: "2026-12-10T08:00:00.000Z" });
  const advanced: string[] = [];
  const processedIds: string[] = [];
  const walkDeps = (failOn: string, err: unknown) => ({
    shouldStop: () => false,
    process: async (id: string) => { processedIds.push(id); if (id === failOn) throw err; return "done" as const; },
    advance: async (id: string) => { advanced.push(id); },
    onError: () => {},
  });
  let w = await walkCandidates(["a", "b", "c"], walkDeps("b", limitErr));
  assert.deepEqual(advanced, ["a"], "cursor stays at a: b and c are offered again next run");
  assert.deepEqual(processedIds, ["a", "b"], "no further Desk work after the limit");
  assert.deepEqual(w.rateLimited, { retryAfterSeconds: 12600, until: "2026-12-10T08:00:00.000Z" });
  assert.equal(w.failed, 0, "a rate limit is not a failed ticket");
  advanced.length = 0; processedIds.length = 0;
  w = await walkCandidates(["a", "b", "c"], walkDeps("b", new Error("bad row")));
  assert.deepEqual(advanced, ["a", "b", "c"], "an ordinary failure is still skipped past (unchanged)");
  assert.equal(w.failed, 1);
  assert.equal(w.rateLimited, null);
  advanced.length = 0;
  w = await walkCandidates(["a", "b"], {
    shouldStop: () => false,
    process: async (id) => (id === "a" ? "stop" : "done"),
    advance: async (id) => { advanced.push(id); },
    onError: () => {},
  });
  assert.deepEqual(advanced, [], "a 'stop' (failed Get Ticket) never advances");
  assert.equal(w.stopped, true);
  w = await walkCandidates(["a"], { shouldStop: () => true, process: async () => "done", advance: async () => {}, onError: () => {} });
  assert.equal(w.budgetHit, true);

  // --- QA fix: the created pass's Get Ticket failing for any other reason stops the pass with the cursor unchanged
  const { loadOrStop } = await import("../../src/lib/desk/poll-run");
  const createdWalk = async (load: () => Promise<unknown>) => {
    const moved: string[] = [];
    const errors: unknown[] = [];
    const res = await walkCandidates(["x", "y"], {
      shouldStop: () => false,
      process: async () => ((await loadOrStop(load as () => Promise<unknown>, (e) => errors.push(e))) === "stop" ? "stop" : "done"),
      advance: async (id) => { moved.push(id); },
      onError: () => {},
    });
    return { res, moved, errors };
  };
  let cw = await createdWalk(async () => { throw new TypeError("fetch failed"); });
  assert.deepEqual(cw.moved, [], "Get Ticket throws → created cursor unchanged");
  assert.equal(cw.res.stopped, true);
  assert.equal(cw.res.failed, 0, "not counted as a skipped ticket");
  assert.equal(cw.errors.length, 1, "logged once");
  cw = await createdWalk(async () => new Response("<html>not json", { status: 200 }).json());
  assert.deepEqual(cw.moved, [], "unreadable JSON body → created cursor unchanged");
  assert.equal(cw.res.stopped, true);
  cw = await createdWalk(async () => "stop");
  assert.deepEqual(cw.moved, [], "non-OK answer → stop, unchanged");
  cw = await createdWalk(async () => { throw limitErr; });
  assert.deepEqual(cw.moved, [], "a rate limit still stops before the advance");
  assert.equal(cw.res.rateLimited?.retryAfterSeconds, 12600);
  cw = await createdWalk(async () => ({ id: "x" }));
  assert.deepEqual(cw.moved, ["x", "y"], "a readable ticket still advances");

  // --- alert once per episode
  const now = Date.parse("2026-12-10T05:00:00Z");
  assert.equal(rateLimitAlertDue(null, now), true);
  assert.equal(rateLimitAlertDue("2026-12-10T08:00:00.000Z", now), false, "same episode, Retry-After counting down → no repeat");
  assert.equal(rateLimitAlertDue("2026-12-09T08:00:00.000Z", now), true, "yesterday's episode is over → alert");
  assert.equal(rateLimitAlertDue("garbage", now), true);

  // --- Zoho Mail: a long 429 is returned (caller throws) without sleeping
  reset([{ status: 429, headers: { "Retry-After": "14000" } }]);
  const t0 = Date.now();
  await assert.rejects(listNewMessages({ folderId: "f1" }), /HTTP 429/);
  assert.ok(Date.now() - t0 < 2000, "no long sleep inside the mail request");
  assert.equal(calls.length, 1, "no retry on a long Retry-After");

  // --- wiring in the poll route and the sync (source checks; the I/O itself is not run here)
  const route = read("src/app/api/cron/desk-ticket-poll/route.ts");
  assert.ok(route.includes('createdPass = { skipped: "rate limited" }'), "created pass skipped after a limit");
  assert.ok(route.includes('attachmentRetry = { skipped: "rate limited" }'), "attachment retries skipped after a limit");
  assert.ok(/if \(isZohoRateLimited\(e\)\) throw e;\s+stillFailing\+\+/.test(route), "attachment retry never stamps a rate-limited sync");
  assert.ok(route.includes("...(rateLimited ? { rateLimited } : {})"), "run summary carries rateLimited");
  assert.ok((route.match(/console\.warn\(`\[cron\/desk-ticket-poll\] Zoho Desk API limit reached/g) ?? []).length === 1, "one warn per run, in reportRateLimit");
  assert.ok(route.includes("rateLimitAlertDue(") && route.includes("notifyAdmins("), "alert deduped and sent through the StackShift alerts channel");
  assert.equal((route.match(/walkCandidates\(/g) ?? []).length, 2, "both passes use the tested walk");
  assert.ok(/const full = await loadOrStop<DeskTicketSearchRow>\([\s\S]{0,400}fetchDeskPage\(`\/tickets\/\$\{c\.id\}`[\s\S]{0,200}r\.res\.json\(\)[\s\S]{0,300}if \(full === "stop"\) return "stop";/.test(route),
    "created pass: Get Ticket and its JSON read run inside loadOrStop");
  assert.ok(/if \(isZohoRateLimited\(e\)\) await setAttachmentFailStamp\(inboxId, externalId, true, \{ countAttempt: false \}\);\s+throw e;/.test(route),
    "a sync cut off by the limit is stamped for the retry pass (the row is already known), without using an attempt");
  assert.ok(route.includes("if (limit.retryAfterSeconds <= ZOHO_MAX_INLINE_RETRY_AFTER_S) return;"), "a burst 429 never sends the daily-allowance alert");
  const sync = read("src/lib/desk/stackshift-message-sync.ts");
  assert.equal((sync.match(/if \(isZohoRateLimited\(e\)\) throw e;/g) ?? []).length, 2, "attachment + ticket-level catches rethrow");
  assert.ok(sync.includes("if (rateLimited) throw new ZohoRateLimitedError"), "attachment download stops on a limit");
  const desk = read("src/lib/zoho/desk.ts");
  assert.equal((desk.match(/if \(isZohoRateLimited\(e\)\) throw e;/g) ?? []).length, 1, "enrichThreadContent rethrows");

  // --- admin exports: after a limit, no further Desk calls; the rest are reported failed and the stream still ends
  const { exportCommentsForTickets } = await import("../../src/lib/zoho/desk");
  reset([{ status: 429, headers: { "Retry-After": "12600" } }]);
  const progress: string[] = [];
  const exp = await exportCommentsForTickets(["t1", "t2", "t3"], "t0", "exp", { onBatch: () => {}, onProgress: (_c, _t, id) => progress.push(id) });
  assert.equal(calls.length, 1, "one call, then no more");
  assert.deepEqual(exp.failedTicketIds, ["t1", "t2", "t3"]);
  assert.deepEqual(progress, ["t1", "t2", "t3"], "progress still reaches the end");

  globalThis.fetch = realFetch;
  console.log("610 zoho-desk-429 check: all assertions passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
