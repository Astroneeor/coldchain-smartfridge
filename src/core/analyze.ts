/**
 * Excursion rule, matching the box's alarm state machine:
 * - a reading is out of range if any sensor is missing, below lowC, or above highC
 * - an excursion starts at the first out-of-range reading
 * - it ends once 2 consecutive in-range readings follow; its end time is the
 *   first of those two (when the temperature actually came back)
 * - readings more than 2 × interval apart leave an "unmonitored" gap, which is
 *   counted as neither in range nor out of range
 */
import type { Excursion, Gap, Reading, TripAnalysis } from './types';

export interface Limits {
  lowC: number;
  highC: number;
  intervalS: number;
}

export function isOutOfRange(r: Reading, { lowC, highC }: Limits): boolean {
  return r.t.some((v) => v === null || v < lowC || v > highC);
}

export function findGaps(readings: Reading[], intervalS: number): Gap[] {
  const gaps: Gap[] = [];
  const limit = 2 * intervalS * 1000;
  for (let i = 1; i < readings.length; i++) {
    if (readings[i].utc - readings[i - 1].utc > limit) {
      gaps.push({ start: readings[i - 1].utc, end: readings[i].utc });
    }
  }
  return gaps;
}

function gapTimeWithin(gaps: Gap[], start: number, end: number): number {
  let ms = 0;
  for (const g of gaps) {
    const s = Math.max(g.start, start);
    const e = Math.min(g.end, end);
    if (e > s) ms += e - s;
  }
  return ms;
}

export function analyze(readings: Reading[], limits: Limits): TripAnalysis {
  const rs = [...readings].sort((a, b) => a.utc - b.utc);
  const gaps = findGaps(rs, limits.intervalS);
  const excursions: Excursion[] = [];

  let minC: number | null = null;
  let maxC: number | null = null;
  let cur: Excursion | null = null;
  let recoverAt: number | null = null; // utc of first in-range reading during recovery
  let inRangeStreak = 0;

  const close = (end: number, ongoing: boolean) => {
    if (!cur) return;
    cur.end = end;
    cur.ongoing = ongoing;
    cur.durationMs = Math.max(0, end - cur.start - gapTimeWithin(gaps, cur.start, end));
    excursions.push(cur);
    cur = null;
  };

  for (const r of rs) {
    for (const v of r.t) {
      if (v === null) continue;
      if (minC === null || v < minC) minC = v;
      if (maxC === null || v > maxC) maxC = v;
    }

    if (isOutOfRange(r, limits)) {
      inRangeStreak = 0;
      recoverAt = null;
      if (!cur) {
        cur = {
          start: r.utc, end: r.utc, ongoing: true, durationMs: 0,
          peakC: null, lowestC: null, kinds: [], sensors: [], acked: false,
        };
      }
      r.t.forEach((v, i) => {
        let kind: 'high' | 'low' | 'missing' | null = null;
        if (v === null) kind = 'missing';
        else if (v > limits.highC) kind = 'high';
        else if (v < limits.lowC) kind = 'low';
        if (!kind) return;
        if (!cur!.kinds.includes(kind)) cur!.kinds.push(kind);
        if (!cur!.sensors.includes(i + 1)) cur!.sensors.push(i + 1);
      });
      for (const v of r.t) {
        if (v === null) continue;
        if (cur.peakC === null || v > cur.peakC) cur.peakC = v;
        if (cur.lowestC === null || v < cur.lowestC) cur.lowestC = v;
      }
      if (r.state === 'ACKED') cur.acked = true;
    } else if (cur) {
      if (inRangeStreak === 0) recoverAt = r.utc;
      inRangeStreak++;
      if (r.state === 'ACKED') cur.acked = true;
      if (inRangeStreak >= 2) {
        close(recoverAt!, false);
        inRangeStreak = 0;
        recoverAt = null;
      }
    }
  }
  if (cur) {
    // Still out of range (or only one in-range reading) at the end of the window.
    close(rs[rs.length - 1].utc, true);
  }
  for (const e of excursions) e.sensors.sort();

  let missingSeqCount = 0;
  const bySeq = [...rs].sort((a, b) => a.seq - b.seq);
  for (let i = 1; i < bySeq.length; i++) {
    const d = bySeq[i].seq - bySeq[i - 1].seq;
    if (d > 1) missingSeqCount += d - 1;
  }

  return {
    readingCount: rs.length,
    firstUtc: rs[0]?.utc ?? null,
    lastUtc: rs[rs.length - 1]?.utc ?? null,
    minC,
    maxC,
    excursions,
    timeOutOfRangeMs: excursions.reduce((s, e) => s + e.durationMs, 0),
    gaps,
    unmonitoredMs: gaps.reduce((s, g) => s + (g.end - g.start), 0),
    missingSeqCount,
  };
}
