"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Activity, AlertTriangle, ArrowDown, ArrowUp, CheckCircle2, Eye, Minus, Pause, Play, RefreshCw, Sparkles, XCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  BPM, STATE_HELP, STATE_WORD, TRIAL_HELP, deltaView, fmtClock, measuredCount, monitorLabel, peakFraction, quarterEndLine, readoutLabel, scoreText,
  type MonitorMode, type OverviewData, type ScoreStateKey,
} from "../_lib/overview-view";
import { MeasureTiles } from "./measure-tiles";

// Task 521 / 579 — the vital-signs monitor, laid out as the approved prototype: the trace on the LEFT with its "Live" label and an icon-only
// pause button, the readout on the RIGHT, and the six channel tiles inside the same dark card. Spec: _docs/plan/team-performance-vital-signs-monitor.md.
// Canvas + requestAnimationFrame. The loop runs only while the tab is visible, the panel is on screen, the animation is not paused and the user
// has not asked for reduced motion; it is cancelled on unmount. The grid is drawn once to its own layer (redrawn on resize).
// The y axis is the prototype's 60–100 (a beat's peak is the score on it), 34px from the top to H−16px, with 90 and 70 marked.

const COLORS = {
  trace: "#0A1844", gridMinor: "rgba(40,66,150,0.18)", gridMajor: "rgba(40,66,150,0.42)", band: "rgba(92,121,214,0.08)",
  label: "#93A3D4", grey: "#7C89B3", head: "#FFFFFF",
  stable: "#46E39A", watch: "#FFD25E", risk: "#FF9A85", below: "#FF5A6A",
} as const;
const STATE_COLOR: Record<ScoreStateKey, string> = { stable: COLORS.stable, watch: COLORS.watch, risk: COLORS.risk, below: COLORS.below };
// Static class lookups (never runtime-built names).
const STATE_TEXT: Record<ScoreStateKey, string> = { stable: "text-[#46E39A]", watch: "text-[#FFD25E]", risk: "text-[#FF9A85]", below: "text-[#FF5A6A]" };
const STATE_FILL: Record<ScoreStateKey, string> = { stable: "bg-[#46E39A]", watch: "bg-[#FFD25E]", risk: "bg-[#FF9A85]", below: "bg-[#FF5A6A]" };
const STATE_ICON: Record<ScoreStateKey, typeof Activity> = { stable: CheckCircle2, watch: Eye, risk: AlertTriangle, below: XCircle };

const PASS_SECONDS = 5; // one sweep of the write head
const AXIS_MIN = 60;
const AXIS_MAX = 100;
const TOP = 34;
const BOTTOM_PAD = 16;
const PAD_R = 10;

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

type Draw = { w: number; h: number; padL: number; mode: MonitorMode; score: number; bpm: number; color: string };

/** Bold the number or date inside a readout line without building HTML from data. */
function Bold({ text, pattern }: { text: string; pattern: RegExp }) {
  const m = pattern.exec(text);
  if (!m) return <>{text}</>;
  return <>{text.slice(0, m.index)}<b className="font-semibold text-white">{m[0]}</b>{text.slice(m.index + m[0].length)}</>;
}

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
  const drawRef = useRef<Draw>({ w: 0, h: 0, padL: 40, mode: "loading", score: 0, bpm: 66, color: COLORS.grey });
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

    const bottom = d.h - BOTTOM_PAD;
    const x0 = d.padL;
    const span = d.w - d.padL - PAD_R;
    const flat = d.mode !== "live" && d.mode !== "partial";
    const amp = flat ? 0 : (bottom - TOP) * peakFraction(d.score);
    const period = 60 / d.bpm;
    const t0 = (now - startedAt.current) / 1000;
    const cycle = Math.floor(t0 / PASS_SECONDS);
    const headX = still ? x0 + span : x0 + ((t0 % PASS_SECONDS) / PASS_SECONDS) * span;
    const gap = still ? 0 : Math.max(18, span * 0.03);
    const at = (x: number, passStart: number) => {
      const time = passStart + ((x - x0) / span) * PASS_SECONDS;
      const p = (((time % period) + period) % period) / period;
      return bottom - amp * beat(p);
    };
    const stroke = (xa: number, xb: number, passStart: number, alpha: number) => {
      if (xb <= xa) return;
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      for (let x = xa; x <= xb; x += 1.5) {
        const y = at(x, passStart);
        if (x === xa) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.globalAlpha = 1;
    };
    ctx.lineWidth = 2;
    ctx.lineJoin = "round";
    ctx.strokeStyle = d.color;
    stroke(x0, Math.min(headX, x0 + span), cycle * PASS_SECONDS, 1);
    if (!still) {
      stroke(Math.min(x0 + span, headX + gap), x0 + span, (cycle - 1) * PASS_SECONDS, 0.3);
      const hy = at(headX, cycle * PASS_SECONDS);
      if (!vis.current.paused) {
        const g = ctx.createRadialGradient(headX, hy, 0, headX, hy, 14);
        g.addColorStop(0, d.color);
        g.addColorStop(1, "rgba(10,24,68,0)");
        ctx.globalAlpha = 0.55;
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(headX, hy, 14, 0, Math.PI * 2); ctx.fill();
        ctx.globalAlpha = 1;
      }
      ctx.fillStyle = COLORS.head;
      ctx.beginPath(); ctx.arc(headX, hy, 3, 0, Math.PI * 2); ctx.fill();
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
    const padL = w < 520 ? 8 : 40;
    const g = document.createElement("canvas");
    g.width = cv.width; g.height = cv.height;
    const c = g.getContext("2d");
    if (c) {
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.fillStyle = COLORS.trace; c.fillRect(0, 0, w, h);
      const bottom = h - BOTTOM_PAD;
      const yFor = (v: number) => bottom - ((Math.min(AXIS_MAX, Math.max(AXIS_MIN, v)) - AXIS_MIN) / (AXIS_MAX - AXIS_MIN)) * (bottom - TOP);
      c.lineWidth = 1;
      for (let x = padL, i = 0; x <= w - PAD_R; x += 20, i++) { c.strokeStyle = i % 5 ? COLORS.gridMinor : COLORS.gridMajor; c.beginPath(); c.moveTo(x + 0.5, TOP - 14); c.lineTo(x + 0.5, bottom); c.stroke(); }
      for (let y = bottom, i = 0; y >= TOP - 14; y -= 20, i++) { c.strokeStyle = i % 5 ? COLORS.gridMinor : COLORS.gridMajor; c.beginPath(); c.moveTo(padL, y + 0.5); c.lineTo(w - PAD_R, y + 0.5); c.stroke(); }
      c.fillStyle = COLORS.band; c.fillRect(padL, yFor(90), w - padL - PAD_R, yFor(70) - yFor(90));
      const lines: [number, string, string, string, number[]][] = [[90, "Target 90", "#5C79D6", "#93A3D4", [4, 4]], [70, "Minimum 70", "#FF5A6A", "#FF9AA4", [2, 3]]];
      for (const [v, text, lineColor, textColor, dash] of lines) {
        c.setLineDash(dash); c.strokeStyle = lineColor; c.lineWidth = 1;
        c.beginPath(); c.moveTo(padL, yFor(v) + 0.5); c.lineTo(w - PAD_R, yFor(v) + 0.5); c.stroke(); c.setLineDash([]);
        c.font = "11px Inter, sans-serif"; c.fillStyle = textColor; c.textAlign = "right";
        c.fillText(text, w - PAD_R - 4, yFor(v) - 5);
        if (w >= 520) { c.font = "11px 'JetBrains Mono', monospace"; c.fillStyle = COLORS.label; c.fillText(String(v), padL - 6, yFor(v) + 4); }
      }
      c.textAlign = "start";
    }
    gridRef.current = g;
    drawRef.current = { ...drawRef.current, w, h, padL };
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
    <section aria-label="Team vital signs" className="grid grid-cols-1 gap-x-[22px] gap-y-4 rounded-xl border border-[#071133] bg-[#071133] p-[18px] text-[#C9D3F0] shadow-[0_1px_2px_rgba(11,21,51,0.2)] min-[900px]:grid-cols-[minmax(0,1fr)_280px]">
      {/* The trace: left on wide screens, below the readout on narrow ones. */}
      <div ref={wrapRef} className="relative order-2 h-[260px] overflow-hidden rounded-[10px] bg-[#0A1844] min-[560px]:h-[clamp(300px,50vh,480px)] min-[900px]:order-none">
        <canvas ref={canvasRef} role="img" aria-label={label} className="absolute inset-0 block size-full" />
        {live && <span className="pointer-events-none absolute left-3 right-14 top-2.5 z-[2] text-[12.5px] text-[#93A3D4]">{q?.phase === "final" ? "Final · each beat\u2019s height is the quarter\u2019s final score" : "Live · each beat\u2019s height is today\u2019s score"}</span>}
        {mode === "loading" && <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-[13px] text-[#93A3D4]">Reading the score…</span>}
        {mode === "nodata" && <span className="pointer-events-none absolute inset-0 flex items-center justify-center px-6 text-center text-[13px] text-[#93A3D4]">Scoring starts when the first deliveries are due</span>}
        {showPause && (
          <button
            type="button" aria-pressed={paused} aria-label={paused ? "Resume animation" : "Pause animation"} onClick={() => setPaused((p) => !p)}
            className="absolute right-2 top-1.5 z-[2] grid size-11 place-items-center rounded-lg border border-[#23376F] bg-[#0C1B4A] text-[#C9D3F0] transition-colors hover:bg-[#16296B] focus-visible:outline-2 focus-visible:outline-[#007BFF] md:size-9"
          >
            {paused ? <Play size={16} fill="currentColor" aria-hidden="true" /> : <Pause size={16} fill="currentColor" aria-hidden="true" />}
          </button>
        )}
      </div>

      {/* The readout: right on wide screens, first on narrow ones. */}
      <div className="order-1 flex flex-col justify-start gap-1.5 min-[900px]:order-none min-[900px]:pt-2">
        <span className="flex items-center gap-2 text-[13px] text-[#93A3D4]">
          <span aria-hidden="true" className={cn("inline-block size-2 rounded-full", live && state ? STATE_FILL[state] : "bg-[#7C89B3]", live && animate && !paused && "motion-safe:animate-pulse")} />
          {readoutLabel(q)}
        </span>
        {mode === "loading" ? (
          <p className="text-[14px] text-[#93A3D4]" role="status">Reading the score…</p>
        ) : (
          <>
            <div className="flex items-baseline gap-1">
              <span className={cn("font-heading text-[clamp(56px,6vw,76px)] font-bold leading-none tracking-[-0.03em] tabular-nums", mode === "live" && state ? STATE_TEXT[state] : "text-[#C9D3F0]")}>
                {mode === "stale" || mode === "nodata" ? "—" : scoreText(score)}
              </span>
              <span className="text-[0.38em] text-[14px] font-medium text-[#93A3D4]">/ 100</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {mode === "live" && state && (
                <span className={cn("inline-flex w-max items-center gap-2 rounded-full py-1 pl-2 pr-3 text-[14px] font-semibold text-[#071133]", STATE_FILL[state])}>
                  <StateIcon size={16} aria-hidden="true" />{STATE_WORD[state]}
                </span>
              )}
              {mode === "partial" && data && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/20 px-2.5 py-1 text-[12px] font-semibold text-[#C9D3F0]">
                  Partial: {measuredCount(data.measures)} of 6 measured
                </span>
              )}
              {trial && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-[12px] font-semibold text-[#C9D3F0]">
                  <Sparkles size={12} aria-hidden="true" />Trial
                </span>
              )}
            </div>
            <p className="mt-1.5 text-[14px] leading-snug text-[#C9D3F0]">
              {mode === "nodata" ? "Scoring starts when the first deliveries are due."
                : mode === "stale" ? "The score could not be refreshed. What you see may be out of date."
                : mode === "partial" ? "Some measures can't be scored yet, so this is a partial total, not a state."
                : trial ? TRIAL_HELP : state ? STATE_HELP[state] : ""}
            </p>
            {mode !== "stale" && dv && (
              <p className="flex items-center gap-1.5 text-[14px] text-[#C9D3F0]">
                {dv.dir === "up" ? <ArrowUp size={14} aria-hidden="true" /> : dv.dir === "down" ? <ArrowDown size={14} aria-hidden="true" /> : dv.dir === "flat" ? <Minus size={14} aria-hidden="true" /> : <Sparkles size={14} aria-hidden="true" />}
                <span><Bold text={dv.text} pattern={/\d+(\.\d)?/} /></span>
              </p>
            )}
            {mode !== "stale" && endLine && <p className="text-[14px] text-[#C9D3F0]"><Bold text={endLine} pattern={/\b[A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}\b/} /></p>}
            {data && mode !== "stale" && (
              <p className="text-[12.5px] text-[#93A3D4]">Updated <span className="font-mono">{fmtClock(data.computed_at)}</span> · recalculates every 5 minutes</p>
            )}
            {mode === "stale" && (
              <div className="flex flex-col items-start gap-2">
                <p role="status" className="text-[14px] font-medium text-white">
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

      {data && data.measures.length > 0 && (
        <div className="order-3 min-[900px]:order-none min-[900px]:col-span-2">
          <MeasureTiles measures={data.measures} />
        </div>
      )}
    </section>
  );
}
