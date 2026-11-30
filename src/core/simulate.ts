/** A fake box, so the app can be used before the firmware exists. */
import { toLogCsv } from './csv';
import type { BoxState, LogHeader, Reading } from './types';

export interface SimOptions {
  device?: string;
  hours?: number;
  intervalS?: number;
  startUtc?: number;
  spikes?: boolean;
  gap?: boolean;
  seed?: number;
}

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

export function simulateLog(opts: SimOptions = {}): { header: LogHeader; readings: Reading[]; csv: string } {
  const {
    device = 'BOX-0042',
    hours = 80,
    intervalS = 120,
    startUtc = Date.now() - hours * 3600_000,
    spikes = true,
    gap = true,
    seed = Date.now(),
  } = opts;
  const rand = rng(seed);
  const n = Math.floor((hours * 3600) / intervalS);
  const header: LogHeader = {
    device,
    logId: Math.floor(rand() * 0xffffffff).toString(16).padStart(8, '0'),
    intervalS,
    lowC: 2,
    highC: 8,
    fw: '0.1-sim',
    extra: {},
  };

  // Events, as fractions of the log: a warm spike (box left in a car), a short
  // cold dip (ice pack contact), a dropped sensor, and a missed-wake gap.
  const warm = { at: 0.35 + rand() * 0.1, len: 0.012 + rand() * 0.01, peak: 5 + rand() * 3 };
  const cold = { at: 0.65 + rand() * 0.1, len: 0.006, depth: 4.2 };
  const dropout = { at: 0.82, len: 3 };
  const gapAt = { at: 0.55, len: 40 };

  const readings: Reading[] = [];
  let seq = 1;
  let acked = false;
  let state: BoxState = 'NORMAL';
  let lastOut = false;
  let inStreak = 0;
  const bias = [0, -0.25, 0.3];

  for (let i = 0; i < n; i++) {
    const f = i / n;
    if (gap && i >= gapAt.at * n && i < gapAt.at * n + gapAt.len) {
      seq++;
      continue;
    }
    const day = Math.sin((i * intervalS * 2 * Math.PI) / 86400) * 0.6;
    const t: (number | null)[] = bias.map((b, s) => {
      let v = 4.6 + day + b + (rand() - 0.5) * 0.3;
      if (spikes) {
        const dw = (f - warm.at) / warm.len;
        if (dw > 0 && dw < 1) v += warm.peak * Math.sin(Math.PI * dw) * (s === 2 ? 1.15 : 1);
        const dc = (f - cold.at) / cold.len;
        if (dc > 0 && dc < 1 && s === 0) v -= cold.depth * Math.sin(Math.PI * dc);
      }
      return Math.round(v * 100) / 100;
    });
    if (spikes && i >= Math.floor(dropout.at * n) && i < Math.floor(dropout.at * n) + dropout.len) t[1] = null;

    const out = t.some((v) => v === null || v < 2 || v > 8);
    if (out) {
      inStreak = 0;
      if (!lastOut && state === 'NORMAL') { state = 'ALARM'; acked = false; }
      // Someone presses the button a while into the warm excursion.
      if (state === 'ALARM' && !acked && rand() < 0.08) { state = 'ACKED'; acked = true; }
    } else if (state !== 'NORMAL') {
      inStreak++;
      state = inStreak >= 2 ? 'NORMAL' : state === 'ACKED' ? 'ACKED' : 'RECOVERED';
    }
    lastOut = out;
    readings.push({
      seq: seq++,
      utc: startUtc + i * intervalS * 1000,
      t,
      battV: Math.round((4.6 - (f * 0.5)) * 100) / 100,
      state,
    });
  }
  return { header, readings, csv: toLogCsv(header, readings) };
}
