// Lightweight client-side pre-check (task 273, Requirement C) — reads only the first 64 bytes of
// a staged file via File.slice() for instant dropzone rejection feedback before the network
// round-trip. Deliberately dependency-free (no `file-type` import here — that package is
// server-only, used by the authoritative check in verify-file.ts) and reuses the same
// magic-bytes.ts signature table as the server so the two checks can't drift apart. This is a UX
// nicety only; the server-side check in verify-file.ts is the actual security control and cannot
// be bypassed by skipping this one.

import { extensionInfoFor, isHardBlockedFilename, MAX_FILE_SIZE, MAX_SIZE_LABEL } from "@/config/attachment-types";
import { customerAssetExtensionInfoFor, describeAssetFile } from "@/config/customer-asset-types";
import { detectBinaryBehindBom, detectDangerousSignature, hasPsHeader, hasUtf16Bom, looksLikeBinary, looksLikeUtf16Text } from "./magic-bytes";

export type ClientCheckResult = { ok: true } | { ok: false; reason: string };

const SAMPLE_BYTES = 64;

export async function clientPreCheckFile(file: File): Promise<ClientCheckResult> {
  const info = extensionInfoFor(file.name);
  if (!info) {
    return { ok: false, reason: `${file.type || "This file type"} isn't supported.` };
  }
  if (isHardBlockedFilename(file.name)) {
    return { ok: false, reason: "This file type isn't allowed." };
  }
  if (file.size > MAX_FILE_SIZE) {
    return { ok: false, reason: `Exceeds the ${MAX_SIZE_LABEL} limit.` };
  }

  const sample = new Uint8Array(await file.slice(0, SAMPLE_BYTES).arrayBuffer());

  const dangerous = detectDangerousSignature(sample);
  if (dangerous) {
    return { ok: false, reason: `File appears to be an executable (${dangerous}), not a ${info.label} file.` };
  }

  if (info.category === "text" && looksLikeBinary(sample)) {
    return { ok: false, reason: "File doesn't look like a valid text file — it may be corrupted or mislabeled." };
  }

  return { ok: true };
}

// Task 669 — the customer-asset variant of the pre-check: same program / NUL-heavy-text tests, but it
// never says "unsupported" (the allow list is MIME-based and enforced by the sign route) and it knows
// svg/xml/fonts/design files. Saves the upload of up to 200 MB that the register step would refuse
// anyway; the authoritative check stays server-side (verify-file.ts, customer-asset mode).
export async function clientPreCheckCustomerAsset(file: File): Promise<ClientCheckResult> {
  if (isHardBlockedFilename(file.name)) {
    return { ok: false, reason: "This file type isn't allowed." };
  }
  const info = customerAssetExtensionInfoFor(file.name);
  let sample = new Uint8Array(await file.slice(0, SAMPLE_BYTES).arrayBuffer());
  // A UTF-16 BOM'd file is judged on its decoded code units, which needs the same 4 KB the server reads.
  if (hasUtf16Bom(sample) && file.size > SAMPLE_BYTES) sample = new Uint8Array(await file.slice(0, 4096).arrayBuffer());

  const dangerous = detectDangerousSignature(sample) ?? (hasUtf16Bom(sample) ? detectDangerousSignature(sample.subarray(2)) ?? detectDangerousSignature(sample.subarray(3)) : null);
  if (dangerous) {
    return { ok: false, reason: `File appears to be an executable (${dangerous}), not ${info ? describeAssetFile(info.label) : "a file of the declared type"}.` };
  }
  const textLike = info?.category === "text" || (info?.category === "eps" && !hasPsHeader(sample));
  if (textLike && hasUtf16Bom(sample)) {
    // same rule as the server: BOM'd text must decode as text, and no binary format may hide behind the BOM
    const behind = detectBinaryBehindBom(sample);
    if (behind || !looksLikeUtf16Text(sample)) {
      return { ok: false, reason: "File doesn't look like a valid text file — it may be corrupted or mislabeled." };
    }
  } else if (textLike && looksLikeBinary(sample)) {
    return { ok: false, reason: "File doesn't look like a valid text file — it may be corrupted or mislabeled." };
  }
  return { ok: true };
}
