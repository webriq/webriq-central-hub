// Task 559 — pure check for channelPostAllowed. Run: npx tsx _docs/task/559-channel-guard.check.ts
import { channelPostAllowed, type ChannelDeps } from "../../src/lib/test-recipients";

const mk = (o: Partial<ChannelDeps> = {}): ChannelDeps => ({
  flagsApplied: async () => true,
  projectIsTest: async (id) => id === "test-p",
  projectIdForExternal: async (e) => (e === "ext-test" ? "test-p" : e === "ext-real" ? "real-p" : null),
  customerIsTest: async (c) => c === "WRQ-CLIENT-TEST",
  ...o,
});
const boom = async () => { throw new Error("db down"); };
console.error = () => {};
let fail = 0;
async function t(name: string, got: Promise<boolean>, want: boolean) {
  const ok = (await got) === want;
  if (!ok) fail++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
}
(async () => {
  await t("test project → no post", channelPostAllowed({ projectId: "test-p" }, mk()), false);
  await t("real project → post", channelPostAllowed({ projectId: "real-p" }, mk()), true);
  await t("no target → post", channelPostAllowed({}, mk()), true);
  await t("181 not applied → post", channelPostAllowed({ projectId: "test-p" }, mk({ flagsApplied: async () => false })), true);
  await t("project lookup error → no post", channelPostAllowed({ projectId: "real-p" }, mk({ projectIsTest: boom })), false);
  await t("flag probe error → no post", channelPostAllowed({ projectId: "real-p" }, mk({ flagsApplied: boom })), false);
  await t("external test → no post", channelPostAllowed({ externalProjectId: "ext-test" }, mk()), false);
  await t("external real → post", channelPostAllowed({ externalProjectId: "ext-real" }, mk()), true);
  await t("external unresolved → post", channelPostAllowed({ externalProjectId: "zzz" }, mk()), true);
  await t("external lookup error → no post", channelPostAllowed({ externalProjectId: "ext-real" }, mk({ projectIdForExternal: boom })), false);
  await t("test customer → no post", channelPostAllowed({ customerId: "WRQ-CLIENT-TEST" }, mk()), false);
  await t("real customer → post", channelPostAllowed({ customerId: "WRQ-CLIENT-1" }, mk()), true);
  await t("customer lookup error → no post", channelPostAllowed({ customerId: "x" }, mk({ customerIsTest: boom })), false);
  // Wiring: every customer-naming channel post passes its customerId to the guard.
  const fs = await import("node:fs");
  for (const f of ["src/lib/ai/classify.ts", "src/app/api/execution/route.ts"]) {
    const ok = /\{ customerId \}/.test(fs.readFileSync(f, "utf8").split("sendCliqNotification(").slice(1).join(""));
    if (!ok) fail++;
    console.log(`${ok ? "ok  " : "FAIL"} wiring ${f}`);
  }
  process.exit(fail ? 1 : 0);
})();
