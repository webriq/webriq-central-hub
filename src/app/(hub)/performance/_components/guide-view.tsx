"use client";

import { useEffect, useRef, useState } from "react";
import { ImageOff, X } from "lucide-react";
import { SectionCard } from "@/app/(hub)/dashboard/_components/dashboard-shared";
import { cn } from "@/lib/utils";
import { stepAlt, type GuideWalkthrough } from "../_lib/guide-content";

// Task 585 — renders the guide: a contents list that jumps to each walkthrough, then numbered steps with the text and a lazy screenshot.
// `present` = the image keys that exist in storage; any other step image is a dashed "Screenshot to come" box. Click a screenshot to enlarge.

const imageUrl = (key: string) => `/api/performance/guide/image/${key}`;

export function GuideView({ guide, present }: { guide: readonly GuideWalkthrough[]; present: readonly string[] }) {
  const have = new Set(present);
  const [zoom, setZoom] = useState<{ src: string; alt: string } | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (zoom && !el.open) el.showModal();
    if (!zoom && el.open) el.close();
  }, [zoom]);

  return (
    <div className="space-y-5">
      <header>
        <h1 className="text-xl font-bold text-slate-900">Guide</h1>
        <p className="mt-1 text-[13px] text-slate-600">Step-by-step walkthroughs for Team Performance and escalation. For admins and PMs.</p>
      </header>

      <nav aria-label="Walkthroughs">
        <SectionCard title="Contents">
          <ol className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
            {guide.map((w, i) => (
              <li key={w.id}>
                <a href={`#${w.id}`} className="flex min-h-11 items-center gap-2 text-[13px] text-slate-900 hover:text-[#0063D6] focus-visible:outline-2 focus-visible:outline-[#007BFF] md:min-h-0 md:py-1">
                  <span className="w-5 shrink-0 text-right text-slate-500">{i + 1}.</span>
                  {w.title}
                </a>
              </li>
            ))}
          </ol>
        </SectionCard>
      </nav>

      {guide.map((w, wi) => (
        <section key={w.id} id={w.id} aria-labelledby={`${w.id}-title`} className="scroll-mt-4">
          <SectionCard title={<span id={`${w.id}-title`}>{`${wi + 1}. ${w.title}`}</span>}>
            {w.summary && <p className="mb-4 text-[13px] text-slate-600">{w.summary}</p>}
            <ol className="space-y-6">
              {w.steps.map((s, i) => {
                const alt = stepAlt(w, i, s.text);
                const showImage = !!s.image && have.has(s.image);
                return (
                  <li key={i} className="space-y-3">
                    <p className="flex gap-3 text-[13px] text-slate-900">
                      <span className="mt-px flex size-6 shrink-0 items-center justify-center rounded-full bg-slate-900 text-[12px] font-semibold text-white" aria-hidden="true">{i + 1}</span>
                      <span className="min-w-0 pt-0.5"><span className="sr-only">Step {i + 1}: </span>{s.text}</span>
                    </p>
                    {s.image && (showImage ? (
                      <button type="button" onClick={() => setZoom({ src: imageUrl(s.image!), alt })} aria-label={`Enlarge screenshot: ${alt}`} className="block w-full cursor-zoom-in rounded-lg border border-slate-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#007BFF] md:ml-9 md:w-[calc(100%-2.25rem)]">
                        {/* eslint-disable-next-line @next/next/no-img-element -- a 302 to a short-lived signed URL; next/image would cache the optimised copy */}
                        <img src={imageUrl(s.image)} alt={alt} loading="lazy" decoding="async" className="h-auto w-full rounded-lg" />
                      </button>
                    ) : (
                      <div className="flex items-center gap-2 rounded-lg border border-dashed border-slate-300 px-3 py-6 text-[12px] text-slate-500 md:ml-9">
                        <ImageOff size={16} className="shrink-0" aria-hidden="true" /> Screenshot to come
                      </div>
                    ))}
                  </li>
                );
              })}
            </ol>
          </SectionCard>
        </section>
      ))}

      <dialog
        ref={dialog}
        onClose={() => setZoom(null)}
        onClick={(e) => { if (e.target === dialog.current) setZoom(null); }}
        aria-label="Screenshot"
        className={cn("m-auto max-h-[92vh] w-[min(96vw,1200px)] rounded-xl border border-slate-200 bg-white p-2 backdrop:bg-slate-900/60", !zoom && "hidden")}
      >
        {zoom && (
          <div className="relative">
            <button type="button" onClick={() => setZoom(null)} aria-label="Close" className="absolute right-2 top-2 inline-flex size-11 items-center justify-center rounded-full bg-slate-900 text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#007BFF] md:size-9">
              <X size={16} aria-hidden="true" />
            </button>
            {/* eslint-disable-next-line @next/next/no-img-element -- same signed redirect as above */}
            <img src={zoom.src} alt={zoom.alt} className="mx-auto max-h-[88vh] w-auto max-w-full rounded-lg" />
          </div>
        )}
      </dialog>
    </div>
  );
}
