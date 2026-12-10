// Task 460 — Zoho Cliq 1:1 messages from the one Hub service account:
// POST {base}/api/v2/buddies/{email}/message  { text }.
// Needs its own refresh token (scope ZohoCliq.Webhooks.CREATE) minted from the same Self Client as
// ZOHO_CLIENT_ID/SECRET; the channel webhook token (sendCliqNotification) can't call this endpoint.
// Unconfigured → no-op. Failures are logged, never thrown. Rate limit: 20 req/min per sender.

const API_BASE = () => process.env.ZOHO_CLIQ_API_BASE_URL || "https://cliq.zoho.com";

// Token cache — same shape as getZohoMailAccessToken() (src/lib/zoho/mail.ts).
let tokenCache: { value: string; expiresAt: number } | null = null;
let refreshing: Promise<string> | null = null;
// After a failed refresh, don't ask again for a minute: one event loops over up to 10 recipients, and Zoho
// locks out a client that hammers its token endpoint (the same Self Client serves Projects/Desk/Mail).
let refreshFailedAt = 0;

export const cliqDmConfigured = () =>
  !!(process.env.ZOHO_CLIENT_ID && process.env.ZOHO_CLIENT_SECRET && process.env.ZOHO_CLIQ_REFRESH_TOKEN);

async function getCliqAccessToken(): Promise<string> {
  if (tokenCache && Date.now() < tokenCache.expiresAt - 60_000) return tokenCache.value;
  if (refreshing) return refreshing;
  if (Date.now() - refreshFailedAt < 60_000) return "";
  refreshing = (async () => {
    try {
      const res = await fetch("https://accounts.zoho.com/oauth/v2/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          client_id: process.env.ZOHO_CLIENT_ID!,
          client_secret: process.env.ZOHO_CLIENT_SECRET!,
          refresh_token: process.env.ZOHO_CLIQ_REFRESH_TOKEN!,
        }),
      });
      if (!res.ok) {
        console.error("[cliq-dm] token refresh failed:", res.status, await res.text());
        refreshFailedAt = Date.now();
        return "";
      }
      const json = await res.json();
      const token = (json.access_token as string) ?? "";
      if (token) tokenCache = { value: token, expiresAt: Date.now() + ((json.expires_in as number) ?? 3600) * 1000 };
      else {
        // Zoho answers a bad refresh token with 200 + { error: "invalid_code" }.
        console.error("[cliq-dm] token refresh returned no token:", json.error ?? "unknown");
        refreshFailedAt = Date.now();
      }
      return token;
    } catch (err) {
      console.error("[cliq-dm] token refresh error:", err);
      refreshFailedAt = Date.now();
      return "";
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

/** Sends one Cliq DM. Returns true when Cliq accepted it. */
export async function sendCliqDirectMessage(email: string, text: string): Promise<boolean> {
  if (!cliqDmConfigured()) return false;
  try {
    const token = await getCliqAccessToken();
    if (!token) return false;
    const res = await fetch(`${API_BASE()}/api/v2/buddies/${encodeURIComponent(email)}/message`, {
      method: "POST",
      headers: { Authorization: `Zoho-oauthtoken ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });
    if (!res.ok) console.error("[cliq-dm] send failed:", res.status, (await res.text()).slice(0, 300));
    return res.ok;
  } catch (err) {
    console.error("[cliq-dm] send error:", err);
    return false;
  }
}
