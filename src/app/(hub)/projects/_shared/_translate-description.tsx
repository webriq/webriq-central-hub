"use client";

import { useState, type ReactNode } from "react";
import DOMPurify from "dompurify";
import { Check, Copy, Languages, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

// Task 509 — "Translate to English" for a task/ticket Description. Wraps the DescriptionField:
// a small toolbar above it, and (once translated) a read-only, sanitised view of the translation
// in place of the editor with a way back to the original. The translation is client state only —
// the stored description is never written. Task 510's copy button goes in the marked slot.
const ALLOWED_TAGS = ["p", "br", "strong", "b", "em", "i", "u", "s", "ul", "ol", "li", "a", "img", "blockquote", "code", "pre", "h1", "h2", "h3", "h4", "h5", "h6", "hr", "span", "div"];
const ALLOWED_ATTR = ["href", "src", "alt", "title"];

const BODY_CLASS = cn(
  "px-3 py-2.5 text-[13px] leading-relaxed text-[#3A4565] min-h-[100px]",
  "[&_p]:my-1 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0 [&_ul]:list-disc [&_ol]:list-decimal [&_ul]:pl-5 [&_ol]:pl-5 [&_li]:my-0.5",
  "[&_a]:text-[#0063D6] [&_a]:underline [&_img]:max-w-full [&_img]:rounded-[8px] [&_img]:my-1.5"
);

// Task 510 — plain text of an HTML fragment: block ends become newlines, list items get a bullet,
// then the DOM parser decodes entities and drops tags. Only called from the click handler (client).
function htmlToPlainText(html: string): string {
  const spaced = html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>\s*<\/li>/gi, "</li>") // Tiptap emits <li><p>…</p></li>: one break per item, not two
    .replace(/<li\b[^>]*>/gi, "• ")
    .replace(/<\/(p|li|div|h[1-6]|blockquote|pre)>/gi, "\n");
  const text = new DOMParser().parseFromString(spaced, "text/html").body.textContent ?? "";
  return text.replace(/\n{3,}/g, "\n\n").trim();
}

const TOOLBAR_BTN = "inline-flex items-center gap-1.5 min-h-11 md:min-h-8 text-[12px] font-medium rounded-md px-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#007BFF]/40";

export function TranslateDescription({ kind, id, description, children }: {
  kind: "task" | "ticket";
  id: string;
  description: string;
  children: ReactNode; // the DescriptionField
}) {
  const [translated, setTranslated] = useState<string | null>(null);
  const [showTranslation, setShowTranslation] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const hasDescription = description.replace(/<[^>]*>/g, "").trim().length > 0 || /<img\b/i.test(description);

  async function translate() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/v2/translate-description", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || typeof data.html !== "string") {
        setError(typeof data.error === "string" ? data.error : "Translation failed. Please try again.");
        return;
      }
      setTranslated(DOMPurify.sanitize(data.html, { ALLOWED_TAGS, ALLOWED_ATTR }));
      setShowTranslation(true);
    } catch {
      setError("Translation failed. Please check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }

  async function copy() {
    // What is currently shown: the translation when it is displayed, otherwise the original.
    const text = htmlToPlainText(showTranslation && translated !== null ? translated : description);
    if (!text) {
      toast.error("There is no description to copy.");
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
      toast.success(showTranslation ? "Translated description copied" : "Description copied");
    } catch {
      toast.error("Couldn't copy to the clipboard. Check browser permissions and try again.");
    }
  }

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 px-3 py-1.5 border-b border-[#E2E7F2]/70">
        {showTranslation ? (
          <>
            <span className="text-[11px] font-medium text-[#5F6A88]">Translated to English</span>
            <button
              type="button"
              aria-label="Show original description"
              onClick={() => setShowTranslation(false)}
              className={cn(TOOLBAR_BTN, "ml-auto text-[#007BFF] hover:bg-[#E5F1FF] cursor-pointer")}
            >
              Show original
            </button>
          </>
        ) : (
          <button
            type="button"
            aria-label="Translate description to English"
            disabled={loading || !hasDescription}
            onClick={() => (translated ? setShowTranslation(true) : void translate())}
            className={cn(
              TOOLBAR_BTN,
              hasDescription && !loading ? "text-[#5F6A88] hover:bg-[#F4F6FB] hover:text-[#3A4565] cursor-pointer" : "text-[#8A93AC] cursor-not-allowed"
            )}
          >
            {loading ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Languages className="size-3.5" aria-hidden />}
            {loading ? "Translating…" : "Translate to English"}
          </button>
        )}
        {/* Task 510 — copy what is currently shown (translation or original) as plain text. */}
        {hasDescription && (
          <button
            type="button"
            aria-label={showTranslation ? "Copy translated description" : "Copy description"}
            onClick={() => void copy()}
            className={cn(TOOLBAR_BTN, "text-[#5F6A88] hover:bg-[#F4F6FB] hover:text-[#3A4565] cursor-pointer")}
          >
            {copied ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
            {copied ? "Copied" : "Copy"}
          </button>
        )}
      </div>
      {error && (
        <div role="alert" className="flex items-center gap-2 px-3 py-2 text-[12px] text-[#B42318] bg-[#FEF3F2] border-b border-[#FDA29B]/50">
          <span className="min-w-0 flex-1">{error}</span>
          {!loading && (
            <button type="button" aria-label="Retry translation" onClick={() => void translate()} className="shrink-0 inline-flex items-center min-h-11 md:min-h-8 px-2 font-medium underline cursor-pointer">
              Retry
            </button>
          )}
        </div>
      )}
      {showTranslation && translated !== null ? (
        <div className={BODY_CLASS} dangerouslySetInnerHTML={{ __html: translated }} />
      ) : (
        children
      )}
    </div>
  );
}
