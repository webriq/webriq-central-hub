// Minimal, dependency-free magic-byte signatures shared by the client-side pre-check
// (client-signature-check.ts, browser bundle — must stay dependency-free) and the server-side
// authoritative checker (verify-file.ts, which additionally uses the `file-type` package for
// precise binary-format disambiguation). Kept as one module so the two checks can't drift apart
// (task 273, Requirement C).
//
// This is heuristic corruption/mismatch/spoofing detection, NOT virus-signature scanning — it
// has no knowledge of known-malware signatures, only of executable/script binary formats and
// plausible-text-vs-binary structure.

export type SignatureMatch = { category: "image" | "pdf" | "zip" | "ole" | "rar" | "video"; label: string };

const KNOWN_SIGNATURES: { bytes: number[]; offset?: number; category: SignatureMatch["category"]; label: string }[] = [
  { bytes: [0xff, 0xd8, 0xff], category: "image", label: "JPEG" },
  { bytes: [0x89, 0x50, 0x4e, 0x47], category: "image", label: "PNG" },
  { bytes: [0x47, 0x49, 0x46, 0x38], category: "image", label: "GIF" },
  { bytes: [0x52, 0x49, 0x46, 0x46], category: "image", label: "WEBP (RIFF container)" },
  { bytes: [0x25, 0x50, 0x44, 0x46], category: "pdf", label: "PDF" },
  { bytes: [0x50, 0x4b, 0x03, 0x04], category: "zip", label: "ZIP/Office" },
  { bytes: [0x50, 0x4b, 0x05, 0x06], category: "zip", label: "ZIP (empty archive)" },
  { bytes: [0x50, 0x4b, 0x07, 0x08], category: "zip", label: "ZIP (spanned archive)" },
  { bytes: [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], category: "ole", label: "Legacy DOC/XLS (OLE)" },
  { bytes: [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07], category: "rar", label: "RAR" },
  // MP4/MOV (ISO base media format) — the "ftyp" box marker sits at byte offset 4, not 0; the
  // first 4 bytes are a big-endian box-size field that varies per file.
  { bytes: [0x66, 0x74, 0x79, 0x70], offset: 4, category: "video", label: "MP4/MOV" },
  // WebM/MKV — both are EBML-container profiles sharing this header.
  { bytes: [0x1a, 0x45, 0xdf, 0xa3], category: "video", label: "WebM/MKV" },
];

const DANGEROUS_SIGNATURES: { bytes: number[]; label: string }[] = [
  { bytes: [0x4d, 0x5a], label: "Windows executable (PE)" },
  { bytes: [0x7f, 0x45, 0x4c, 0x46], label: "Linux executable (ELF)" },
  { bytes: [0xfe, 0xed, 0xfa, 0xce], label: "macOS executable (Mach-O)" },
  { bytes: [0xfe, 0xed, 0xfa, 0xcf], label: "macOS executable (Mach-O)" },
  { bytes: [0xce, 0xfa, 0xed, 0xfe], label: "macOS executable (Mach-O)" },
  { bytes: [0xcf, 0xfa, 0xed, 0xfe], label: "macOS executable (Mach-O)" },
  { bytes: [0xca, 0xfe, 0xba, 0xbe], label: "macOS universal binary / Java class" },
];

// More than 1% NUL bytes in a sample isn't plausible for real UTF-8/ASCII text — used to catch
// a binary file disguised with a text extension (.txt, .md, .json, .html, .css, .js, .ts, .csv).
const TEXT_SAFE_MAX_NULL_RATIO = 0.01;

function bytesMatchAt(bytes: Uint8Array, sig: number[], offset: number): boolean {
  if (bytes.length < offset + sig.length) return false;
  for (let i = 0; i < sig.length; i++) if (bytes[offset + i] !== sig[i]) return false;
  return true;
}

export function detectDangerousSignature(bytes: Uint8Array): string | null {
  for (const sig of DANGEROUS_SIGNATURES) {
    if (bytesMatchAt(bytes, sig.bytes, 0)) return sig.label;
  }
  return null;
}

export function detectKnownSignature(bytes: Uint8Array, offsetZeroOnly = false): SignatureMatch | null {
  for (const sig of KNOWN_SIGNATURES) {
    if (offsetZeroOnly && sig.offset) continue;
    if (bytesMatchAt(bytes, sig.bytes, sig.offset ?? 0)) return { category: sig.category, label: sig.label };
  }
  return null;
}

export function looksLikeBinary(bytes: Uint8Array): boolean {
  if (bytes.length === 0) return false;
  let nulCount = 0;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 0x00) nulCount++;
  }
  return nulCount / bytes.length > TEXT_SAFE_MAX_NULL_RATIO;
}

// Task 669 — signatures for the customer-asset types the attachment checker never had to know
// (ICO, fonts, PSD, Figma, DOS-EPS). Kept separate from KNOWN_SIGNATURES so the attachment
// checks behave exactly as before; verify-file.ts only consults this table in customer-asset mode.
export type AssetSignatureCategory = "icon" | "font" | "psd" | "dos-eps" | "fig";
export type AssetSignatureMatch = { category: AssetSignatureCategory; label: string };

const ASSET_SIGNATURES: { bytes: number[]; offset?: number; category: AssetSignatureCategory; label: string }[] = [
  // ICO (00 00 01 00) and CUR (00 00 02 00) share the ICONDIR header; browsers and tools save either as .ico.
  { bytes: [0x00, 0x00, 0x01, 0x00], category: "icon", label: "ICO" },
  { bytes: [0x00, 0x00, 0x02, 0x00], category: "icon", label: "ICO/CUR" },
  { bytes: [0x00, 0x01, 0x00, 0x00], category: "font", label: "TrueType font" },
  { bytes: [0x74, 0x72, 0x75, 0x65], category: "font", label: "TrueType font (Apple)" },
  { bytes: [0x4f, 0x54, 0x54, 0x4f], category: "font", label: "OpenType font" },
  { bytes: [0x74, 0x74, 0x63, 0x66], category: "font", label: "Font collection (TTC/OTC)" },
  { bytes: [0x77, 0x4f, 0x46, 0x46], category: "font", label: "WOFF font" },
  { bytes: [0x77, 0x4f, 0x46, 0x32], category: "font", label: "WOFF2 font" },
  // EOT: the 0x504C magic number (little-endian "LP") sits at byte offset 34 of the header.
  { bytes: [0x4c, 0x50], offset: 34, category: "font", label: "EOT font" },
  { bytes: [0x38, 0x42, 0x50, 0x53], category: "psd", label: "Photoshop (PSD/PSB)" },
  // DOS EPS binary header (C5 D0 D3 C6); plain-text EPS starts with "%!PS" and is checked as text.
  { bytes: [0xc5, 0xd0, 0xd3, 0xc6], category: "dos-eps", label: "EPS (binary header)" },
  // Figma saves "fig-kiwi" / "fig-jam" containers (or a ZIP wrapping canvas.fig, which the ZIP signature covers).
  { bytes: [0x66, 0x69, 0x67, 0x2d], category: "fig", label: "Figma file" },
];

export function detectAssetSignature(bytes: Uint8Array, offsetZeroOnly = false): AssetSignatureMatch | null {
  for (const sig of ASSET_SIGNATURES) {
    if (offsetZeroOnly && sig.offset) continue;
    if (bytesMatchAt(bytes, sig.bytes, sig.offset ?? 0)) return { category: sig.category, label: sig.label };
  }
  return null;
}

// True when the sample opens with a PostScript header ("%!PS", "%!Adobe") — EPS and old AI files.
export function hasPostScriptHeader(bytes: Uint8Array): boolean {
  return bytesMatchAt(bytes, [0x25, 0x21], 0); // "%!"
}

// True when "%PDF-" appears in the first KB (Acrobat tolerates leading junk; Illustrator AI files are PDFs).
export function hasPdfHeaderNearStart(bytes: Uint8Array): boolean {
  const limit = Math.min(bytes.length, 1024) - 5;
  for (let i = 0; i <= limit; i++) {
    if (bytesMatchAt(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d], i)) return true;
  }
  return false;
}

// Task 669 round 2/3 — UTF-16 text with a BOM. A BOM alone proves nothing (a PE behind FF FE must not pass
// as .txt), and a byte-level NUL test is wrong for UTF-16 (every ASCII comma, digit and newline carries a
// NUL), so BOM'd files are judged on their decoded 16-bit code units instead: real text has (almost) no
// U+0000 units, no lone surrogates and no control units, whatever the script (Latin, CJK, Thai, Arabic,
// Cyrillic ...). A PE/ELF chunk is full of 0x0000 units, 0xFFFF units and C0/C1 controls.
export function hasUtf16Bom(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff));
}

export function looksLikeUtf16Text(bytes: Uint8Array): boolean {
  if (!hasUtf16Bom(bytes)) return false;
  const le = bytes[0] === 0xff;
  const units = (bytes.length - 2) >> 1;
  if (units === 0) return true;
  let zero = 0;
  let bad = 0; // C0/C1 controls (other than tab, LF, FF, CR) and the 0xFFFE/0xFFFF noncharacters
  let lowByteZero = 0; // units whose LOW byte (in the declared order) is 0: ASCII text in the other byte order looks like this
  let oppositePrintable = 0;
  const opposite = new Set<number>();
  let oppositeSpace = 0;
  for (let i = 0; i < units; i++) {
    const x = bytes[2 + 2 * i];
    const y = bytes[3 + 2 * i];
    const u = le ? x | (y << 8) : (x << 8) | y;
    if ((u & 0xff) === 0) {
      lowByteZero++;
      const h = u >> 8;
      if (h === 0x09 || h === 0x0a || h === 0x0d || (h >= 0x20 && h < 0x7f)) { oppositePrintable++; opposite.add(h); }
      if (h === 0x09 || h === 0x0a || h === 0x0d || h === 0x20) oppositeSpace++;
    }
    if (u === 0) { zero++; continue; }
    if (u === 0xfffe || u === 0xffff || (u < 0x20 && u !== 0x09 && u !== 0x0a && u !== 0x0c && u !== 0x0d) || (u >= 0x80 && u < 0xa0)) bad++;
    if (u >= 0xd800 && u <= 0xdbff) {
      if (i === units - 1) continue; // a pair cut off at the end of the sample
      const nx = bytes[4 + 2 * i];
      const ny = bytes[5 + 2 * i];
      const n = le ? nx | (ny << 8) : (nx << 8) | ny;
      if (n < 0xdc00 || n > 0xdfff) return false; // lone high surrogate
      i++; // consume the pair
    } else if (u >= 0xdc00 && u <= 0xdfff) {
      return false; // lone low surrogate
    }
  }
  if (zero / units >= 0.005 || bad / units >= 0.01) return false;
  // "Mixed byte order": ASCII text in the opposite order puts a zero in the low byte of (nearly) every unit
  // and printable ASCII in the high byte. Needs some variety (a file of one repeated ideograph such as U+4E00
  // is not a sentence in the wrong order) and word/line breaks: real ASCII text has spaces or newlines, a run of
  // U+xx00 ideographs (U+4E00, U+5000 ...) does not.
  if (lowByteZero / units >= 0.9 && oppositePrintable / units >= 0.9 && opposite.size >= 6 && oppositeSpace / units >= 0.05) return false;
  return true;
}

// Task 669 round 4 — a binary format hidden behind a UTF-16 BOM (BOM + JPEG/PNG/ZIP/PDF/OLE/font/...): the
// signature tables only look at offset 0, so also look at offset 2 (right after the BOM) and offset 3 (one
// byte shifted). Offset-bearing signatures (EOT, MP4) are skipped here: they would match real text by chance.
export function detectBinaryBehindBom(bytes: Uint8Array): SignatureMatch | AssetSignatureMatch | null {
  if (!hasUtf16Bom(bytes)) return null;
  for (const from of [2, 3]) {
    const rest = bytes.subarray(from);
    const hit = detectKnownSignature(rest, true) ?? detectAssetSignature(rest, true);
    if (hit) return hit;
  }
  return null;
}

// "%!PS" — the header of every PostScript/EPS file, including Photoshop's Binary-encoded EPS whose
// body is raw image bytes.
export function hasPsHeader(bytes: Uint8Array): boolean {
  return bytesMatchAt(bytes, [0x25, 0x21, 0x50, 0x53], 0);
}

// ICO files in the wild are often a PNG or BMP saved with an .ico name (favicons).
// A BMP is "BM" plus a DIB header whose size (uint32 LE at offset 14) is one of the six real header sizes, so
// "BM" followed by a program or random bytes is not mistaken for one.
const BMP_DIB_SIZES = new Set([12, 40, 52, 56, 108, 124]);
export function hasPngOrBmpHeader(bytes: Uint8Array): boolean {
  if (bytesMatchAt(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)) return true;
  if (!bytesMatchAt(bytes, [0x42, 0x4d], 0) || bytes.length < 18) return false;
  const dib = (bytes[14] | (bytes[15] << 8) | (bytes[16] << 16) | (bytes[17] << 24)) >>> 0;
  return BMP_DIB_SIZES.has(dib);
}
