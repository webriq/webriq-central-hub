import { anthropic } from "@ai-sdk/anthropic";
import { createOpenAI, openai } from "@ai-sdk/openai";
import type { LanguageModel } from "ai";
import type { AIProvider } from "@/types/hub";

export type { AIProvider };

export const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";

/**
 * Privacy rule (task 577 D1, task 607): every OpenRouter request is limited to Zero-Data-Retention endpoints
 * (the request fails if none exists for the model) and to providers that do not collect/train on the data.
 * OpenRouter reads both from the `provider` routing object of the request body.
 */
export const OPENROUTER_PRIVACY = { zdr: true, data_collection: "deny" } as const;

/**
 * Task 617: OpenRouter requests turn reasoning off by default. Reasoning models (e.g. DeepSeek v4.1 flash) otherwise think first: 880
 * reasoning tokens and 8.8 s on one triage call (over the 8 s limit) vs 1.9 s and the same verdict with reasoning off. A request that
 * already sets `reasoning` or `reasoning_effort` (a feature that opts back in) is left as it is.
 */
export const OPENROUTER_REASONING_DEFAULT = { enabled: false } as const;

/**
 * Wraps a fetch so every JSON request body carries OPENROUTER_PRIVACY under `provider`
 * (the AI SDK's chat-completions model has no pass-through for arbitrary body fields). A caller-supplied
 * `provider` object is kept, but the privacy flags always win. Task 617: also adds `reasoning: { enabled: false }` unless the body
 * already has `reasoning` or `reasoning_effort` (never duplicated or overwritten). Every other field passes through unchanged.
 */
export function withOpenRouterPrivacy(base: typeof fetch = fetch): typeof fetch {
  return (input, init) => {
    if (typeof init?.body !== "string") return base(input, init);
    let body: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(init.body);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return base(input, init);
      body = parsed as Record<string, unknown>;
    } catch {
      return base(input, init);
    }
    const existing = body.provider && typeof body.provider === "object" ? (body.provider as Record<string, unknown>) : {};
    const reasoning = "reasoning" in body || "reasoning_effort" in body ? {} : { reasoning: { ...OPENROUTER_REASONING_DEFAULT } };
    return base(input, { ...init, body: JSON.stringify({ ...body, ...reasoning, provider: { ...existing, ...OPENROUTER_PRIVACY } }) });
  };
}

function openRouterModel(modelId: string, apiKey: string | undefined, baseFetch?: typeof fetch): LanguageModel {
  if (!apiKey) throw new Error("OPENROUTER_API_KEY is not set (needed for llm_config.provider = 'openrouter')");
  return createOpenAI({ baseURL: OPENROUTER_BASE_URL, apiKey, name: "openrouter", fetch: withOpenRouterPrivacy(baseFetch) }).chat(modelId);
}

/**
 * Returns a Vercel AI SDK LanguageModel instance for the given provider and model ID.
 * Model IDs must match the provider's format:
 *   Anthropic:  "claude-haiku-4-5-20251001", "claude-sonnet-4-6", etc.
 *   OpenAI:     "gpt-4o", "gpt-4o-mini", "gpt-4-turbo", etc.
 *   OpenRouter: "<vendor>/<model>", e.g. "deepseek/deepseek-chat". Chat completions API, ZDR-only (see OPENROUTER_PRIVACY).
 *               generateObject needs a model with JSON-schema or tool-call support on its ZDR endpoint.
 * A missing OPENROUTER_API_KEY fails here (call time), never at import, so other features are unaffected.
 */
export function getLanguageModel(provider: AIProvider, modelId: string, deps?: { openRouterKey?: string; fetch?: typeof fetch }): LanguageModel {
  switch (provider) {
    case "anthropic":
      return anthropic(modelId);
    case "openai":
      return openai(modelId);
    case "openrouter":
      return openRouterModel(modelId, deps && "openRouterKey" in deps ? deps.openRouterKey : process.env.OPENROUTER_API_KEY, deps?.fetch);
    default:
      throw new Error(`Unsupported AI provider: ${provider}`);
  }
}
