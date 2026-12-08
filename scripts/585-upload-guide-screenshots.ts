// Task 585 — upload the Team Performance guide screenshots to the PRIVATE `performance-guide` bucket (migration 231).
// Run by the operator only, after the owner's yes. Never part of a deploy. Screenshots stay out of git: keep them in _docs/task/585-guide/out/
// (git-ignored), one PNG per image key in src/app/(hub)/performance/_lib/guide-content.ts, named "<key>.png" (e.g. overview.score.png).
//
//   npx tsx scripts/585-upload-guide-screenshots.ts [dir]                                  # DRY RUN (default): checks files, uploads nothing
//   npx tsx scripts/585-upload-guide-screenshots.ts [dir] --upload --confirm-production    # uploads (upsert: re-run to swap a screenshot)
//
// Env (the process environment only; this script never reads a .env file and never prints a key):
//   NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY
import { createClient } from "@supabase/supabase-js";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { GUIDE_BUCKET, guideImageKeys, guideProblems, imagePath } from "../src/app/(hub)/performance/_lib/guide-content";

const MAX_BYTES = 5 * 1024 * 1024;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function fail(msg: string): never {
  console.error(`ERROR: ${msg}`);
  process.exit(1);
}

async function main() {
  const args = process.argv.slice(2);
  const upload = args.includes("--upload");
  const confirmed = args.includes("--confirm-production");
  const dir = resolve(args.find((a) => !a.startsWith("--")) ?? "_docs/task/585-guide/out");
  if (upload && !confirmed) fail("--upload also needs --confirm-production");

  const contentProblems = guideProblems();
  if (contentProblems.length) fail(`guide content is invalid:\n  ${contentProblems.join("\n  ")}`);

  let files: string[];
  try { files = readdirSync(dir).filter((f) => !f.startsWith(".")); } catch { fail(`cannot read ${dir}`); }
  const keys = new Set(guideImageKeys());
  const byFile = new Map(files.map((f) => [f, f.endsWith(".png") ? f.slice(0, -4) : null]));

  const unmatched = files.filter((f) => { const k = byFile.get(f); return !k || !keys.has(k); });
  const matched = files.filter((f) => !unmatched.includes(f));
  const missing = [...keys].filter((k) => !files.includes(imagePath(k)));
  const bad: string[] = [];
  for (const f of matched) {
    const path = join(dir, f);
    const size = statSync(path).size;
    if (size > MAX_BYTES) bad.push(`${f}: ${(size / 1048576).toFixed(1)} MB is over the 5 MB limit`);
    else if (!readFileSync(path).subarray(0, 8).equals(PNG_MAGIC)) bad.push(`${f}: not a PNG`);
  }

  console.log(`Folder: ${dir}`);
  console.log(`Matched: ${matched.length}   Keys with no file yet: ${missing.length}   Unmatched files: ${unmatched.length}   Bad files: ${bad.length}`);
  for (const f of unmatched) console.log(`  unmatched (no such image key, or not .png): ${f}`);
  for (const b of bad) console.log(`  bad: ${b}`);
  for (const k of missing) console.log(`  no file yet: ${imagePath(k)}`);
  if (unmatched.length || bad.length) fail("fix the unmatched or bad files first; nothing was uploaded");

  if (!upload) { console.log("\nDRY RUN: nothing uploaded. Add --upload --confirm-production to upload."); return; }
  if (matched.length === 0) fail("no files to upload");

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) fail("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY must be set in the process environment");
  const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

  console.log(`\nProject: ${new URL(url).host}`);
  const { data: bucket, error: bErr } = await supabase.storage.getBucket(GUIDE_BUCKET);
  if (bErr || !bucket) fail(`bucket "${GUIDE_BUCKET}" does not exist: apply migration 231 first`);
  if (bucket.public !== false) fail(`bucket "${GUIDE_BUCKET}" is PUBLIC: refusing to upload client screenshots to it`);

  let done = 0;
  for (const f of matched) {
    const { error } = await supabase.storage.from(GUIDE_BUCKET).upload(f, readFileSync(join(dir, f)), { contentType: "image/png", upsert: true });
    if (error) { console.error(`  FAILED ${f}: ${error.message}`); process.exitCode = 1; } else { done++; console.log(`  uploaded ${f}`); }
  }
  console.log(`\nUploaded ${done} of ${matched.length}.`);
}

void main();
