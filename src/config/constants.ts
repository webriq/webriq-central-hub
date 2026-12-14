// LLM pricing per million tokens (USD)
// Used by llm_invocation_logs cost_usd computation
export const LLM_PRICING: Record<string, { input: number; output: number }> = {
  // Anthropic
  "claude-haiku-4-5-20251001": { input: 0.80, output: 4.00 },
  "claude-sonnet-4-6": { input: 3.00, output: 15.00 },
  "claude-opus-4-7": { input: 15.00, output: 75.00 },
  // OpenAI
  "gpt-4o": { input: 2.50, output: 10.00 },
  "gpt-4o-mini": { input: 0.15, output: 0.60 },
  "gpt-4-turbo": { input: 10.00, output: 30.00 },
  "o3-mini": { input: 1.10, output: 4.40 },
  // OpenRouter (task 620). Keyed by the llm_config model_id, which is what logLLMInvocation receives as model_used. Price per million tokens
  // from OpenRouter's public model listing (https://openrouter.ai/api/v1/models), read 2026-12-11: prompt $0.0000000498, completion
  // $0.0000001992 per token. OpenRouter may route to a provider with a slightly different price; rows logged before task 620 show $0.
  "deepseek/deepseek-v4.1-flash": { input: 0.0498, output: 0.1992 },
};

export function computeLLMCost(modelId: string, inputTokens: number, outputTokens: number): number {
  const pricing = LLM_PRICING[modelId];
  if (!pricing) return 0;
  return (inputTokens / 1_000_000) * pricing.input + (outputTokens / 1_000_000) * pricing.output;
}

export const V2_ROUTES = {
  HOME: "/",
  DASHBOARD: "/dashboard",
  PROJECTS: "/projects",
  PROJECTS_OLD: "/projects-old",
  CUSTOMERS: "/customers",
  PORTFOLIO_TRACKER: "/portfolio-tracker",
  PROJECTS_V2: "/projects/v2",
  PROJECTS_NEW: "/projects/new",
  PROJECTS_IMPORT: "/projects/import",
  PROJECTS_LEGACY: "/projects/legacy",
  DASHBOARD_TASKS: "/dashboard/tasks",
  DESK_INBOX: "/desk/inbox",
  DESK_TICKETS: "/desk/tickets",
  DESK_CONTACTS: "/desk/contacts",
  DESK_ACCOUNTS: "/desk/accounts",
  DESK_STACKSHIFT_OUTBOX: "/desk/stackshift-outbox",
  DESK_STACKSHIFT_PARITY: "/desk/stackshift-parity",
  DESK_STACKSHIFT_STEPDOWN: "/desk/stackshift-stepdown",
  DASHBOARD_PIPELINE: "/dashboard/pipeline",
  DASHBOARD_CHAT: "/dashboard/chat",
  DASHBOARD_TIMELOGS: "/dashboard/timelogs",
  SETTINGS: "/settings",
  PROFILE: "/profile", // task 662
  DASHBOARD_USERS: "/dashboard/users",
  CUSTOMERS_ONBOARD: "/customers/onboard",
  ORDERS: "/orders",
  ORCHESTRATION: "/orchestration",
  ORCHESTRATION_SIMULATE: "/orchestration/simulate",
  WIKI: "/wiki",
  DRIVE: "/drive",
  PERFORMANCE: "/performance",
  HR: "/hr",
  HR_LEAVE_REQUESTS: "/hr/leave-requests",
  HR_CALENDAR: "/hr/calendar",
  HR_HOLIDAYS: "/hr/holidays",
  HR_LEAVE_CREDITS: "/hr/leave-credits",
  HR_PEOPLE: "/hr/people",
  HR_MY_LEAVE: "/hr/my-leave",
  AUTH_LOGIN: "/auth/login",
  AUTH_SIGNUP: "/auth/signup",
  AUTH_PENDING: "/auth/pending",
  CALLBACK: "/callback",
} as const;

// Task 520: the sidebar group for /performance. Task 580 (2026-12-08, Allen) turns it on; who sees it is the
// "nav.team_performance" role permission in Settings (PMs and admins only during the December trial).
export const TEAM_PERFORMANCE_PAGE_LIVE = true;

export const APP_NAME = "WebriQ Central Hub";
export const APP_VERSION = "0.1.0";

// Task 436 — personal Drive. One sidebar entry; sections live inside the page (?view=).
export const DRIVE_LABEL = "Drive";
export const DRIVE_SECTIONS = [
  { id: "mine", label: "My Files" },
  { id: "shared", label: "Shared with me" },
] as const;
