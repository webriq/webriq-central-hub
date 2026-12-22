import { fileTypeFromBuffer } from "file-type";
import { extensionInfoFor, isHardBlockedFilename, type AttachmentCategory } from "@/config/attachment-types";
import { customerAssetExtensionInfoFor, describeAssetFile } from "@/config/customer-asset-types";
import {
  detectAssetSignature,
  detectBinaryBehindBom,
  detectDangerousSignature,
  detectKnownSignature,
  hasPdfHeaderNearStart,
  hasPostScriptHeader,
  hasPngOrBmpHeader,
  hasPsHeader,
  hasUtf16Bom,
  looksLikeBinary,
  looksLikeUtf16Text,
} from "./magic-bytes";

// Server-side authoritative attachment checker (task 273, Requirement C). This is HEURISTIC
// corruption/mismatch/spoofing detection, NOT virus-signature scanning — it does not check
// against known-malware signatures and is not a substitute for a real AV product. It catches:
//   1. A file renamed to disguise its real type (e.g. payload.exe -> payload.txt), regardless of
//      the claimed extension or the client-supplied MIME type.
//   2. A structurally corrupted or truncated binary file (image/PDF/Office/ZIP/RAR) whose bytes
//      don't match any real signature for its claimed category.
//   3. The explicit executable/script-runtime hard-block list.
// Must run server-side — a client-only check (client-signature-check.ts) is a UX nicety and is
// trivially bypassed by a direct API call.

// `transient`: the check couldn't run (the stored file couldn't be read back), so nothing is known about the file itself — callers answer 5xx so a client may retry.
export type VerifyFileResult = { ok: true } | { ok: false; reason: string; transient?: boolean };

// Task 669 — customer-asset mode. Same checker, wider extension table (svg/xml/ico/fonts/eps/psd/
// ai/fig, see config/customer-asset-types.ts) and one extra rule: an extension the table doesn't
// know is NOT "Unsupported" (the customer-asset allow list is MIME-based, so e.g. notes.log as
// text/plain was always accepted) — it gets the program check, plus the text check when the
// declared MIME is text. Attachment callers pass no options and behave exactly as before.
export type VerifyFileOptions = { customerAsset?: { mimeType?: string | null } };

function isTextMime(mime: string | null | undefined): boolean {
  const base = (mime ?? "").split(";")[0].trim().toLowerCase();
  return base.startsWith("text/") || base === "application/json" || base === "application/xml" || base === "application/javascript";
}

function corrupted(label: string): VerifyFileResult {
  return { ok: false, reason: `File appears corrupted — its contents don't match a valid ${label} file.` };
}

// Binary categories with a real, checkable magic-byte signature. Plain "text" category files
// (TXT/MD/CSV/JSON/HTML/CSS/JS/TS) have no fixed signature — they're checked differently below.
const BINARY_CATEGORIES: ReadonlySet<AttachmentCategory> = new Set(["image", "pdf", "word", "excel", "powerpoint", "zip", "rar", "video"]);

// file-type's detected mime -> the AttachmentCategory bucket(s) it satisfies. DOCX/XLSX are ZIP
// containers file-type usually disambiguates by inspecting internal content; legacy DOC/XLS share
// one OLE compound-file signature file-type can't always split further — both map to either
// "word" or "excel" so a genuine legacy file isn't falsely rejected for imprecise disambiguation.
const DETECTED_MIME_CATEGORIES: Record<string, AttachmentCategory[]> = {
  "image/jpeg": ["image"],
  "image/png": ["image"],
  "image/gif": ["image"],
  "image/webp": ["image"],
  "application/pdf": ["pdf"],
  "application/msword": ["word", "excel", "powerpoint"],
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ["word"],
  "application/vnd.ms-excel": ["word", "excel", "powerpoint"],
  "application/vnd.ms-powerpoint": ["powerpoint"],
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": ["powerpoint"],
  "application/vnd.openxmlformats-officedocument.presentationml.slideshow": ["powerpoint"],
  "application/vnd.oasis.opendocument.presentation": ["powerpoint"],
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ["excel"],
  "application/zip": ["zip", "word", "excel", "powerpoint"],
  "application/x-cfb": ["word", "excel", "powerpoint"],
  "application/vnd.rar": ["rar"],
  "application/x-rar-compressed": ["rar"],
  "video/mp4": ["video"],
  "video/quicktime": ["video"],
  "video/webm": ["video"],
  "video/x-matroska": ["video"],
};

const OFFICE_CATEGORIES: ReadonlySet<AttachmentCategory> = new Set(["word", "excel", "powerpoint"]);

const SAMPLE_BYTES = 4096;

export async function verifyFile(buffer: Buffer, filename: string, options?: VerifyFileOptions): Promise<VerifyFileResult> {
  if (isHardBlockedFilename(filename)) {
    return { ok: false, reason: "This file type isn't allowed." };
  }

  const asset = options?.customerAsset;
  let info = asset ? customerAssetExtensionInfoFor(filename) : extensionInfoFor(filename);
  if (!info && asset && isTextMime(asset.mimeType)) {
    info = { category: "text", mime: asset.mimeType ?? "text/plain", label: "text" };
  }
  if (!info && !asset) {
    return { ok: false, reason: "Unsupported file type." };
  }

  const sample = buffer.subarray(0, Math.min(SAMPLE_BYTES, buffer.length));
  // customer-asset mode picks a/an by the spoken label ("an ICO file"); attachment wording stays as it was
  const what = info ? (asset ? describeAssetFile(info.label) : `a ${info.label} file`) : "a file of the declared type";

  // A UTF-16 BOM must not hide a program: look behind it too, at offset 2 and at 3 (a program shifted by one byte).
  const dangerous = detectDangerousSignature(sample) ?? (asset && hasUtf16Bom(sample) ? detectDangerousSignature(sample.subarray(2)) ?? detectDangerousSignature(sample.subarray(3)) : null);
  if (dangerous) {
    return { ok: false, reason: `File appears to be an executable (${dangerous}), not ${what}.` };
  }

  // Customer asset with an extension and MIME the table has no rule for: the program check above is all there is.
  if (!info) return { ok: true };

  if (asset) {
    const category = info.category;
    if (category === "icon" && hasPngOrBmpHeader(sample)) return { ok: true }; // favicons are often a PNG/BMP named .ico
    if (category === "icon" || category === "font" || category === "psd") {
      return detectAssetSignature(sample)?.category === category ? { ok: true } : corrupted(info.label);
    }
    if (category === "fig") {
      // Real .fig files are a "fig-kiwi"/"fig-jam" container, or (newer exports) a ZIP wrapping canvas.fig.
      const zip = detectKnownSignature(sample)?.category === "zip";
      return detectAssetSignature(sample)?.category === "fig" || zip ? { ok: true } : corrupted(info.label);
    }
    if (category === "ai") {
      // Illustrator saves PDF-compatible files; pre-CS ones are PostScript.
      const ok = hasPdfHeaderNearStart(sample) || hasPostScriptHeader(sample) || detectAssetSignature(sample)?.category === "dos-eps";
      return ok ? { ok: true } : corrupted(info.label);
    }
    if (category === "eps" && detectAssetSignature(sample)?.category === "dos-eps") return { ok: true };
    // eps otherwise falls through to the text check below (PostScript is text).
  }

  if (BINARY_CATEGORIES.has(info.category)) {
    const detected = await fileTypeFromBuffer(buffer).catch(() => undefined);
    if (!detected) {
      // A quick fallback via the shared signature table for formats file-type didn't resolve
      // (e.g. a minimal/edge-case ZIP) before concluding the file is corrupted.
      const known = detectKnownSignature(sample);
      const fallbackOk =
        known &&
        ((known.category === "zip" && (info.category === "zip" || OFFICE_CATEGORIES.has(info.category))) ||
          (known.category === "ole" && OFFICE_CATEGORIES.has(info.category)) ||
          known.category === info.category);
      if (!fallbackOk) {
        return { ok: false, reason: `File appears corrupted — its contents don't match a valid ${info.label} file.` };
      }
      return { ok: true };
    }
    const allowedCategories = DETECTED_MIME_CATEGORIES[detected.mime] ?? [];
    if (!allowedCategories.includes(info.category)) {
      return {
        ok: false,
        reason: `File extension claims ${info.label} but its contents look like a different file type. It may be corrupted or mislabeled.`,
      };
    }
    return { ok: true };
  }

  // Plain-text category (TXT/MD/CSV/JSON/HTML/CSS/JS/TS) — no fixed signature exists, so the
  // check is: does this look like plausible text, and does it NOT match any known binary
  // signature (catches e.g. a renamed image/archive/legacy-office file, not just executables).
  const bom = asset && hasUtf16Bom(sample);
  // behind a UTF-16 BOM the signature tables (offset 0 only) would be shifted past a JPEG/PNG/ZIP/PDF disguise
  const knownBinary = detectKnownSignature(sample) ?? (asset ? detectAssetSignature(sample) : null) ?? (bom ? detectBinaryBehindBom(sample) : null);
  if (knownBinary) {
    return {
      ok: false,
      reason: `File extension claims a text format (${info.label}) but its contents look like ${knownBinary.label}. It may be corrupted or mislabeled.`,
    };
  }
  if (bom) {
    // A UTF-16 BOM'd file is text ONLY if its decoded code units look like text; the byte-level NUL test never
    // runs on it (every ASCII character in UTF-16 carries a NUL, and random binary passes that test).
    if (!looksLikeUtf16Text(sample)) {
      return { ok: false, reason: "File doesn't look like a valid text file — it may be corrupted or mislabeled." };
    }
    return { ok: true };
  }
  // Photoshop's Binary-encoded EPS is "%!PS" followed by raw image bytes: no NUL test for it (the program and
  // known-binary checks above still ran).
  const psEps = asset && info.category === "eps" && hasPsHeader(sample);
  if (!psEps && looksLikeBinary(sample)) {
    return { ok: false, reason: "File doesn't look like a valid text file — it may be corrupted or mislabeled." };
  }

  return { ok: true };
}
