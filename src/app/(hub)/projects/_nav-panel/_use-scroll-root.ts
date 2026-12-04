"use client";

import { useEffect, useState, type RefObject } from "react";

// Task 535 — with a nav panel, PanelFrame's right column (`data-scroll-root`) is the page's scroll
// container on md+; below md (no panel) and on pages without one, <main> scrolls. Returns whichever
// actually scrolls for the element in `ref`, re-checked when the md breakpoint is crossed.
const MD_QUERY = "(min-width: 768px)";

function resolve(el: HTMLElement | null): HTMLElement | null {
  const root = el?.closest<HTMLElement>("[data-scroll-root]");
  if (root) {
    const overflow = getComputedStyle(root).overflowY;
    if (overflow === "auto" || overflow === "scroll") return root;
  }
  return document.querySelector("main");
}

export function useScrollRoot(ref: RefObject<HTMLElement | null>): HTMLElement | null {
  const [root, setRoot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const mq = window.matchMedia(MD_QUERY);
    const update = () => setRoot(resolve(ref.current));
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, [ref]);
  return root;
}
