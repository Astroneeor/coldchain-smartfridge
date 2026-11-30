// A real log dumped from the board (firmware/sample-from-board.csv) must parse in the app.
import { expect, it } from 'vitest';
import sample from '../../firmware/sample-from-board.csv?raw';
import { parseLogCsv } from './csv';

it('parses a log dumped from the real board', () => {
  const p = parseLogCsv(sample);
  expect(p.header.device).toMatch(/^BOX-/);
  expect(p.readings.length).toBeGreaterThan(3);
  expect(p.readings.every((r) => r.t.every((v) => v !== null))).toBe(true);
});
