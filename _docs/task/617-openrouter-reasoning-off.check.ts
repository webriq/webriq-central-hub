// Task 617 — OpenRouter requests turn reasoning off by default. Run: node_modules/.bin/tsx _docs/task/617-openrouter-reasoning-off.check.ts
// No network: fake fetches stand in for OpenRouter, Anthropic and OpenAI, so no API call is made. Needs no env vars.
import { generateObject, generateText } from "ai";
import { OPENROUTER_PRIVACY, OPENROUTER_REASONING_DEFAULT, getLanguageModel, withOpenRouterPrivacy } from "../../src/lib/ai/providers";
import { TriageSchema } from "../../src/lib/desk/triage";

let fails = 0;
const ok = (name: string, cond: boolean) => { console.log(`${cond ? "ok  " : "FAIL"} ${name}`); if (!cond) fails++; };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

type Body = Record<string, unknown>;
function chatFake(content: string, seen: Body[]): typeof fetch {
  return (async (_u: RequestInfo | URL, init?: RequestInit) => {
    seen.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({
      id: "gen-1", object: "chat.completion", created: 1, model: "deepseek/deepseek-v4.1-flash",
      choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
      usage: { prompt_tokens: 11, completion_tokens: 7, total_tokens: 18 },
    }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
}

async function main(): Promise<void> {
  ok("the default is exactly { enabled: false }", same(OPENROUTER_REASONING_DEFAULT, { enabled: false }));

  // ── The wrapper ───────────────────────────────────────────────────────────
  const cap: RequestInit[] = [];
  const base = (async (_u: RequestInfo | URL, i?: RequestInit) => { cap.push(i ?? {}); return new Response("{}"); }) as typeof fetch;
  const w = withOpenRouterPrivacy(base);
  const sent = (i: number) => JSON.parse(String(cap[i].body)) as Body;

  await w("https://x", { method: "POST", body: JSON.stringify({ model: "m", messages: [{ role: "user", content: "hi" }], temperature: 0, response_format: { type: "json_object" } }) });
  const b0 = sent(0);
  ok("adds reasoning: { enabled: false }", same(b0.reasoning, { enabled: false }));
  ok("keeps zdr + data_collection deny", same(b0.provider, OPENROUTER_PRIVACY));
  ok("every other field passes through unchanged", b0.model === "m" && same(b0.messages, [{ role: "user", content: "hi" }]) && b0.temperature === 0 && same(b0.response_format, { type: "json_object" }));
  ok("reasoning appears once (a single key in the JSON text)", (String(cap[0].body).match(/"reasoning"/g) ?? []).length === 1);

  await w("https://x", { method: "POST", body: JSON.stringify({ model: "m", reasoning: { effort: "high" }, provider: { order: ["A"] } }) });
  const b1 = sent(1);
  ok("a caller's own reasoning is kept, not overwritten (opt back in)", same(b1.reasoning, { effort: "high" }));
  ok("…and the privacy flags are still added, with the caller's routing kept", same(b1.provider, { order: ["A"], ...OPENROUTER_PRIVACY }));

  await w("https://x", { method: "POST", body: JSON.stringify({ model: "m", reasoning_effort: "low" }) });
  const b2 = sent(2);
  ok("a caller's reasoning_effort is respected: no reasoning object added", b2.reasoning_effort === "low" && !("reasoning" in b2));

  await w("https://x", { method: "POST", body: JSON.stringify({ model: "m", provider: { zdr: false, data_collection: "allow" } }) });
  ok("privacy flags still win over caller values", same(sent(3).provider, OPENROUTER_PRIVACY) && same(sent(3).reasoning, { enabled: false }));

  await w("https://x", { method: "GET" });
  ok("no body: untouched", cap[4].body === undefined);
  await w("https://x", { method: "POST", body: "not json" });
  ok("non-JSON body: untouched", cap[5].body === "not json");
  await w("https://x", { method: "POST", body: "[1,2]" });
  ok("JSON array body: untouched", cap[6].body === "[1,2]");

  // ── End to end: the triage call shape over OpenRouter ─────────────────────
  const seen: Body[] = [];
  const answer = JSON.stringify({ ticket: { value: "TICKET", reason: null, evidence: "x" }, severity: { value: "HIGH", evidence: "y" }, mood: { value: "NEUTRAL", evidence: "z" }, confidence: 95, needs_info: null }); // 618: needs_info is required (nullable) in the model schema
  const m = getLanguageModel("openrouter", "deepseek/deepseek-v4.1-flash", { openRouterKey: "sk-or-test", fetch: chatFake(answer, seen) });
  const o = await generateObject({ model: m, schema: TriageSchema, system: "s", prompt: "p", temperature: 0, maxRetries: 0 });
  ok("generateObject with TriageSchema works over OpenRouter", o.object.confidence === 95);
  ok("…and its request carries reasoning off + zdr + deny", seen.length > 0 && seen.every((b) => same(b.reasoning, { enabled: false }) && same(b.provider, OPENROUTER_PRIVACY)));

  // ── Other providers unchanged (they never go through the wrapper) ─────────
  const realFetch = globalThis.fetch;
  const other: Body[] = [];
  globalThis.fetch = (async (_u: RequestInfo | URL, init?: RequestInit) => { other.push(JSON.parse(String(init?.body))); return new Response("{}", { status: 500 }); }) as typeof fetch;
  const envA = process.env.ANTHROPIC_API_KEY, envO = process.env.OPENAI_API_KEY;
  process.env.ANTHROPIC_API_KEY = "test-a"; process.env.OPENAI_API_KEY = "test-o";
  try {
    for (const [p, id] of [["anthropic", "claude-haiku-4-5-20251001"], ["openai", "gpt-4o-mini"]] as const) {
      await generateText({ model: getLanguageModel(p, id), prompt: "hi", maxRetries: 0 }).catch(() => undefined);
    }
  } finally {
    globalThis.fetch = realFetch;
    process.env.ANTHROPIC_API_KEY = envA; process.env.OPENAI_API_KEY = envO;
  }
  ok("anthropic and openai requests were made (to the fake)", other.length === 2);
  ok("…without reasoning or OpenRouter provider fields", other.every((b) => !("reasoning" in b) && !("provider" in b)));

  if (fails) { console.log(`${fails} failed`); process.exit(1); }
  console.log("617: all checks passed");
}

void main();
