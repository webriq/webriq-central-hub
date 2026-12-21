// Task 666 — pure checks for the WebriQ Helpdesk (run: npx tsx _docs/task/666-helpdesk.check.ts).
// The database side (RLS matrix, RPCs, triggers) is _docs/task/666-helpdesk-rls.sql-check.sql.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  HELPDESK_HOME, HELPDESK_LOGIN, HELPDESK_PUBLIC_PATHS, isHelpdeskAccount, isHelpdeskPath, safeHelpdeskReturnTo,
} from "../../src/lib/helpdesk/paths";
import { normalizeTagName, sameTagName, tagNameError } from "../../src/lib/helpdesk/tags";

// ── returnTo after a Helpdesk sign-in (R2b, AC18) ──
const rt = safeHelpdeskReturnTo;
assert.equal(rt("/helpdesk/requests/123"), "/helpdesk/requests/123");
assert.equal(rt("/helpdesk?tab=review&mine=1"), "/helpdesk?tab=review&mine=1");
assert.equal(rt("/helpdesk"), "/helpdesk");
for (const bad of [undefined, null, "", "/dashboard", "//evil.com", "https://evil.com/helpdesk", "/helpdesk/../dashboard",
  "/helpdesk/%2e%2e/dashboard", "/helpdesk\\..\\dashboard", "/helpdeskx", "/helpdesk/login", "/helpdesk/verify?x=1",
  "/helpdesk/set-password", "javascript:alert(1)", "/\\evil.com"]) {
  assert.equal(rt(bad), HELPDESK_HOME, `returnTo ${String(bad)} → /helpdesk`);
}

// ── Account marker: app_metadata only ──
assert.equal(isHelpdeskAccount({ account_type: "client" }), true);
for (const v of [undefined, null, {}, { account_type: "staff" }, { role: "client" }, "client"]) assert.equal(isHelpdeskAccount(v), false);

// ── Public paths are exact (every other /helpdesk/* path stays gated) ──
assert.deepEqual([...HELPDESK_PUBLIC_PATHS].sort(), ["/helpdesk/forgot-password", "/helpdesk/login", "/helpdesk/set-password", "/helpdesk/verify"]);
assert.equal(HELPDESK_PUBLIC_PATHS.has("/helpdesk/login/"), false);
assert.equal(isHelpdeskPath("/helpdesk"), true);
assert.equal(isHelpdeskPath("/helpdesk/requests/1"), true);
assert.equal(isHelpdeskPath("/helpdesks"), false);
assert.ok(HELPDESK_LOGIN.startsWith(HELPDESK_HOME));

// ── Tag names mirror helpdesk_create_tag() (trim, collapse spaces, 1–40, case-insensitive unique) ──
assert.equal(normalizeTagName("  External   files "), "External files");
assert.equal(tagNameError("   "), "Enter a tag name.");
assert.equal(tagNameError("x".repeat(40)), null);
assert.ok(tagNameError("x".repeat(41)));
assert.ok(sameTagName("Internal", " internal "));

// ── The migration's SQL mirrors: tag rule and N2 labels ──
const mig = readFileSync("supabase/migrations/259_helpdesk_client_gateway.sql", "utf8");
assert.ok(mig.includes("regexp_replace(btrim(coalesce(p_name, '')), '\\s+', ' ', 'g')"), "SQL tag normalisation = normalizeTagName");
assert.ok(mig.includes("char_length(v_name) not between 1 and 40"), "SQL tag length = TAG_NAME_MAX");
assert.ok(/when 'open' then 'received'[\s\S]*when 'for_client_approval' then 'review'[\s\S]*when 'closed' then 'done'[\s\S]*else 'in_progress'/.test(mig), "N2 labels");
// every SECURITY DEFINER function revokes public/anon (task 564)
const definers = [...mig.matchAll(/create or replace function public\.(\w+)\(([^)]*)\)[\s\S]*?security definer/g)].map((m) => m[1]);
for (const fn of new Set(definers)) assert.ok(new RegExp(`revoke all on function public\\.${fn}\\(`).test(mig), `revoke for ${fn}`);
assert.ok(definers.length >= 15, "found the SECURITY DEFINER functions");

// ── No "ticket" in anything a client reads (U6, AC13): Helpdesk pages, client copy, Helpdesk emails ──
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.(tsx?|css)$/.test(f) ? [p] : [];
  });
}
const stripComments = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1").replace(/\{\/\*[\s\S]*?\*\/\}/g, "");
const clientFacing = [...files("src/app/(helpdesk)"), ...files("src/app/(helpdesk-auth)"), "src/lib/helpdesk/copy.ts"];
for (const f of clientFacing) {
  const hit = stripComments(readFileSync(f, "utf8")).match(/.{0,40}\btickets?\b.{0,40}/i);
  assert.equal(hit, null, `"ticket" in client-facing ${f}: ${hit?.[0]}`);
}
const mailer = readFileSync("src/lib/email/mailer.ts", "utf8");
const invite = mailer.slice(mailer.indexOf("export async function sendHelpdeskInviteEmail"));
assert.ok(invite.length > 100, "found sendHelpdeskInviteEmail");
assert.equal(/\btickets?\b/i.test(stripComments(invite)), false, "no ticket wording in the Helpdesk invite email");
assert.equal(/Central Hub/.test(stripComments(invite)), false, "the Helpdesk invite never says Central Hub");

// Tab title: both Helpdesk layouts opt out of the root "| WebriQ Central Hub" template.
for (const f of ["src/app/(helpdesk)/layout.tsx", "src/app/(helpdesk-auth)/layout.tsx"]) {
  assert.ok(readFileSync(f, "utf8").includes('absolute: "WebriQ Helpdesk"'), `${f} sets an absolute Helpdesk title`);
}

console.log(`666 helpdesk: all checks passed (${clientFacing.length} client-facing files scanned)`);
