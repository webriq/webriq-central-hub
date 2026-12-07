"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Activity, AlertTriangle, ArrowDown, ArrowUp, CheckCircle2, Eye, Minus, Pause, Play, RefreshCw, Sparkles, XCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  BPM, STATE_HELP, peakFraction, STATE_WORD, TRIAL_HELP, deltaView, fmtClock, measuredCount, monitorLabel, quarterEndLine, readoutLabel, scoreText,
  type MonitorMode, type OverviewData, type ScoreStateKey,
} from "../_lib/overview-view";

// Task 521 — the vital-signs monitor (spec: _docs/plan/team-performance-vital-signs-monitor.md). The one dark panel on the page.
// Canvas + requestAnimationFrame. The loop runs only while the tab is visible, the panel is on screen, the animation is not paused and
// the user has not asked for reduced motion; it is cancelled on unmount. The grid is drawn once to its own layer (redrawn on resize).

const COLORS = {
  panel: "#071133", trace: "#0A1844", gridMinor: "rgba(147,163,212,0.10)", gridMajor: "rgba(147,163,212,0.22)",
  label: "#93A3D4", grey: "#7C89B3", head: "#FFFFFF",
  stable: "#46E39A", watch: "#FFD25E", risk: "#FF9A85", below: "#FF5A6A",
} as const;
const STATE_COLOR: Record<ScoreStateKey, string> = { stable: COLORS.stable, watch: COLORS.watch, risk: COLORS.risk, below: COLORS.below };
// Static class lookups (never runtime-built names).
const STATE_TEXT: Record<ScoreStateKey, string> = { stable: "text-[#46E39A]", watch: "text-[#FFD25E]", risk: "text-[#FF9A85]", below: "text-[#FF5A6A]" };
const STATE_ICON: Record<ScoreStateKey, typeof Activity> = { stable: CheckCircle2, watch: Eye, risk: AlertTriangle, below: XCircle };

const PASS_SECONDS = 5; // one sweep of the write head
const AXIS_MIN = 60;
const AXIS_MAX = 100;

const gauss = (p: number, c: number, w: number) => Math.exp(-(((p - c) / w) ** 2));
/** One heartbeat, R = 1. */
function beat(p: number): number {
  return 0.12 * gauss(p, 0.16, 0.03) - 0.1 * gauss(p, 0.28, 0.008) + gauss(p, 0.3, 0.011) - 0.18 * gauss(p, 0.32, 0.01) + 0.2 * gauss(p, 0.52, 0.045);
}

const subscribeReduced = (cb: () => void) => {
  const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
};
const reducedNow = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

type Draw = { w: number; h: number; mode: MonitorMode; score: number; bpm: number; color: string };

export function VitalSignsMonitor({
  data, mode, loading, onRetry,
}: {
  data: OverviewData | null;
  mode: MonitorMode;
  loading: boolean;
  onRetry: () => void;
}) {
  const reduced = useSyncExternalStore(subscribeReduced, reducedNow, () => false);
  const [paused, setPaused] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLCanvasElement | null>(null);
  const frame = useRef(0);
  const vis = useRef({ tab: true, screen: true, paused: false, animate: false });
  const drawRef = useRef<Draw>({ w: 0, h: 0, mode: "loading", score: 0, bpm: 66, color: COLORS.grey });
  const startedAt = useRef(0);

  const state = data?.state ?? null;
  const live = mode === "live" || mode === "partial";
  const score = data?.score ?? null;
  const colour = mode === "live" && state ? STATE_COLOR[state] : COLORS.grey;
  const animate = (mode === "live" || mode === "partial") && !reduced;

  // ── drawing (all reads are of refs, never during render) ──
  const paint = useCallback((now: number, still: boolean) => {
    const cv = canvasRef.current;
    const grid = gridRef.current;
    const d = drawRef.current;
    if (!cv || !grid || d.w === 0) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const dpr = cv.width / d.w;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, d.w, d.h);
    ctx.drawImage(grid, 0, 0, d.w, d.h);

    const bottom = d.h * 0.88;
    const flat = d.mode !== "live" && d.mode !== "partial";
    const amp = flat ? 0 : d.h * peakFraction(d.score);
    const period = 60 / d.bpm;
    const t0 = (now - startedAt.current) / 1000;
    const cycle = Math.floor(t0 / PASS_SECONDS);
    const headX = still ? d.w : ((t0 % PASS_SECONDS) / PASS_SECONDS) * d.w;
    const gap = still ? 0 : 28;
    const at = (x: number, passStart: number) => {
      const time = passStart + (x / d.w) * PASS_SECONDS;
      const p = (((time % period) + period) % period) / period;
      return bottom - amp * beat(p);
    };
    const stroke = (x0: number, x1: number, passStart: number, alpha: number) => {
      if (x1 <= x0) return;
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      for (let x = x0; x <= x1; x += 1.5) {
        const y = at(x, passStart);
        if (x === x0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.globalAlpha = 1;
    };
    ctx.lineWidth = 2;
    ctx.lineJoin = "round";
    ctx.strokeStyle = d.color;
    stroke(0, Math.min(headX, d.w), cycle * PASS_SECONDS, 1);
    if (!still) {
      stroke(Math.min(d.w, headX + gap), d.w, (cycle - 1) * PASS_SECONDS, 0.3);
      if (!vis.current.paused) {
        const hy = at(headX, cycle * PASS_SECONDS);
        const g = ctx.createRadialGradient(headX, hy, 0, headX, hy, 14);
        g.addColorStop(0, d.color);
        g.addColorStop(1, "rgba(7,17,51,0)");
        ctx.globalAlpha = 0.55;
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(headX, hy, 14, 0, Math.PI * 2); ctx.fill();
        ctx.globalAlpha = 1;
      }
      ctx.fillStyle = COLORS.head;
      ctx.beginPath(); ctx.arc(headX, at(headX, cycle * PASS_SECONDS), 3, 0, Math.PI * 2); ctx.fill();
    }
    cv.dataset.frames = String(frame.current);
  }, []);

  const drawGrid = useCallback(() => {
    const cv = canvasRef.current;
    const wrap = wrapRef.current;
    if (!cv || !wrap) return;
    const w = wrap.clientWidth;
    const h = wrap.clientHeight;
    if (w === 0 || h === 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
    const g = document.createElement("canvas");
    g.width = cv.width; g.height = cv.height;
    const c = g.getContext("2d");
    if (c) {
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.fillStyle = COLORS.trace; c.fillRect(0, 0, w, h);
      const cell = 20;
      for (let x = 0, i = 0; x <= w; x += cell, i++) { c.strokeStyle = i % 5 === 0 ? COLORS.gridMajor : COLORS.gridMinor; c.lineWidth = 1; c.beginPath(); c.moveTo(x + 0.5, 0); c.lineTo(x + 0.5, h); c.stroke(); }
      for (let y = 0, i = 0; y <= h; y += cell, i++) { c.strokeStyle = i % 5 === 0 ? COLORS.gridMajor : COLORS.gridMinor; c.lineWidth = 1; c.beginPath(); c.moveTo(0, y + 0.5); c.lineTo(w, y + 0.5); c.stroke(); }
      const top = h * 0.12; const bottom = h * 0.88;
      const yFor = (v: number) => top + ((AXIS_MAX - v) / (AXIS_MAX - AXIS_MIN)) * (bottom - top);
      c.setLineDash([6, 6]); c.lineWidth = 1; c.strokeStyle = COLORS.label; c.fillStyle = COLORS.label; c.font = "11px Inter, sans-serif";
      for (const [v, t] of [[90, "Target 90"], [70, "Minimum 70"]] as const) {
        c.beginPath(); c.moveTo(0, yFor(v)); c.lineTo(w, yFor(v)); c.stroke();
        c.fillText(t, 8, yFor(v) - 5);
      }
      c.setLineDash([]);
    }
    gridRef.current = g;
    drawRef.current = { ...drawRef.current, w, h };
  }, []);

  // ── loop control ──
  const stop = useCallback(() => { if (frame.current) { cancelAnimationFrame(frame.current); frame.current = 0; } }, []);
  const sync = useCallback(() => {
    const v = vis.current;
    const run = v.animate && v.tab && v.screen && !v.paused;
    if (!run) { stop(); return; }
    if (frame.current) return;
    const tick = (now: number) => {
      paint(now, false);
      frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
  }, [paint, stop]);

  useEffect(() => {
    startedAt.current = performance.now();
    const wrap = wrapRef.current;
    if (!wrap) return;
    drawGrid();
    const ro = new ResizeObserver(() => { drawGrid(); paint(performance.now(), !vis.current.animate); });
    ro.observe(wrap);
    const io = new IntersectionObserver((es) => { vis.current.screen = es[0]?.isIntersecting ?? true; sync(); });
    io.observe(wrap);
    const onVis = () => { vis.current.tab = document.visibilityState === "visible"; sync(); };
    document.addEventListener("visibilitychange", onVis);
    onVis();
    return () => { ro.disconnect(); io.disconnect(); document.removeEventListener("visibilitychange", onVis); stop(); };
  }, [drawGrid, paint, sync, stop]);

  // Data / mode / pause changes: update what the loop draws, then start, stop or paint one still frame.
  useEffect(() => {
    drawRef.current = {
      ...drawRef.current, mode, score: score ?? 0, color: colour,
      bpm: mode === "live" && state ? BPM[state] : BPM.stable,
    };
    vis.current.animate = animate;
    vis.current.paused = paused;
    if (animate && !paused) sync();
    else { stop(); paint(performance.now(), !animate); }
  }, [mode, score, state, colour, animate, paused, sync, stop, paint]);

  const q = data?.quarter ?? null;
  const dv = data ? deltaView(data) : null;
  const trial = q?.phase === "trial";
  const StateIcon = state ? STATE_ICON[state] : Activity;
  const endLine = quarterEndLine(q);
  const label = monitorLabel(data, mode);
  const showPause = animate;

  return (
    <section aria-label="Team vital signs" className="overflow-hidden rounded-xl bg-[#071133] text-white shadow-[0_1px_3px_rgba(0,0,0,0.05)]">
      <div className="flex flex-col min-[900px]:flex-row">
        {/* Readout comes first on narrow screens. */}
        <div className="flex shrink-0 flex-col gap-3 p-5 min-[900px]:w-80 min-[900px]:p-6">
          <div className="flex items-center gap-2 text-[12px] font-medium text-[#93A3D4]">
            <span aria-hidden="true" className={cn("inline-block size-2 rounded-full", live ? "bg-[#46E39A]" : "bg-[#7C89B3]", live && animate && !paused && "motion-safe:animate-pulse")} />
            <span>{readoutLabel(q)}</span>
          </div>
          {mode === "loading" ? (
            <p className="text-[14px] text-[#93A3D4]" role="status">Reading the score…</p>
          ) : (
            <>
              <div className="flex items-baseline gap-2">
                <span className={cn("font-heading text-[56px] font-bold leading-none min-[900px]:text-[72px]", mode === "live" && state ? STATE_TEXT[state] : "text-[#C9D3F2]")}>
                  {mode === "stale" || mode === "nodata" ? "—" : scoreText(score)}
                </span>
                <span className="text-[14px] text-[#93A3D4]">/ 100</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {mode === "live" && state && (
                  <span className={cn("inline-flex items-center gap-1.5 rounded-full border border-white/20 px-2.5 py-1 text-[12px] font-semibold", STATE_TEXT[state])}>
                    <StateIcon size={13} aria-hidden="true" />{STATE_WORD[state]}
                  </span>
                )}
                {mode === "partial" && data && (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-white/20 px-2.5 py-1 text-[12px] font-semibold text-[#C9D3F2]">
                    Partial: {measuredCount(data.measures)} of 6 measured
                  </span>
                )}
                {trial && (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-[12px] font-semibold text-[#C9D3F2]">
                    <Sparkles size={12} aria-hidden="true" />Trial
                  </span>
                )}
              </div>
              <p className="text-[13px] leading-snug text-[#C9D3F2]">
                {mode === "nodata" ? "Scoring starts when the first deliveries are due."
                  : mode === "stale" ? "The score could not be refreshed. What you see may be out of date."
                  : mode === "partial" ? "Some measures can't be scored yet, so this is a partial total, not a state."
                  : trial ? TRIAL_HELP : state ? STATE_HELP[state] : ""}
              </p>
              {mode !== "stale" && dv && (
                <p className="flex items-center gap-1.5 text-[13px] font-medium text-white">
                  {dv.dir === "up" ? <ArrowUp size={14} aria-hidden="true" /> : dv.dir === "down" ? <ArrowDown size={14} aria-hidden="true" /> : dv.dir === "flat" ? <Minus size={14} aria-hidden="true" /> : <Sparkles size={14} aria-hidden="true" />}
                  {dv.text}
                </p>
              )}
              {mode !== "stale" && endLine && <p className="text-[12px] text-[#93A3D4]">{endLine}</p>}
              {data && mode !== "stale" && (
                <p className="text-[12px] text-[#93A3D4]">Updated {fmtClock(data.computed_at)} · recalculates every 5 minutes</p>
              )}
              {mode === "stale" && (
                <div className="flex flex-col items-start gap-2">
                  <p role="status" className="text-[13px] font-medium text-white">
                    {data ? `Score not updated since ${fmtClock(data.computed_at)}` : "Score not available"}
                  </p>
                  <button
                    type="button" onClick={onRetry} disabled={loading}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-white/10 px-3 text-[13px] font-semibold text-white transition-colors hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-[#007BFF] disabled:opacity-60 md:min-h-9"
                  >
                    <RefreshCw size={14} aria-hidden="true" className={cn(loading && "motion-safe:animate-spin")} />Retry
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        <div ref={wrapRef} className="relative h-[220px] min-w-0 min-[900px]:flex-1 min-[560px]:h-[clamp(300px,50vh,480px)]">
          <canvas ref={canvasRef} role="img" aria-label={label} className="absolute inset-0 size-full" />
          {mode === "loading" && <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-[13px] text-[#93A3D4]">Reading the score…</span>}
          {mode === "nodata" && <span className="pointer-events-none absolute inset-0 flex items-center justify-center px-6 text-center text-[13px] text-[#93A3D4]">Scoring starts when the first deliveries are due</span>}
          {showPause && (
            <button
              type="button" aria-pressed={paused} onClick={() => setPaused((p) => !p)}
              className="absolute right-3 top-3 inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-white/10 px-3 text-[12px] font-semibold text-white transition-colors hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-[#007BFF] md:min-h-9"
            >
              {paused ? <Play size={13} aria-hidden="true" /> : <Pause size={13} aria-hidden="true" />}Pause animation
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
