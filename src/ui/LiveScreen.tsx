import { useEffect, useState } from 'preact/hooks';
import { LIVE_START, startLive, whereIs, type LiveState, type Where } from '../core/live';

const DEFAULT_URL = 'http://192.168.4.1/log.csv';

const WHERE_TEXT: Record<Where, (lo: number, hi: number) => string> = {
  in: () => 'in range',
  above: (_, hi) => `above ${hi.toFixed(1)} °C`,
  below: (lo) => `below ${lo.toFixed(1)} °C`,
  missing: () => 'no reading',
};

export function LiveScreen() {
  const [url, setUrl] = useState(() => localStorageGet('boxUrl') ?? DEFAULT_URL);
  const [watching, setWatching] = useState<string | null>(null);
  const [live, setLive] = useState<LiveState>(LIVE_START);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    if (!watching) return;
    setLive(LIVE_START);
    return startLive(watching, setLive);
  }, [watching]);

  // So "lost contact 12 s ago" keeps counting between box answers.
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const start = () => {
    localStorageSet('boxUrl', url);
    setWatching(url);
  };

  const r = live.reading;
  const lost = live.status === 'lost';
  const httpsBlock = location.protocol === 'https:' && url.startsWith('http:');

  return (
    <section>
      <a class="back" href="#/">← Trips</a>
      <h1>Live temperatures</h1>
      <p class="muted small">Reads the box's sensors right now. Nothing here is saved to the box's log.</p>

      <div class="card">
        <div class="row" style="margin-top:0">
          <input class="grow" value={url} aria-label="Box address" onInput={(e) => setUrl((e.currentTarget as HTMLInputElement).value)} />
          {watching
            ? <button class="btn" onClick={() => setWatching(null)}>Stop</button>
            : <button class="btn primary" onClick={start}>Show live</button>}
        </div>
        {!watching && <p class="muted small" style="margin-bottom:0">Join the box's Wi-Fi first (hold its button for 3 seconds).</p>}
        {httpsBlock && (
          <p class="error" role="alert">
            This page is on https, and browsers block it from talking to the box's http address. Open the app over
            http, use the installed app, or open <code>http://192.168.4.1</code> on the box's Wi-Fi.
          </p>
        )}
      </div>

      {watching && (
        <div class="card live" aria-live="polite">
          <div class="live-head">
            <h2>{r?.device ?? 'Box'}</h2>
            <span class={`chip ${lost ? 'bad' : live.status === 'live' ? 'ok' : ''}`}>
              {live.status === 'connecting' ? 'Connecting…' : lost ? (live.at ? `Lost contact ${Math.max(0, Math.round((now - live.at) / 1000))} s ago` : 'No contact') : '● Live'}
            </span>
          </div>
          {lost && live.error && <p class="error" role="alert">{live.error}</p>}
          {r && (
            <>
              <div class={`live-temps ${lost ? 'stale' : ''}`}>
                {r.temps.map((t, i) => {
                  const w = whereIs(t, r.lowC, r.highC);
                  return (
                    <div key={i} class={`live-tile ${w === 'in' ? '' : 'out'}`}>
                      <span class="live-name" style={`color:var(--s${i + 1})`}>Sensor {i + 1}</span>
                      <b>{t === null ? '—' : t.toFixed(1)}<small>{t === null ? '' : ' °C'}</small></b>
                      <span class="live-where">{WHERE_TEXT[w](r.lowC, r.highC)}</span>
                    </div>
                  );
                })}
              </div>
              <p class="muted small" style="margin-bottom:0">
                Box state: <b>{r.state}</b> · {r.readings} readings saved
                {r.lastSavedUtc && <> · last at {new Date(r.lastSavedUtc).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}{r.clockOk ? '' : ' (time not sure)'}</>}
                {' '}· next in {r.nextSaveS} s
                {!r.clockOk && ' · clock not set yet'}
                {r.saveErrors > 0 && ` · ${r.saveErrors} FAILED TO SAVE`}
              </p>
            </>
          )}
        </div>
      )}
    </section>
  );
}

function localStorageGet(k: string): string | null {
  try { return localStorage.getItem(k); } catch { return null; }
}
function localStorageSet(k: string, v: string) {
  try { localStorage.setItem(k, v); } catch { /* ignore */ }
}
