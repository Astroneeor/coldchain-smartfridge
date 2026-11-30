import { describe, expect, it } from 'vitest';
import { analyze } from './analyze';
import { CsvError, parseLogCsv, toLogCsv } from './csv';
import { simulateLog } from './simulate';
import type { Reading } from './types';

const HDR = '# device=BOX-1,log_id=abc,fw=0.1,interval_s=120,low_c=2.0,high_c=8.0';
const COLS = 'seq,utc,t1,t2,t3,batt_v,state';
const MIN = 60_000;
const T0 = Date.parse('2026-11-20T08:00:00Z');

function r(i: number, t: (number | null)[], extra: Partial<Reading> = {}): Reading {
  return { seq: i + 1, utc: T0 + i * 2 * MIN, t, battV: null, state: null, ...extra };
}
const ok = [4, 4, 4];
const hot = [4, 9.5, 4];
const L = { lowC: 2, highC: 8, intervalS: 120 };

describe('parseLogCsv', () => {
  it('parses header, rows, empty sensor cells and optional columns', () => {
    const p = parseLogCsv(
      [HDR, COLS, '1,2026-11-20T08:00:00Z,4.31,4.12,4.40,4.48,NORMAL', '2,2026-11-20T08:02:00Z,4.33,,4.38,,ALARM'].join('\n'),
    );
    expect(p.header).toMatchObject({ device: 'BOX-1', logId: 'abc', intervalS: 120, lowC: 2, highC: 8, fw: '0.1' });
    expect(p.readings).toHaveLength(2);
    expect(p.readings[1].t).toEqual([4.33, null, 4.38]);
    expect(p.readings[1].battV).toBeNull();
    expect(p.readings[1].state).toBe('ALARM');
  });

  it('accepts files without batt_v and state columns', () => {
    const p = parseLogCsv([HDR, 'seq,utc,t1,t2,t3', '1,2026-11-20T08:00:00Z,4,4,4'].join('\n'));
    expect(p.readings[0]).toMatchObject({ battV: null, state: null });
  });

  it.each([
    ['missing header', [COLS, '1,2026-11-20T08:00:00Z,4,4,4'].join('\n'), /Line 1/],
    ['header without log_id', ['# device=X,interval_s=120,low_c=2,high_c=8', COLS].join('\n'), /log_id/],
    ['missing t3 column', [HDR, 'seq,utc,t1,t2', '1,2026-11-20T08:00:00Z,4,4'].join('\n'), /t3/],
    ['bad temperature', [HDR, COLS, '1,2026-11-20T08:00:00Z,4,abc,4,,'].join('\n'), /Line 3: t2/],
    ['bad time', [HDR, COLS, '1,yesterday,4,4,4,,'].join('\n'), /Line 3: utc/],
    ['duplicate seq', [HDR, COLS, '1,2026-11-20T08:00:00Z,4,4,4,,', '1,2026-11-20T08:02:00Z,4,4,4,,'].join('\n'), /Line 4: seq 1/],
    ['no readings', [HDR, COLS].join('\n'), /no readings/],
  ])('rejects %s', (_, text, msg) => {
    expect(() => parseLogCsv(text)).toThrow(CsvError);
    expect(() => parseLogCsv(text)).toThrow(msg);
  });

  it('round-trips through toLogCsv', () => {
    const sim = simulateLog({ hours: 2, seed: 1 });
    const p = parseLogCsv(sim.csv);
    expect(p.header).toEqual(sim.header);
    expect(p.readings).toEqual(sim.readings);
    expect(toLogCsv(p.header, p.readings)).toBe(sim.csv);
  });
});

describe('analyze', () => {
  it('reports no excursions for an all-in-range trip', () => {
    const a = analyze([r(0, ok), r(1, ok), r(2, ok)], L);
    expect(a.excursions).toEqual([]);
    expect(a.timeOutOfRangeMs).toBe(0);
    expect(a.minC).toBe(4);
  });

  it('ends an excursion at the first of two in-range readings', () => {
    const a = analyze([r(0, ok), r(1, hot), r(2, [4, 11.2, 4]), r(3, ok), r(4, ok), r(5, ok)], L);
    expect(a.excursions).toHaveLength(1);
    const e = a.excursions[0];
    expect(e.start).toBe(T0 + 2 * MIN);
    expect(e.end).toBe(T0 + 6 * MIN);
    expect(e.durationMs).toBe(4 * MIN);
    expect(e.peakC).toBe(11.2);
    expect(e.kinds).toEqual(['high']);
    expect(e.sensors).toEqual([2]);
    expect(e.ongoing).toBe(false);
  });

  it('keeps one excursion when a single in-range reading interrupts it', () => {
    const a = analyze([r(0, hot), r(1, ok), r(2, hot), r(3, ok), r(4, ok)], L);
    expect(a.excursions).toHaveLength(1);
    expect(a.excursions[0].durationMs).toBe(6 * MIN);
  });

  it('treats a missing sensor as out of range, and low temps too', () => {
    const a = analyze([r(0, [4, null, 4]), r(1, [1.5, 4, 4]), r(2, ok), r(3, ok)], L);
    expect(a.excursions[0].kinds.sort()).toEqual(['low', 'missing']);
    expect(a.excursions[0].sensors).toEqual([1, 2]);
    expect(a.excursions[0].lowestC).toBe(1.5);
  });

  it('marks an excursion still open at the last reading as ongoing', () => {
    const a = analyze([r(0, ok), r(1, hot), r(2, hot), r(3, ok)], L);
    expect(a.excursions[0]).toMatchObject({ ongoing: true, end: T0 + 6 * MIN });
  });

  it('counts gaps as unmonitored, not as out of range', () => {
    const rs = [r(0, ok), r(1, hot), r(30, hot), r(31, ok), r(32, ok)];
    const a = analyze(rs, L);
    expect(a.gaps).toHaveLength(1);
    expect(a.unmonitoredMs).toBe(58 * MIN);
    expect(a.excursions[0].durationMs).toBe(62 * MIN - 2 * MIN - 58 * MIN);
    expect(a.missingSeqCount).toBe(28);
  });

  it('records an acknowledgement from the box', () => {
    const a = analyze([r(0, hot, { state: 'ALARM' }), r(1, hot, { state: 'ACKED' }), r(2, ok), r(3, ok)], L);
    expect(a.excursions[0].acked).toBe(true);
  });

  it('finds the excursions the simulator injects', () => {
    const sim = simulateLog({ seed: 42 });
    const a = analyze(sim.readings, L);
    expect(a.excursions.length).toBeGreaterThanOrEqual(3);
    expect(a.gaps.length).toBe(1);
    expect(a.maxC!).toBeGreaterThan(8);
  });
});
