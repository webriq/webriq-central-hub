// Task 669 — files a browser could run or render as a page must never open inline from a signed
// URL: the file-url routes force `Content-Disposition: attachment` for them (Supabase's signed-URL
// `download` option). Images (incl. SVG through <img>, which cannot run script) and PDF stay inline.
// Isomorphic on purpose (no server imports): the preview components use it too.

const DOWNLOAD_ONLY_EXTENSIONS: ReadonlySet<string> = new Set([
  "html", "htm", "xhtml", "shtml", "mhtml", "mht", "svg", "svgz", "xml", "xsl", "xslt",
  "js", "mjs", "cjs", "ts", "tsx", "jsx", "zip", "rar", "swf",
]);

const DOWNLOAD_ONLY_MIME: ReadonlySet<string> = new Set([
  "text/html", "application/xhtml+xml", "image/svg+xml", "application/xml", "text/xml",
  "text/javascript", "application/javascript", "video/mp2t", "multipart/related",
  "application/zip", "application/x-zip-compressed", "application/vnd.rar", "application/x-rar-compressed",
]);

export function mustDownloadFile(filename: string | null | undefined, mime?: string | null): boolean {
  const name = (filename ?? "").toLowerCase();
  const dot = name.lastIndexOf(".");
  if (dot >= 0 && DOWNLOAD_ONLY_EXTENSIONS.has(name.slice(dot + 1))) return true;
  const base = (mime ?? "").split(";")[0].trim().toLowerCase();
  return DOWNLOAD_ONLY_MIME.has(base);
}
