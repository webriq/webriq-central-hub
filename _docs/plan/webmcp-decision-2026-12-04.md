# Decision: WebMCP in the Hub — not now, revisit later

**Date:** 2026-12-04
**Decision:** Don't add WebMCP yet. Revisit when the trigger in section 3 is met.
**Asked by:** Allen ("is this hub worth or necessary adding webmcp?").

---

## 1. What WebMCP is
A proposed browser standard that lets a web page expose its own functions ("tools") to an AI agent running in the user's browser, so the agent calls the page's functions instead of clicking through the UI. It runs with the logged-in user's session.

## 2. Why not now
1. **The Hub already has an MCP server.** `src/app/api/mcp/route.ts` (tools listed in `_docs/mcp-tools.md`) already gives Claude and other agents access to Hub data without a browser. WebMCP would mostly duplicate those tools inside the pages.
2. **The standard isn't ready.** As of mid-2026 it was a draft with an early, flag-gated preview in Chrome; few agents supported it and the API was still changing. Building now means rework.
3. **Risk on production data.** An in-browser agent acts as the logged-in user and every action is real. The Desk inbox shows text written by customers, so a crafted email could try to steer the agent into a write action (prompt injection). Any Hub version would have to be read-only or confirm every write, which removes most of the benefit.
4. **The Hub already has built-in AI** (ops chat, orchestration, assessment) for "AI helps on this page".

## 3. Revisit when
- WebMCP ships **enabled by default** in stable Chrome (not behind a flag), **and**
- the AI agents the team actually uses support it.

## 4. If we do it later — starting shape
- Read-only tools first, on one or two pages (e.g. "summarise this ticket", "list this project's overdue tasks").
- Reuse the same handlers as the existing `/api/mcp` tools; no new business logic in the page layer.
- Respect the same auth and RLS as the user; exclude test data the same way (`loadTestScope()`).
- No write tools without an explicit in-page confirmation; never on pages that render customer-written content without that confirmation.
- Log any LLM-driven call the same way as other AI usage.
- Document every exposed tool next to `_docs/mcp-tools.md`.
