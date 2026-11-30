import { describe, expect, it } from 'vitest';
import { parseLogCsv } from '../core/csv';
import { simulateLog } from '../core/simulate';
import { Store, type Persistence } from './db';

const DAY = 24 * 3600_000;

function memPersistence(): Persistence & { bytes: Uint8Array | null } {
  const p = {
    bytes: null as Uint8Array | null,
    async load() { return p.bytes; },
    async save(b: Uint8Array) { p.bytes = b; },
  };
  return p;
}

describe('Store', () => {
  it('imports a log once; re-import and longer re-import only add new readings', async () => {
    const s = await Store.open();
    const sim = simulateLog({ hours: 4, gap: false, seed: 3 });
    const half = { header: sim.header, readings: sim.readings.slice(0, 60) };

    const a = await s.importLog(half);
    expect(a).toMatchObject({ added: 60, alreadyHad: 0 });
    expect((await s.importLog(half)).added).toBe(0);
    const b = await s.importLog(parseLogCsv(sim.csv));
    expect(b).toMatchObject({ added: 60, alreadyHad: 60, firstNewUtc: sim.readings[60].utc });
  });

  it('keeps readings from a reset box (new log_id, seq restarts) instead of dropping them', async () => {
    const s = await Store.open();
    const one = simulateLog({ hours: 1, gap: false, seed: 1, startUtc: Date.now() - 3 * 3600_000 });
    const two = simulateLog({ hours: 1, gap: false, seed: 2, startUtc: Date.now() - 1 * 3600_000 });
    await s.importLog(one);
    expect((await s.importLog(two)).added).toBe(two.readings.length);
    expect(s.readings('BOX-0042', 0, Date.now())).toHaveLength(one.readings.length + two.readings.length);
  });

  it('accepts corrected times for readings it already has', async () => {
    const s = await Store.open();
    const sim = simulateLog({ hours: 1, gap: false, seed: 4 });
    await s.importLog(sim);
    const moved = sim.readings.map((r) => ({ ...r, utc: r.utc + 3600_000 }));
    expect((await s.importLog({ header: sim.header, readings: moved })).added).toBe(0);
    expect(s.deviceRange(sim.header.device)!.first).toBe(moved[0].utc);
  });

  it('saves, edits and deletes trips, and reads only readings in the window', async () => {
    const s = await Store.open();
    const sim = simulateLog({ hours: 10, gap: false, seed: 5 });
    await s.importLog(sim);
    const from = sim.readings[10].utc;
    const to = sim.readings[20].utc;
    const id = await s.saveTrip({ device: 'BOX-0042', startUtc: from, endUtc: to, label: 'Insulin', notes: '', lowC: 2, highC: 8, intervalS: 120 });
    expect(s.readings('BOX-0042', from, to)).toHaveLength(11);
    await s.saveTrip({ ...s.getTrip(id)!, label: 'Insulin pens' });
    expect(s.listTrips().map((t) => t.label)).toEqual(['Insulin pens']);
    await expect(s.saveTrip({ ...s.getTrip(id)!, endUtc: from })).rejects.toThrow();
    await s.deleteTrip(id);
    expect(s.listTrips()).toEqual([]);
  });

  it('prunes trips and readings older than a year', async () => {
    const s = await Store.open();
    const now = Date.now();
    const old = simulateLog({ hours: 2, gap: false, seed: 1, startUtc: now - 400 * DAY });
    const recent = simulateLog({ hours: 2, gap: false, seed: 2, startUtc: now - 10 * DAY });
    await s.importLog(old);
    await s.importLog(recent);
    const base = { device: 'BOX-0042', label: '', notes: '', lowC: 2, highC: 8, intervalS: 120 };
    await s.saveTrip({ ...base, startUtc: old.readings[0].utc, endUtc: old.readings.at(-1)!.utc });
    await s.saveTrip({ ...base, startUtc: recent.readings[0].utc, endUtc: recent.readings.at(-1)!.utc });
    const r = await s.prune(now);
    expect(r).toEqual({ trips: 1, readings: old.readings.length });
    expect(s.listTrips()).toHaveLength(1);
  });

  it('survives a reload through its persistence', async () => {
    const p = memPersistence();
    const s1 = await Store.open({ persistence: p });
    await s1.importLog(simulateLog({ hours: 1, gap: false, seed: 9 }));
    const s2 = await Store.open({ persistence: p });
    expect(s2.deviceRange('BOX-0042')).not.toBeNull();
    expect(s2.deviceLimits('BOX-0042')).toMatchObject({ lowC: 2, highC: 8, intervalS: 120 });
  });
});
