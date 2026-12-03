# Team Performance: vital-signs monitor (component spec, draft)

**Status:** accepted by the Orchestrator on 2026-12-03. This is the source for the DESIGN.md "Vital-signs monitor" section, which gets written only after the user approves the prototype (task 515). Built in task 521 (overview).
**Prototype:** artifact `ca6aba9a-dbd4-441f-b468-aaf728065e21`, version 1796288158-9c6b (live bedside monitor).
**Data contract:** today's live quarter-to-date score, computed on request with a ~5-minute cache (518/519); daily `scorecard_snapshots` row (00:05 Manila) for "since yesterday"; one frozen row per quarter (529, D15).

## Scope

- The monitor is the one dark panel on the light Hub page. Its navy (`#071133` panel, `#0A1844` trace) and its vital colours are used only inside it. Outside it, use the ok/warn/late tokens.
- It tracks the team, never individuals. No per-person value appears in it or next to it.
- It shows no payout, pool or peso figures (D8).

## Anatomy

**Trace (canvas)**
- Full monitor width. Height `clamp(300px, 50vh, 480px)`; capped at 220px under 560px wide, with the readout above it.
- ECG-paper grid with a major line every 5 cells, drawn once to its own layer (not every frame).
- A write head sweeps left to right, about one pass every 5 seconds. It erases a gap just ahead of itself, the older trace fades, and the head carries a glowing dot.
- Each beat's R-peak height is today's score on a 60–100 axis. Labelled lines: "Target 90" and "Minimum 70".
- The rhythm quickens as the state worsens: 66 / 78 / 92 / 108 bpm (Stable / Watch / At risk / Below 70).

**Readout**
1. Label "Today · Q1 2027 score to date", plus a blinking live dot.
2. The score, in Space Grotesk 56–76px, coloured by state. This is a stated exception to the No-Shout rule and applies to this monitor only.
3. State chip: icon plus word.
4. One help line for the state.
5. Delta line in plain text with an arrow icon: "Up N since yesterday", "Down N since yesterday" or "No change since yesterday". On the first day of a quarter it reads "New quarter".
6. "Updated HH:MM · recalculates every 5 minutes". HH:MM is the server's `computed_at`, not the time the browser fetched it.
7. Quarter-end line: "Quarter 1 ends Wed, Mar 31 · N days left" (Manila time; the day count includes today). On the last day it reads "ends today". After the quarter ends it is replaced by "Final score", or by "Provisional until <date>" during D15's window.

**Channels:** 6 tiles, each linking to its measure page. Each shows the value, points out of the weight, a Full/Short/Low word and a meter. The target text is hidden under 560px.

## States

| State | Score | Colour | Rhythm |
|---|---|---|---|
| Stable | ≥ 90 | `#46E39A` | 66 bpm |
| Watch | 80–89 | `#FFD25E` | 78 bpm |
| At risk | 70–79 | `#FF9A85` | 92 bpm |
| Below 70 | < 70 | `#FF5A6A` | 108 bpm |

Colour and tempo always come with the state word and icon. Neither is ever the only signal.

Data states:
- **Loading:** an empty grid with "Reading the score…" and no trace.
- **Stale or error:** if the last update is over 15 minutes old, or the fetch failed, show a flat grey trace, "Score not updated since HH:MM" and a Retry button. A live-looking trace never animates over stale data.
- **No data yet:** "Scoring starts when the first deliveries are due" over a flat line.

## Motion

- Only the write head, its glow and the live dot move. No page-load animation.
- Pause/resume is always present (WCAG 2.2.2). It has the fixed label "Pause animation" and uses `aria-pressed`.
  - Pausing stops the head, the glow and the live-dot blink; the live dot stays visible but static.
  - The trace is kept as it was.
  - Data keeps refreshing while paused; only the animation stops.
- No flashing: nothing pulses faster than the beat (≤ 1.8 per second). "Below 70" never flashes the panel.
- With `prefers-reduced-motion`, draw one static full trace, with no head and no pause button, and a static live dot.

## Accessibility

- The section is labelled "Team vital signs".
- The canvas is `role="img"`, labelled e.g. "Team score today 93.6, Stable, up 0.4 since yesterday, updated 10:05". The label updates only when the data changes, never per frame.
- Tile link names include the measure, value, points and state.
- Text on navy is ≥ 4.5:1 (`#93A3D4` minimum).

## Implementation rules (521)

- Client canvas component with `requestAnimationFrame`, no Recharts.
- Stop the loop on unmount, when the tab is hidden (`visibilitychange`) and when the monitor is scrolled out of view (`IntersectionObserver`).
- Scale the canvas for `devicePixelRatio`. Redraw the grid layer on resize (`ResizeObserver`).
- Refresh the data every 5 minutes, only while the tab is visible.

## Responsive

- ≥ 900px: the trace spans the full width, the readout sits beside or above it as in the prototype, and the tiles are in 6 columns (3 under 1180px).
- < 900px: the readout comes first.
- < 560px: tiles in 2 columns, trace capped at 220px, no axis numbers.
