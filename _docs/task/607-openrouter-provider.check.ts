// Task 607 — OpenRouter as a third AI provider: checks. Run with `npx tsx _docs/task/607-openrouter-provider.check.ts`.
// No network: a fake fetch stands in for OpenRouter, so no API call is made. Needs no env vars.
import { readFileSync } from "node:fs";
import { generateText, generateObject } from "ai";
import { z } from "zod";
import { OPENROUTER_BASE_URL, OPENROUTER_PRIVACY, getLanguageModel, withOpenRouterPrivacy } from "../../src/lib/ai/providers";
import { computeLLMCost } from "../../src/config/constants";

const idOf = (m: unknown) => (m as { modelId: string }).modelId;
let fails = 0;
const ok = (name: string, cond: boolean) => { console.log(`${cond ? "ok  " : "FAIL"} ${name}`); if (!cond) fails++; };

type Seen = { url: string; headers: Record<string, string>; body: Record<string, unknown> };
function fakeFetch(content: string, seen: Seen[]): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    seen.push({ url: String(input), headers: Object.fromEntries(new Headers(init?.headers).entries()), body: JSON.parse(String(init?.body)) });
    return new Response(JSON.stringify({
      id: "gen-1", object: "chat.completion", created: 1, model: "deepseek/deepseek-chat",
      choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
      usage: { prompt_tokens: 11, completion_tokens: 7, total_tokens: 18 },
    }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
}

async function main(): Promise<void> {
  // ── Missing key: fails at call time only ──────────────────────────────────
  ok("importing providers.ts did not need OPENROUTER_API_KEY", true);
  let msg = "";
  try { getLanguageModel("openrouter", "deepseek/deepseek-chat", { openRouterKey: undefined }); } catch (e) { msg = (e as Error).message; }
  ok("openrouter without a key throws a clear error when the model is built", msg.includes("OPENROUTER_API_KEY"));
  ok("anthropic still builds without any OpenRouter key", idOf(getLanguageModel("anthropic", "claude-haiku-4-5-20251001", { openRouterKey: undefined })) === "claude-haiku-4-5-20251001");
  ok("openai still builds without any OpenRouter key", idOf(getLanguageModel("openai", "gpt-4o-mini", { openRouterKey: undefined })) === "gpt-4o-mini");

  // ── What goes over the wire ───────────────────────────────────────────────
  const seen: Seen[] = [];
  const model = getLanguageModel("openrouter", "deepseek/deepseek-chat", { openRouterKey: "sk-or-test", fetch: fakeFetch("hello", seen) });
  ok("model id is passed through", idOf(model) === "deepseek/deepseek-chat");
  const r = await generateText({ model, prompt: "hi", temperature: 0, maxRetries: 0 });
  ok("one request made", seen.length === 1);
  const req = seen[0];
  ok("base URL is OpenRouter's chat completions", OPENROUTER_BASE_URL === "https://openrouter.ai/api/v1" && req.url === "https://openrouter.ai/api/v1/chat/completions");
  ok("uses chat completions (messages, not the Responses API 'input')", Array.isArray(req.body.messages) && !("input" in req.body));
  ok("model sent as given", req.body.model === "deepseek/deepseek-chat");
  ok("Bearer key sent", req.headers["authorization"] === "Bearer sk-or-test");
  const prov = req.body.provider as Record<string, unknown> | undefined;
  ok("provider.zdr === true sent on the request", prov?.zdr === true);
  ok("provider.data_collection === 'deny' sent on the request", prov?.data_collection === "deny");
  ok("privacy constant is exactly those two flags", JSON.stringify(OPENROUTER_PRIVACY) === JSON.stringify({ zdr: true, data_collection: "deny" }));
  ok("text and usage come back", r.text === "hello" && r.usage.inputTokens === 11 && r.usage.outputTokens === 7);

  // generateObject (the triage's call) also carries the flags on every request
  const seen2: Seen[] = [];
  const m2 = getLanguageModel("openrouter", "deepseek/deepseek-chat", { openRouterKey: "k", fetch: fakeFetch('{"a":1}', seen2) });
  const o = await generateObject({ model: m2, schema: z.object({ a: z.number() }), prompt: "x", maxRetries: 0 });
  ok("generateObject over OpenRouter works with a JSON answer", o.object.a === 1);
  ok("…and its request also carries zdr + deny", seen2.every((s) => (s.body.provider as Record<string, unknown>)?.zdr === true && (s.body.provider as Record<string, unknown>)?.data_collection === "deny") && seen2.length > 0);

  // ── The wrapper itself ────────────────────────────────────────────────────
  const cap: RequestInit[] = [];
  const base = (async (_u: RequestInfo | URL, i?: RequestInit) => { cap.push(i ?? {}); return new Response("{}"); }) as typeof fetch;
  const wrapped = withOpenRouterPrivacy(base);
  await wrapped("https://x", { method: "POST", body: JSON.stringify({ model: "m", provider: { order: ["A"], zdr: false, data_collection: "allow" } }) });
  const merged = JSON.parse(String(cap[0].body)).provider;
  ok("a caller's provider routing is kept (order)", JSON.stringify(merged.order) === '["A"]');
  ok("…but the privacy flags always win over caller values", merged.zdr === true && merged.data_collection === "deny");
  await wrapped("https://x", { method: "GET" });
  ok("a request without a body passes through untouched", cap[1].body === undefined);
  await wrapped("https://x", { method: "POST", body: "not json" });
  ok("a non-JSON body passes through untouched", cap[2].body === "not json");

  // ── Cost logging copes with unknown models ────────────────────────────────
  ok("computeLLMCost: unknown OpenRouter model → 0, no throw", computeLLMCost("deepseek/deepseek-chat", 1000, 500) === 0);
  ok("computeLLMCost: a priced Anthropic model is unchanged (non-zero)", computeLLMCost("claude-haiku-4-5-20251001", 1_000_000, 1_000_000) > 0);

  // ── Source-level: casts widened, migration and env ────────────────────────
  const src = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
  const narrow = ["src/app/api/classification/classify/route.ts", "src/lib/desk/triage-server.ts", "src/lib/ai/assess.ts", "src/lib/ai/classify.ts", "src/lib/ai/plan.ts", "src/lib/ai/model-config.ts", "src/lib/ai/digest.ts"];
  ok("no remaining narrow `\"anthropic\" | \"openai\"` cast in the callers", narrow.every((p) => !/"anthropic" \| "openai"(?! \|)/.test(src(p))));
  ok("AIProvider type includes openrouter (hub.ts)", /AIProvider = "anthropic" \| "openai" \| "openrouter"/.test(src("src/types/hub.ts")));
  const mig = src("supabase/migrations/239_llm_config_openrouter.sql");
  ok("migration 239 allows the three providers", mig.includes("check (provider in ('anthropic', 'openai', 'openrouter'))"));
  ok("migration 239 is re-runnable (drop if exists) and has a rollback", /drop constraint if exists llm_config_provider_check/.test(mig) && /Rollback/.test(mig));
  ok("migration 239 changes no rows", !/\b(update|insert|delete)\b\s/i.test(mig.replace(/^--.*$/gm, "")));
  ok("env.example lists OPENROUTER_API_KEY", /^OPENROUTER_API_KEY=/m.test(src("env.example")));

  console.log(fails ? `\n${fails} FAILED` : "\nall passed");
  process.exit(fails ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
