import { afterEach, describe, expect, it, vi } from 'vitest';
import { LiveError, boxBaseUrl, whereIs, parseLive, startLive, type LiveState } from './live';

// What firmware/ColdChainBox/ColdChainBox.ino sends for GET /live.json
const BOX_ANSWER = {
  live: [6.55, 6.77, null],
  alarm: true,
  status: {
    device: 'BOX-4C1C', log_id: '297e50b6', fw: '0.1', readings: 212, state: 'ALARM', clock_ok: true,
    now: 1795000000, last_utc: '2026-12-01T06:45:41Z', last: [6.55, 6.77, 7.56], interval_s: 120,
    low_c: 2.0, high_c: 8.0, flash_free: 1000000, uptime_s: 99, next_s: 57, save_errors: 0,
  },
};

describe('parseLive', () => {
  it('reads what the firmware sends', () => {
    const r = parseLive(BOX_ANSWER);
    expect(r).toMatchObject({
      device: 'BOX-4C1C', temps: [6.55, 6.77, null], outOfRange: true, state: 'ALARM',
      lowC: 2, highC: 8, clockOk: true, readings: 212, lastSavedUtc: '2026-12-01T06:45:41Z', nextSaveS: 57,
    });
  });
  it('treats a missing sensor as missing, never as 0', () => {
    expect(parseLive(BOX_ANSWER).temps[2]).toBeNull();
  });
  it('copes with nothing saved yet and a negative countdown', () => {
    const r = parseLive({ live: [4, 4, 4], alarm: false, status: { ...BOX_ANSWER.status, last_utc: '', next_s: -3 } });
    expect(r.lastSavedUtc).toBeNull();
    expect(r.nextSaveS).toBe(0);
  });
  it('rejects something that is not a box', () => {
    expect(() => parseLive({ hello: 1 })).toThrow(LiveError);
    expect(() => parseLive(null)).toThrow(LiveError);
  });
});

it('places a temperature against the limits', () => {
  expect([8.0, 2.0, 5, 8.01, 1.99, null].map((t) => whereIs(t, 2, 8))).toEqual(['in', 'in', 'in', 'above', 'below', 'missing']);
});

it.each([
  ['http://192.168.4.1/log.csv', 'http://192.168.4.1'],
  ['http://192.168.4.1/log.csv?dl=1', 'http://192.168.4.1'],
  ['http://192.168.4.1/', 'http://192.168.4.1'],
  ['http://192.168.4.1', 'http://192.168.4.1'],
  [' http://box.local/live.json ', 'http://box.local'],
])('finds the box address in %s', (url, base) => expect(boxBaseUrl(url)).toBe(base));

describe('startLive', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const answer = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => body });

  it('polls, reports lost contact, recovers, and stops', async () => {
    vi.useFakeTimers();
    const calls: string[] = [];
    let up = true;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push(url);
      if (!up) throw new TypeError('network down');
      return answer(BOX_ANSWER);
    }));
    const seen: LiveState[] = [];
    const stop = startLive('http://192.168.4.1/log.csv', (s) => seen.push(s), { everyMs: 1000 });

    await vi.advanceTimersByTimeAsync(0);
    expect(seen.at(-1)).toMatchObject({ status: 'live' });
    expect(calls).toEqual(['http://192.168.4.1/live.json']);  // clock is ok: no /time call

    up = false;
    await vi.advanceTimersByTimeAsync(1000);
    expect(seen.at(-1)).toMatchObject({ status: 'lost' });
    expect(seen.at(-1)!.reading?.temps).toEqual([6.55, 6.77, null]);  // last known values are kept

    up = true;
    await vi.advanceTimersByTimeAsync(1000);
    expect(seen.at(-1)).toMatchObject({ status: 'live', error: null });

    stop();
    const n = calls.length;
    await vi.advanceTimersByTimeAsync(5000);
    expect(calls.length).toBe(n);
  });

  it("gives the box this device's time when its clock isn't set", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) =>
      answer(url.endsWith('/time') ? {} : { ...BOX_ANSWER, status: { ...BOX_ANSWER.status, clock_ok: false } }));
    vi.stubGlobal('fetch', fetchMock);
    const stop = startLive('http://192.168.4.1', () => undefined, { everyMs: 1000 });
    await vi.advanceTimersByTimeAsync(0);
    stop();
    const post = fetchMock.mock.calls.find(([u]) => u.endsWith('/time'));
    expect(post).toBeTruthy();
    expect(post![1]?.method).toBe('POST');
  });
});
