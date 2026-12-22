// Task 669 — the extra extension rules the customer-asset content check needs on top of the
// attachment table (attachment-types.ts). Kept separate on purpose: EXTENSION_INFO is shared with
// StackShift attachments, task/ticket attachments and the email layer, and svg/xml/ico/fonts/design
// files must NOT become attachment types as a side effect.

import { EXTENSION_INFO, extensionOf, type ExtensionInfo } from "./attachment-types";
import { FONT_EXTENSION_MIME } from "./font-types";
import { DESIGN_EXTENSION_MIME } from "./design-file-types";

const EXTRA: Record<string, ExtensionInfo> = {
  // SVG/XML are text: the text check applies (no NUL-heavy binaries, no disguised known formats).
  svg: { category: "text", mime: "image/svg+xml", label: "SVG" },
  xml: { category: "text", mime: "application/xml", label: "XML" },
  ico: { category: "icon", mime: "image/x-icon", label: "ICO" },
  ttf: { category: "font", mime: FONT_EXTENSION_MIME.ttf, label: "TTF" },
  otf: { category: "font", mime: FONT_EXTENSION_MIME.otf, label: "OTF" },
  woff: { category: "font", mime: FONT_EXTENSION_MIME.woff, label: "WOFF" },
  woff2: { category: "font", mime: FONT_EXTENSION_MIME.woff2, label: "WOFF2" },
  eot: { category: "font", mime: FONT_EXTENSION_MIME.eot, label: "EOT" },
  ttc: { category: "font", mime: FONT_EXTENSION_MIME.ttc, label: "TTC" },
  otc: { category: "font", mime: FONT_EXTENSION_MIME.otc, label: "OTC" },
  eps: { category: "eps", mime: DESIGN_EXTENSION_MIME.eps, label: "EPS" },
  psd: { category: "psd", mime: DESIGN_EXTENSION_MIME.psd, label: "PSD" },
  ai: { category: "ai", mime: DESIGN_EXTENSION_MIME.ai, label: "AI" },
  fig: { category: "fig", mime: DESIGN_EXTENSION_MIME.fig, label: "FIG" },
};

export const CUSTOMER_ASSET_EXTRA_EXTENSIONS: readonly string[] = Object.keys(EXTRA);

export function customerAssetExtensionInfoFor(filename: string): ExtensionInfo | null {
  const ext = extensionOf(filename);
  if (Object.prototype.hasOwnProperty.call(EXTRA, ext)) return EXTRA[ext];
  if (Object.prototype.hasOwnProperty.call(EXTENSION_INFO, ext)) return EXTENSION_INFO[ext];
  return null;
}

// "an ICO file", "a PDF file": acronyms take the article of their spoken first letter (message wording only).
const A_LABELS = new Set(["FIG", "RAR", "MOV", "WEBP", "WEBM", "WOFF", "WOFF2"]);
export function describeAssetFile(label: string): string {
  return `${/^[AEFHILMNORSX]/.test(label) && !A_LABELS.has(label) ? "an" : "a"} ${label} file`;
}
