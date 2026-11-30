/** Time-range math for zooming a graph. Pure, so it can be unit-tested. */
export interface Range { start: number; end: number }

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 180, 360, 720].map((m) => m * MIN);

/** Keeps a range inside `bounds`, no shorter than `minSpan`, without changing its length otherwise. */
export function clampRange(r: Range, bounds: Range, minSpan: number): Range {
  const full = bounds.end - bounds.start;
  const span = Math.min(full, Math.max(Math.min(minSpan, full), r.end - r.start));
  const mid = (r.start + r.end) / 2;
  const start = Math.min(bounds.end - span, Math.max(bounds.start, mid - span / 2));
  return { start, end: start + span };
}

/** Zooms by `factor` (>1 = in), keeping `anchor` at the same place on screen. */
export function zoomRange(r: Range, factor: number, anchor: number, bounds: Range, minSpan: number): Range {
  const full = bounds.end - bounds.start;
  const span = Math.min(full, Math.max(Math.min(minSpan, full), (r.end - r.start) / factor));
  const frac = (anchor - r.start) / Math.max(1, r.end - r.start);
  const start = anchor - frac * span;
  return clampRange({ start, end: start + span }, bounds, minSpan);
}

/** Round local-time tick positions: at most about `maxTicks` of them. */
export function timeTicks(r: Range, maxTicks: number): number[] {
  const span = r.end - r.start;
  const out: number[] = [];
  const midnight = new Date(r.start);
  midnight.setHours(0, 0, 0, 0);
  const step = STEPS.find((s) => span / s <= maxTicks);
  if (step) {
    for (let t = midnight.getTime() + Math.ceil((r.start - midnight.getTime()) / step) * step; t <= r.end; t += step) out.push(t);
    return out;
  }
  const every = Math.max(1, Math.ceil(span / DAY / maxTicks));
  for (const d = midnight; d.getTime() <= r.end; d.setDate(d.getDate() + every)) if (d.getTime() >= r.start) out.push(d.getTime());
  return out;
}
