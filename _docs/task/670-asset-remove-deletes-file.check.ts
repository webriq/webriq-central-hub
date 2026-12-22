// Task 670 — run: node_modules/.bin/tsx _docs/task/670-asset-remove-deletes-file.check.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { verifyUploadedObject } from "../../src/lib/uploads/attachment-storage";
import type { SupabaseClient } from "@supabase/supabase-js";
import { removeCustomerAssetObjectIfUnused, removeCustomerAssetObjectsIfUnused, isOwnCustomerAssetPath, isIssuedCustomerAssetPath, isProjectIdForAssetPath, isLegacyProjectSegment } from "../../src/lib/uploads/customer-asset-check";

let passed = 0;
async function ok(name: string, fn: () => void | Promise<void>) { await fn(); passed++; console.log(`ok - ${name}`); }

// Fake service client: customer_assets rows + a storage bucket; either side can be told to fail.
function fake(opts: { rows: string[]; objects: string[]; lookupFails?: boolean; removeFails?: boolean }) {
  const objects = new Set(opts.objects);
  const removeCalls: string[][] = [];
  const client = {
    from: (table: string) => {
      assert.equal(table, "customer_assets");
      return { select: () => ({ eq: (_c: string, v: string) => ({ limit: async () => (opts.lookupFails
        ? { data: null, error: { message: "boom" } }
        : { data: opts.rows.filter((r) => r === v).slice(0, 1).map(() => ({ id: "x" })), error: null }) }) }) };
    },
    storage: { from: (bucket: string) => { assert.equal(bucket, "customer-assets"); return { remove: async (paths: string[]) => {
      removeCalls.push(paths);
      if (opts.removeFails) return { data: null, error: { message: "storage down" } };
      paths.forEach((p) => objects.delete(p));
      return { data: [], error: null };
    } }; } },
  } as unknown as SupabaseClient;
  return { client, objects, removeCalls };
}
const quiet = async <T,>(fn: () => Promise<T>) => { const e = console.error; console.error = () => {}; try { return await fn(); } finally { console.error = e; } };

const P = "WRQ-CUST-AAAA1111/1700000000-logo.png";

(async () => {
  await ok("no row uses the path: the object is removed", async () => {
    const f = fake({ rows: [], objects: [P] });
    assert.equal(await removeCustomerAssetObjectIfUnused(f.client, P, "t"), true);
    assert.equal(f.objects.has(P), false);
  });
  await ok("another row still shares the path: the object stays, nothing removed", async () => {
    const f = fake({ rows: [P], objects: [P] });
    assert.equal(await removeCustomerAssetObjectIfUnused(f.client, P, "t"), false);
    assert.equal(f.objects.has(P), true);
    assert.equal(f.removeCalls.length, 0);
  });
  await ok("lookup error: can't tell, so the object stays", async () => {
    const f = fake({ rows: [], objects: [P], lookupFails: true });
    assert.equal(await quiet(() => removeCustomerAssetObjectIfUnused(f.client, P, "t")), false);
    assert.equal(f.objects.has(P), true);
    assert.equal(f.removeCalls.length, 0);
  });
  await ok("Storage error is logged, not thrown", async () => {
    const f = fake({ rows: [], objects: [P], removeFails: true });
    assert.equal(await quiet(() => removeCustomerAssetObjectIfUnused(f.client, P, "t")), false);
  });
  await ok("own-folder path guard", () => {
    const c = "WRQ-CUST-AAAA1111";
    assert.equal(isOwnCustomerAssetPath(c, `${c}/a.png`), true);
    assert.equal(isOwnCustomerAssetPath(c, `${c}/sub/a.png`), true);
    for (const bad of ["WRQ-CUST-BBBB2222/a.png", `${c}/../WRQ-CUST-BBBB2222/a.png`, `${c}/./a.png`, `${c}//a.png`, `${c}`, `${c}/`, "", undefined, null, 5]) {
      assert.equal(isOwnCustomerAssetPath(c, bad), false, String(bad));
    }
    assert.equal(isOwnCustomerAssetPath(c, "WRQ-CUST-AAAA11112/a.png"), false); // prefix of another id
  });

  await ok("refuse() shape guard: only paths buildCustomerAssetPath issues; legacy/other shapes are never removed", () => {
    const c = "WRQ-CUST-AAAA1111";
    const u = "123e4567-e89b-12d3-a456-426614174000";
    assert.equal(isIssuedCustomerAssetPath(c, `${c}/1700000000000_logo.png`), true);
    assert.equal(isIssuedCustomerAssetPath(c, `${c}/${u}/1700000000000_my_file-1.v2.pdf`), true);
    for (const bad of [`${c}/PRJ-1234/1700000000000_a.png`, `${c}/WebsiteDesign/1700000000_a.png`, `${c}/a.png`, `${c}/abc_a.png`, `${c}/${u}/x/1700000000_a.png`,
      `${c}/1700000000_a b.png`, `${c}/1700000000_`, `WRQ-CUST-BBBB2222/1700000000_a.png`, `${c}/../1700000000_a.png`, `${c}/1700000000_a.png/`, `${c}/${u}x/1700000000_a.png`, 7, undefined]) {
      assert.equal(isIssuedCustomerAssetPath(c, bad), false, String(bad));
    }
  });

  await ok("read-back failure is marked transient (signed URL error and failed ranged read); a content refusal is not", async () => {
    const mk = (signFails: boolean) => ({ storage: { from: () => ({
      createSignedUrl: async () => (signFails ? { data: null, error: { message: "x" } } : { data: { signedUrl: "http://127.0.0.1:1/never" }, error: null }),
      remove: async () => ({ data: [], error: null }),
    }) } }) as unknown as SupabaseClient;
    for (const signFails of [true, false]) {
      const r = await verifyUploadedObject(mk(signFails), "c/1_a.png", "a.png", "customer-assets", { customerAsset: { mimeType: "image/png" } });
      assert.deepEqual(r, { ok: false, reason: "Uploaded file could not be read back for verification.", transient: true });
    }
  });
  await ok("folder delete helper: own-folder guard, legacy shapes removed, other customer's path and traversal kept, duplicates once, shared path kept", async () => {
    const c = "WRQ-CUST-AAAA1111";
    const paths = [`${c}/1_a.png`, `${c}/1_a.png`, `${c}/PRJ-9/2_b.png`, `${c}/3_shared.png`, "WRQ-CUST-BBBB2222/4_x.png", `${c}/../WRQ-CUST-BBBB2222/5_y.png`, null, undefined];
    const f = fake({ rows: [`${c}/3_shared.png`], objects: paths.filter((p): p is string => !!p) });
    assert.equal(await removeCustomerAssetObjectsIfUnused(f.client, c, paths, "t"), 2);
    assert.deepEqual(f.removeCalls.flat().sort(), [`${c}/1_a.png`, `${c}/PRJ-9/2_b.png`]);
    assert.equal(f.objects.has("WRQ-CUST-BBBB2222/4_x.png"), true);
  });
  await ok("project id for a path must be a uuid", () => {
    assert.equal(isProjectIdForAssetPath("123e4567-e89b-12d3-a456-426614174000"), true);
    for (const bad of ["../WRQ-CUST-BBBB2222", "PRJ-1234", "", "123e4567-e89b-12d3-a456-42661417400", "123e4567-e89b-12d3-a456-426614174000/..", 5, null, undefined]) assert.equal(isProjectIdForAssetPath(bad), false, String(bad));
    // the traversal the sign route used to allow is also refused by the register-side folder guard
    assert.equal(isOwnCustomerAssetPath("WRQ-CUST-AAAA1111", "WRQ-CUST-AAAA1111/../WRQ-CUST-BBBB2222/1_x.png"), false);
  });
  await ok("legacy multipart route: uuid or one safe segment (display id) gives the nested path, none gives flat, traversal/dots/slashes/over-long are refused; sign stays uuid-only", () => {
    const c = "WRQ-CUST-AAAA1111", u = "123e4567-e89b-12d3-a456-426614174000";
    // customer-asset-storage imports the service client (needs env), so mirror buildCustomerAssetPath and pin its source shape.
    const storageSrc = readFileSync("src/lib/uploads/customer-asset-storage.ts", "utf8");
    assert.ok(storageSrc.includes("`${customerId}/${projectId}/${timestamp}_${safeFilename}`") && storageSrc.includes("`${customerId}/${timestamp}_${safeFilename}`"));
    const path = (projectId: string | null) => (projectId ? `${c}/${projectId}/1700000000000_a_b.png` : `${c}/1700000000000_a_b.png`);
    for (const [pid, re] of [["PRJ-1234", /^WRQ-CUST-AAAA1111\/PRJ-1234\/\d+_a_b\.png$/], [u, new RegExp(`^${c}/${u}/\\d+_a_b\\.png$`)], [null, /^WRQ-CUST-AAAA1111\/\d+_a_b\.png$/]] as const) {
      if (pid) assert.equal(isLegacyProjectSegment(pid), true, pid);
      assert.match(path(pid), re);
      assert.equal(isOwnCustomerAssetPath(c, path(pid)), true);
    }
    for (const bad of ["../X", "a/b", "a.b", "..", ".", "a".repeat(65), "a b", "a\\b", "", 5, null]) assert.equal(isLegacyProjectSegment(bad), false, String(bad));
    assert.equal(isLegacyProjectSegment("a".repeat(64)), true);
    assert.equal(isProjectIdForAssetPath("PRJ-1234"), false, "the sign route's validator is still uuid-only");
    const legacy = readFileSync("src/app/api/customers/[customerId]/assets/upload/route.ts", "utf8");
    assert.match(legacy, /projectId && !isLegacyProjectSegment\(projectId\)\) \{\s*return NextResponse\.json\(\{ error: "Invalid project_id" \}, \{ status: 400 \}\)/);
  });
  await ok("round 3 wiring: register 503 on transient, own-path check on register, folder delete cleanup, sign/legacy project_id guard, drive queue", () => {
    const rt = readFileSync("src/app/api/customers/[customerId]/assets/route.ts", "utf8");
    const post = rt.slice(rt.indexOf("export async function POST"), rt.indexOf("export async function DELETE"));
    assert.match(post, /if \(check\.transient\) \{[\s\S]*?status: 503/);
    assert.match(post, /type === "file" && !isOwnCustomerAssetPath\(customerId, file_path\)\) \{\s*return NextResponse\.json\(\{ error: "Invalid file path" \}/);
    const folder = readFileSync("src/app/api/customers/[customerId]/assets/folders/[folderId]/route.ts", "utf8");
    const fdel = folder.slice(folder.indexOf("export async function DELETE"));
    const rowsDeleted = fdel.indexOf('.in("folder_id", subtreeFolderIds)');
    const cleanup = fdel.indexOf("\n    await removeCustomerAssetObjectsIfUnused(adminClient, customerId, subtreeFilePaths");
    assert.ok(rowsDeleted > 0 && cleanup > rowsDeleted, "cleanup after the asset rows are deleted");
    assert.ok(fdel.indexOf("const subtreeFilePaths = subtreeAssets.map") < rowsDeleted, "paths collected before the delete");
    assert.match(readFileSync("src/lib/uploads/customer-asset-folder-tree.ts", "utf8"), /select\("id, file_path, allowed_roles, allowed_user_ids"\)\s*\.in\("folder_id"/);
    for (const p of ["src/app/api/customers/[customerId]/assets/upload/sign/route.ts"]) {
      assert.match(readFileSync(p, "utf8"), /projectId && !isProjectIdForAssetPath\(projectId\)\) \{\s*return NextResponse\.json\(\{ error: "Invalid project_id" \}, \{ status: 400 \}\)/, p);
    }
    const drive = readFileSync("src/app/(hub)/drive/_drive-upload.ts", "utf8");
    assert.match(drive, /signRes\.status === 400 \? new UploadRefusedError\(message\)/);
    assert.equal((drive.match(/UploadRefusedError\(/g) ?? []).length, 1, "only the sign step is a refusal; register errors stay retryable");
  });

  // Wiring: the route handlers import next/server and the session client, so they are checked as source.
  const route = readFileSync("src/app/api/customers/[customerId]/assets/route.ts", "utf8");
  const del = route.slice(route.indexOf("export async function DELETE"));
  const post = route.slice(route.indexOf("export async function POST"), route.indexOf("export async function DELETE"));
  await ok("DELETE removes the asset's own file after the row delete, through the shared-path helper, adminClient only", () => {
    assert.match(del, /select\("id, file_path, allowed_roles, allowed_user_ids"\)/);
    const rowDelete = del.indexOf(".delete()");
    const cleanup = del.indexOf("removeCustomerAssetObjectIfUnused(adminClient, existing.file_path");
    assert.ok(rowDelete > 0 && cleanup > rowDelete, "cleanup comes after the row delete");
    assert.ok(del.indexOf("return new NextResponse(null, { status: 204 })") > cleanup);
    assert.doesNotMatch(del, /storage\.from\(/, "no direct unchecked Storage removes left in DELETE");
    assert.match(del, /pairedSpec\.file_path/);
    assert.match(del, /if \(isOwnCustomerAssetPath\(customerId, existing\.file_path\)\) \{\s*await removeCustomerAssetObjectIfUnused\(adminClient, existing\.file_path/, "DELETE stays inside the customer's own folder");
    assert.match(del, /isOwnCustomerAssetPath\(customerId, pairedSpec\?\.file_path\)/);
  });
  await ok("POST: every 400 before the content check goes through refuse(), which only touches an own-folder path", () => {
    assert.match(post, /isIssuedCustomerAssetPath\(customerId, file_path\)/);
    assert.doesNotMatch(post.slice(post.indexOf("const refuse"), post.indexOf("if (!type")), /isOwnCustomerAssetPath\(customerId, file_path\)/, "refuse uses the strict shape, not the folder check");
    for (const msg of ["type and label are required", "Invalid asset type", "At least one field is required for credential assets", "value is required for link assets", "file_path and file_name are required for file assets"]) {
      assert.match(post, new RegExp(`return refuse\\("${msg}"\\)`), msg);
    }
    assert.match(post, /return NextResponse\.json\(\{ error: "Invalid file path" \}/, "outside-folder path is refused without any removal");
    const refuseFn = post.slice(post.indexOf("const refuse"), post.indexOf("if (!type"));
    assert.match(refuseFn, /removeCustomerAssetObjectIfUnused\(adminClient/);
  });
  const q = readFileSync("src/app/(hub)/projects/[classification]/[projectId]/onboarding-workspace/_upload-queue.tsx", "utf8");
  await ok("upload queue: refusals offer Dismiss, network/server errors keep Retry", () => {
    assert.match(q, /class UploadRefusedError extends Error/);
    assert.match(q, /new UploadRefusedError\(`\$\{file\.name\} was refused/);
    assert.match(q, /refused: err instanceof UploadRefusedError/);
    assert.match(q, /item\.status === "error" && item\.refused && \([\s\S]*?onDismiss\(item\.id\)[\s\S]*?Dismiss/);
    assert.match(q, /item\.status === "error" && !item\.refused && \([\s\S]*?onRetry\(item\.id\)[\s\S]*?Retry/);
    for (const f of ["src/app/(hub)/projects/_shared/_use-customer-assets.ts", "src/app/(hub)/projects/[classification]/[projectId]/onboarding-workspace/_onboarding-wizard-v2.tsx"]) {
      assert.match(readFileSync(f, "utf8"), /assetRes\.status === 400 \? new UploadRefusedError/, f);
    }
  });
  console.log(`\n${passed} checks passed`);
})().catch((e) => { console.error(e); process.exit(1); });
