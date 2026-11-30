import { expect, it } from 'vitest';
import { clampRange, timeTicks, zoomRange } from './zoom';

const B = { start: 0, end: 1000 };
it('zooms in around the anchor', () => expect(zoomRange(B, 2, 250, B, 10)).toEqual({ start: 125, end: 625 }));
it('never zooms past the minimum span', () => {
  const r = zoomRange(B, 1e6, 500, B, 10);
  expect(r.end - r.start).toBe(10);
});
it('zooming out stops at the full range', () => expect(zoomRange({ start: 400, end: 500 }, 0.001, 450, B, 10)).toEqual(B));
it('panning past an edge keeps the span', () => expect(clampRange({ start: -300, end: -100 }, B, 10)).toEqual({ start: 0, end: 200 }));
it('copes with data shorter than the minimum span', () => expect(zoomRange({ start: 0, end: 5 }, 2, 1, { start: 0, end: 5 }, 10)).toEqual({ start: 0, end: 5 }));
it.each([10, 60, 600, 4800, 10080])('gives sensible ticks for %i minutes', (m) => {
  const start = new Date(2026, 10, 10, 8, 7).getTime();
  const ticks = timeTicks({ start, end: start + m * 60_000 }, 5);
  expect(ticks.length).toBeGreaterThanOrEqual(1);
  expect(ticks.length).toBeLessThanOrEqual(6);
  expect(ticks.every((t) => t >= start && t <= start + m * 60_000)).toBe(true);
});
