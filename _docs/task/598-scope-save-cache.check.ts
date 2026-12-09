// Task 598 — saving the project list clears the scorecard cache. Run with `npx tsx _docs/task/598-scope-save-cache.check.ts`.
import { readFileSync, readdirSync } from "node:fs";

let fails = 0;
const ok = (name: string, cond: boolean) => { console.log(`${cond ? "ok  " : "FAIL"} ${name}`); if (!cond) fails++; };
const route = readFileSync("src/app/api/performance/project-scope/route.ts", "utf8");
const patch = route.slice(route.indexOf("export async function PATCH"));
const calls = patch.match(/revalidateTag\(/g) ?? [];

ok("route imports revalidateTag from next/cache", /import \{ revalidateTag \} from "next\/cache"/.test(route));
ok("GET never revalidates", !route.slice(0, route.indexOf("export async function PATCH")).includes("revalidateTag("));
ok("PATCH revalidates exactly once, with the scorecard tag and an expiry profile", calls.length === 1 && /revalidateTag\("scorecard", \{ expire: 0 \}\)/.test(patch));
const at = patch.indexOf("revalidateTag(");
ok("the call comes after the upsert loop", at > patch.lastIndexOf("upsert("));
ok("the call comes after the failure returns", at > patch.indexOf('"Failed to save the list"') && at > patch.indexOf("Unknown project"));
ok("it is the last step before the ok response", patch.slice(at).includes("ok: true") && !patch.slice(at).includes("return NextResponse.json({ error"));
ok("only after a real change", /if \(todo\.length > 0\) revalidateTag/.test(patch));

// every cached team read carries the tag
const files: string[] = [];
const walk = (d: string) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = `${d}/${e.name}`; if (e.isDirectory()) walk(p); else if (/\.tsx?$/.test(e.name)) files.push(p); } };
walk("src/lib/scorecard");
const cached = files.filter((f) => readFileSync(f, "utf8").includes("unstable_cache("));
ok("one cached team read, in overview.ts", cached.length === 1 && cached[0].endsWith("overview.ts"));
ok("it carries the scorecard tag", /unstable_cache\([\s\S]*tags: \["scorecard"\]/.test(readFileSync(cached[0], "utf8")));

console.log(fails === 0 ? "all ok" : `${fails} FAILED`);
process.exit(fails === 0 ? 0 : 1);
