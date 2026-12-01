/**
 * Live readings from the box: GET <box>/live.json reads the sensors right now (nothing is saved to
 * the log). Used by the web app and the Expo app, so it must not touch the DOM or React Native.
 *
 * live.json: {"live":[t1,t2,t3],"alarm":bool,"status":{device,state,clock_ok,readings,last_utc,
 *             interval_s,low_c,high_c,next_s,save_errors,...}}   (null = sensor missing)
 */

export interface LiveReading {
  device: string;
  /** Right-now temperatures in °C for t1..t3; null = that sensor isn't answering. */
  temps: (number | null)[];
  /** The box's own verdict for this instant: out of range, or a sensor missing. */
  outOfRange: boolean;
  /** NORMAL / ALARM / RECOVERED / ACKED, as the box reports it. */
  state: string;
  lowC: number;
  highC: number;
  clockOk: boolean;
  /** Readings saved in the log so far. */
  readings: number;
  /** ISO time of the last saved reading, if any. */
  lastSavedUtc: string | null;
  /** Seconds until the next saved reading. */
  nextSaveS: number;
  saveErrors: number;
}

export class LiveError extends Error {}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function parseLive(raw: unknown): LiveReading {
  const o = raw as { live?: unknown; alarm?: unknown; status?: Record<string, unknown> } | null;
  if (!o || !Array.isArray(o.live) || !o.status || typeof o.status !== 'object') {
    throw new LiveError("this doesn't look like a box (no live readings in the answer)");
  }
  const s = o.status;
  return {
    device: String(s.device ?? 'box'),
    temps: o.live.map(num),
    outOfRange: o.alarm === true,
    state: String(s.state ?? ''),
    lowC: num(s.low_c) ?? 2,
    highC: num(s.high_c) ?? 8,
    clockOk: s.clock_ok === true,
    readings: num(s.readings) ?? 0,
    lastSavedUtc: typeof s.last_utc === 'string' && s.last_utc ? s.last_utc : null,
    nextSaveS: Math.max(0, num(s.next_s) ?? 0),
    saveErrors: num(s.save_errors) ?? 0,
  };
}

export type Where = 'in' | 'above' | 'below' | 'missing';

/** Where one sensor's temperature sits against the limits (the limits themselves count as in range). */
export function whereIs(t: number | null, lowC: number, highC: number): Where {
  if (t === null) return 'missing';
  return t > highC ? 'above' : t < lowC ? 'below' : 'in';
}

/** "http://192.168.4.1/log.csv" or "http://192.168.4.1/" -> "http://192.168.4.1" */
export function boxBaseUrl(url: string): string {
  return url.trim().replace(/\/(log\.csv|live\.json|status\.json)?(\?.*)?$/, '');
}

export type LiveStatus = 'connecting' | 'live' | 'lost';

export interface LiveState {
  status: LiveStatus;
  /** The latest answer. Kept while status is 'lost' so the screen can say how old it is. */
  reading: LiveReading | null;
  /** Date.now() of the latest answer. */
  at: number | null;
  /** Why the last attempt failed, when status is 'lost'. */
  error: string | null;
}

export const LIVE_START: LiveState = { status: 'connecting', reading: null, at: null, error: null };

async function getJson(url: string, init: RequestInit | undefined, timeoutMs: number): Promise<unknown> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ctl.signal });
    if (!res.ok) throw new LiveError(`the box answered ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Polls the box every `everyMs` and reports each change. If the box doesn't have a real time yet
 * (no RTC), gives it this device's time, like the box's own page does. Returns a function that stops it.
 */
export function startLive(
  url: string,
  onChange: (s: LiveState) => void,
  { everyMs = 2000, timeoutMs = 5000 }: { everyMs?: number; timeoutMs?: number } = {},
): () => void {
  const base = boxBaseUrl(url);
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let state: LiveState = LIVE_START;
  const emit = (s: LiveState) => {
    state = s;
    if (!stopped) onChange(s);
  };

  async function tick() {
    try {
      const reading = parseLive(await getJson(`${base}/live.json`, { cache: 'no-store' }, timeoutMs));
      emit({ status: 'live', reading, at: Date.now(), error: null });
      if (!reading.clockOk) {
        await getJson(`${base}/time`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: String(Math.floor(Date.now() / 1000)) }, timeoutMs).catch(() => undefined);
      }
    } catch (e) {
      const why = e instanceof LiveError ? e.message : "couldn't reach the box. Check that this device is on the box's Wi-Fi.";
      emit({ ...state, status: 'lost', error: why });
    }
    if (!stopped) timer = setTimeout(tick, everyMs);
  }

  tick();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
