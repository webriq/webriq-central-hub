// Task 544 — regenerates the PWA icons in public/icons/ from scripts/assets/pwa-logomark.png.
// Run: node scripts/generate-pwa-icons.mjs
// `sharp` is not a direct dependency (it ships as Next's optional dep), so it is resolved
// through Next's own module path; no new package is added.
import { createRequire } from "node:module";
import { realpathSync } from "node:fs";
import path from "node:path";

const nextDir = realpathSync(path.resolve("node_modules/next"));
const sharp = createRequire(path.join(nextDir, "package.json"))("sharp");

const OUT = "public/icons";
const SRC = "scripts/assets/pwa-logomark.png";
const BG = "#0F172A";

const mark = (size) => sharp(SRC).resize(size, size, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();

// Mark centred on a solid square (no transparency); `scale` is the mark's share of the square.
async function onSolid(size, scale, file) {
  const inner = Math.round(size * scale);
  await sharp({ create: { width: size, height: size, channels: 3, background: BG } })
    .composite([{ input: await mark(inner), gravity: "centre" }])
    .flatten({ background: BG })
    .png()
    .toFile(`${OUT}/${file}`);
}

await sharp(await mark(192)).toFile(`${OUT}/icon-192.png`);
await sharp(await mark(512)).toFile(`${OUT}/icon-512.png`);
await onSolid(512, 0.8, "icon-maskable-512.png");
await onSolid(180, 0.84, "apple-touch-icon.png");
console.log("icons written to", OUT);

// No badge-72.png: the glossy mark has no clean one-colour "W" silhouette (task 544), so push
// notifications set no `badge`.
