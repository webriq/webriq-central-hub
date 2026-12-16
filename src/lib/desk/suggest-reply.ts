// Task 629 — Desk "Suggest reply": drafts a reply for the Reply composer from the ticket thread, the customer's earlier staff replies and the Desk
// knowledge base. It NEVER writes to the inbox, inbox_messages or any ticket table and never sends anything: it returns text for staff to edit.
// Reads use the CALLER'S session client (RLS: staff read of customers and kb_articles, and migration 215 hides test customers' threads from
// non-Test Users), so no service access is needed; the only service write is logLLMInvocation (llm_invocation_logs). llm_excluded is checked before
// ANY thread / KB / past-reply read. The pure selection logic is in suggest-reply-context.ts.
import { generateText } from "ai";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { getModelConfig } from "@/lib/ai/model-config";
import { getLanguageModel, type AIProvider } from "@/lib/ai/providers";
import { buildContextChain } from "@/lib/ai/context-chain";
import { logLLMInvocation } from "@/lib/ai/logger";
import { prepareTriageText } from "./triage";
import { splitMessage } from "./suggest-reply-split";
import { LENGTH_WORDS, loadReplySettings } from "./reply-settings";
import { pickGreetingName, type ContactRow } from "./contact-name";
import {
  MAX_OUTPUT_TOKENS, aiAllowedForCustomer, alreadyAnswered, buildPrompt, draftToHtml, pickKbArticles, pickPastReplies, stripClosing, testDataAllowed, trimThread,
  type KbArticle, type PastReplyRow, type ThreadMessage,
} from "./suggest-reply-context";

const LAYER = "desk_reply_suggest" as const;
const CALL_TIMEOUT_MS = 20_000;
const THREAD_READ = 200;

export type SuggestResult =
  | { ok: true; draftHtml: string; draftText: string; used: { messages: number; kb: number; pastReplies: number } }
  | { ok: false; status: number; error: string };

const clean = (body: string) => prepareTriageText({ text: body.includes("<") ? undefined : body, html: body.includes("<") ? body : undefined });

/** Local development only: DESK_SUGGEST_STUB=1 returns a canned draft without a model call (never active when NODE_ENV is production). */
function stubActive(): boolean {
  return process.env.NODE_ENV !== "production" && process.env.DESK_SUGGEST_STUB === "1";
}

export async function suggestReply(args: { supabase: SupabaseClient<Database>; inboxId: string; userId: string; instruction?: string | null; regenerate?: boolean }): Promise<SuggestResult> {
  const { supabase, inboxId, userId } = args;

  const { data: inbox } = await supabase.from("inbox").select("id, subject, status, priority, customer_id, classification_id, deleted_at, external_contact_id, requester_email").eq("id", inboxId).maybeSingle();
  if (!inbox || inbox.deleted_at) return { ok: false, status: 404, error: "Ticket not found" };

  // Customer first: opt-out and test-data rules are decided before anything about the ticket is read.
  let customer: { communication_tone: string | null; contact_name: string | null; llm_excluded: boolean; is_test?: boolean } | null = null;
  if (inbox.customer_id) {
    const { data, error } = await supabase.from("customers").select("communication_tone, contact_name, llm_excluded, is_test").eq("customer_id", inbox.customer_id).maybeSingle();
    if (error && error.code === "42703") { // migration 181 (is_test) not applied: read without it
      const retry = await supabase.from("customers").select("communication_tone, contact_name, llm_excluded").eq("customer_id", inbox.customer_id).maybeSingle();
      customer = retry.data;
    } else customer = error ? null : data; // a read error leaves customer null, which the gate refuses
  }
  const gate = aiAllowedForCustomer(customer, inbox.customer_id);
  if (!gate.ok) return { ok: false, status: 403, error: gate.reason }; // fail closed: also when the customers row could not be read
  const { data: me } = await supabase.from("profiles").select("is_test_user").eq("id", userId).maybeSingle();
  if (!testDataAllowed(customer?.is_test, (me as { is_test_user?: boolean } | null)?.is_test_user === true)) return { ok: false, status: 404, error: "Ticket not found" };

  // Task 631 — the admin settings, read after the customer and test-data gates and BEFORE any thread / KB / past-reply read. 256 not applied = today's defaults;
  // any other read failure (or no visible row) refuses: an admin may have turned Suggest reply off, so never guess. Off = 403, nothing else read, no model call.
  const loaded = await loadReplySettings(supabase as never);
  if (loaded.state === "unavailable") return { ok: false, status: 503, error: "settings_unavailable" };
  const settings = loaded.settings;
  if (!settings.enabled) return { ok: false, status: 403, error: "suggest_reply_off" };

  const stub = stubActive();
  let config: Awaited<ReturnType<typeof getModelConfig>> | null = null;
  if (!stub) {
    try { config = await getModelConfig(LAYER); } catch { return { ok: false, status: 409, error: "not_migrated" }; } // migration 254 not applied
  }

  // Task 632 — greeting name: the customer's stored contact name, else the name the ticket page shows from the contacts row, else none (the prompt then lets the
  // model use a name the client signs with). Read after the gates and settings; a failed read just means no name.
  let contact: ContactRow | undefined;
  if (inbox.external_contact_id) {
    const { data } = await supabase.from("contacts").select("external_id, full_name, first_name, last_name, email").eq("external_id", inbox.external_contact_id).maybeSingle();
    contact = data ?? undefined;
  }
  const contactName = pickGreetingName(customer?.contact_name, { requester_email: inbox.requester_email ?? null }, contact);

  // Context. Thread (task 632: newest-200 read, one list for the thread, "already answered" and the KB query text).
  const { thread, answered, lastClient } = await loadThread(supabase, inbox.id);
  const queryText = `${inbox.subject} ${lastClient ? clean(lastClient.body) : ""} ${args.instruction ?? ""}`;

  let kb: ReturnType<typeof pickKbArticles> = [];
  if (settings.useKb) { // KB off: the articles are not even read
    const { data: kbRows } = await supabase.from("kb_articles").select("id, title, summary, answer, status, permission, category_name, tags, web_url").eq("status", "Published").limit(500);
    kb = pickKbArticles((kbRows ?? []) as KbArticle[], queryText);
  }

  let past: ReturnType<typeof pickPastReplies> = [];
  if (inbox.customer_id && settings.usePastReplies) { // past replies off: not read at all
    const { data: others } = await supabase.from("inbox").select("id, subject, deleted_at").eq("customer_id", inbox.customer_id).neq("id", inbox.id).is("deleted_at", null).order("created_at", { ascending: false }).limit(40);
    const ids = (others ?? []).map((o) => o.id);
    if (ids.length) {
      const since = new Date(Date.now() - settings.pastReplyDays * 86_400_000).toISOString();
      const { data: replies } = await supabase.from("inbox_messages").select("inbox_id, body, created_at, author_type, visibility, deleted_at").in("inbox_id", ids)
        .eq("author_type", "staff").eq("visibility", "public").is("deleted_at", null).gte("created_at", since).order("created_at", { ascending: false }).limit(30);
      const subject = new Map((others ?? []).map((o) => [o.id, o.subject]));
      const rows: PastReplyRow[] = (replies ?? []).map((r) => ({ ...r, subject: subject.get(r.inbox_id) ?? "", inbox_deleted_at: null }));
      past = pickPastReplies(rows, inbox.id, new Date(), (b) => splitMessage(b, "staff").own, settings.pastReplyDays); // a forwarded block in our own reply is dropped
    }
  }
  let contextChain: string | null = null;
  if (inbox.classification_id) { try { contextChain = await buildContextChain(inbox.classification_id); } catch { contextChain = null; } }

  const { system, prompt } = buildPrompt({
    subject: inbox.subject, status: inbox.status, severity: inbox.priority, contactName, tone: customer?.communication_tone ?? "formal",
    contextChain, instruction: args.instruction ?? null, thread, kb, past, regenerate: !!args.regenerate,
    houseRules: settings.houseRules, draftWords: LENGTH_WORDS[settings.draftLength], alreadyAnswered: answered,
  });
  const used = { messages: thread.items.filter((it) => "from" in it).length, kb: kb.length, pastReplies: past.length };

  if (stub) {
    const instruction = (args.instruction ?? "").trim();
    if (/\[\[error\]\]/.test(instruction)) return { ok: false, status: 502, error: "The model did not answer (stub error)." };
    await new Promise((r) => setTimeout(r, 900));
    const text = `${contactName ? `Hi ${contactName},` : "Hello,"}\n\nThanks for your message about "${inbox.subject}". [stub draft${instruction ? `: ${instruction}` : ""}${args.regenerate ? ", regenerated" : ""}]\n\nWe will check and get back to you shortly.`;
    return { ok: true, draftHtml: draftToHtml(text), draftText: text, used };
  }

  const t0 = Date.now();
  const modelId = config!.model_id;
  const ref = { customerId: inbox.customer_id ?? undefined, referenceId: inbox.id, referenceType: "inbox" } as const;
  try {
    const { text, usage } = await generateText({
      model: getLanguageModel((config!.provider ?? "anthropic") as AIProvider, modelId),
      system, prompt, temperature: Number(config!.temperature ?? 0.3), maxOutputTokens: MAX_OUTPUT_TOKENS, maxRetries: 0, abortSignal: AbortSignal.timeout(CALL_TIMEOUT_MS),
    });
    await logLLMInvocation({ layer: LAYER, modelUsed: modelId, inputTokens: usage?.inputTokens ?? 0, outputTokens: usage?.outputTokens ?? 0, durationMs: Date.now() - t0, ...ref });
    const draft = stripClosing(text.trim());
    if (!draft) return { ok: false, status: 502, error: "The model returned an empty draft." };
    return { ok: true, draftHtml: draftToHtml(draft), draftText: draft, used };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const timedOut = /abort|timeout/i.test(message) || (err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError"));
    console.error(`[suggest-reply] model call failed (${timedOut ? "timeout" : "error"}):`, message);
    await logLLMInvocation({ layer: LAYER, modelUsed: modelId, inputTokens: 0, outputTokens: 0, durationMs: Date.now() - t0, status: timedOut ? "timeout" : "error", errorMessage: message.slice(0, 500), ...ref });
    return { ok: false, status: 502, error: timedOut ? "The model took too long. Try again." : "The model could not draft a reply. Try again." };
  }
}

/** Task 632 — reads the ticket's public thread: the NEWEST 200 messages (newest first, then reversed) so a long ticket never loses our last reply, plus the first
 *  client message when it is older than that window. The prompt thread, "already answered" and the last client message all come from this one list. With 200
 *  messages or fewer it returns exactly what the old oldest-200 read did. `omitted` counts the messages that were never read. */
export async function loadThread(supabase: SupabaseClient<Database>, inboxId: string) {
  const MSG_COLS = "id, author_type, body, created_at, visibility, deleted_at";
  const newestQ = await supabase.from("inbox_messages").select(MSG_COLS).eq("inbox_id", inboxId).is("deleted_at", null).eq("visibility", "public")
    .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(THREAD_READ);
  let msgs = [...(newestQ.data ?? [])].reverse();
  let unfetched = 0, firstDetached = false;
  if (msgs.length >= THREAD_READ) { // the window is full: older messages may exist
    const { count } = await supabase.from("inbox_messages").select("id", { count: "exact", head: true }).eq("inbox_id", inboxId).is("deleted_at", null).eq("visibility", "public");
    unfetched = Math.max(0, (count ?? 0) - msgs.length);
    if (unfetched > 0) { // keep the ticket's first client message (trimThread relies on it) when it is older than the window
      const { data: first } = await supabase.from("inbox_messages").select(MSG_COLS).eq("inbox_id", inboxId).is("deleted_at", null).eq("visibility", "public")
        .eq("author_type", "client").order("created_at", { ascending: true }).order("id", { ascending: true }).limit(1);
      if (first?.length && !msgs.some((m) => m.id === first[0].id)) { msgs = [first[0], ...msgs]; unfetched -= 1; firstDetached = true; }
    }
  }
  const thread = trimThread(msgs as ThreadMessage[], splitMessage, unfetched, firstDetached);
  const answered = alreadyAnswered(msgs);
  const lastClient = [...msgs].reverse().find((m) => m.author_type === "client");
  return { thread, answered, lastClient };
}
