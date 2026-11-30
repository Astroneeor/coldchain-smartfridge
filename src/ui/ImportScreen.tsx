import { useState } from 'preact/hooks';
import { CsvError, parseLogCsv } from '../core/csv';
import { simulateLog } from '../core/simulate';
import type { ParsedLog } from '../core/types';
import { go, type ScreenProps } from './App';
import { fmtRange } from '../core/format';

const DEFAULT_URL = 'http://192.168.4.1/log.csv';

export function ImportScreen({ store, changed }: ScreenProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; device: string } | null>(null);
  const [url, setUrl] = useState(() => localStorageGet('boxUrl') ?? DEFAULT_URL);

  async function ingest(getLog: () => Promise<ParsedLog>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const log = await getLog();
      const r = await store.importLog(log);
      changed();
      if (r.added > 0) {
        go(`#/new?device=${encodeURIComponent(r.device)}&from=${r.firstNewUtc}&to=${r.lastNewUtc}`);
      } else {
        setNotice({ text: `No new data from ${r.device} since the last sync (${r.alreadyHad} readings already saved).`, device: r.device });
      }
    } catch (e) {
      setError(e instanceof CsvError ? `This file isn't a valid box log. ${e.message}` : `Couldn't import: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  const fromFile = (f: File) => ingest(async () => parseLogCsv(await f.text()));

  const fromBox = () =>
    ingest(async () => {
      localStorageSet('boxUrl', url);
      let res: Response;
      try {
        res = await fetch(url, { cache: 'no-store' });
      } catch {
        throw new Error(
          location.protocol === 'https:' && url.startsWith('http:')
            ? "this page is on https, and browsers block it from talking to the box's http address. Download the CSV from the box instead and open the file."
            : "couldn't reach the box. Check that this device is on the box's Wi-Fi.",
        );
      }
      if (!res.ok) throw new Error(`the box answered ${res.status} ${res.statusText}`);
      return parseLogCsv(await res.text());
    });

  const fromSim = (hours: number) => ingest(async () => simulateLog({ hours }));

  const range = notice ? store.deviceRange(notice.device) : null;

  return (
    <section>
      <a class="back" href="#/">← Trips</a>
      <h1>Get data from box</h1>

      {error && <p class="error" role="alert">{error}</p>}
      {notice && (
        <div class="notice">
          <p>{notice.text}</p>
          {range && (
            <a class="btn" href={`#/new?device=${encodeURIComponent(notice.device)}&from=${range.first}&to=${range.last}`}>
              Make a trip from saved readings ({fmtRange(range.first, range.last)})
            </a>
          )}
        </div>
      )}

      <div class="card">
        <h2>Open the box's CSV file</h2>
        <ol class="steps">
          <li>Hold the box's button for 3 seconds until the light blinks.</li>
          <li>On this phone or computer, join the box's Wi-Fi network.</li>
          <li>Open the page that appears and tap <b>Download CSV</b>.</li>
          <li>Choose that file below.</li>
        </ol>
        <label class={`drop ${busy ? 'busy' : ''}`}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const f = e.dataTransfer?.files[0];
            if (f) fromFile(f);
          }}
        >
          <input type="file" accept=".csv,text/csv,text/plain" disabled={busy}
            onChange={(e) => {
              const f = (e.currentTarget as HTMLInputElement).files?.[0];
              if (f) fromFile(f);
              (e.currentTarget as HTMLInputElement).value = '';
            }}
          />
          <span>{busy ? 'Importing…' : 'Choose CSV file or drop it here'}</span>
        </label>
      </div>

      <details class="card">
        <summary><h2>Pull straight from the box</h2></summary>
        <p class="muted small">
          While connected to the box's Wi-Fi. Works when this app is opened over <code>http://</code> or as an
          installed app; browsers block it from <code>https://</code> pages.
        </p>
        <div class="row">
          <input class="grow" value={url} onInput={(e) => setUrl((e.currentTarget as HTMLInputElement).value)} />
          <button class="btn" disabled={busy} onClick={fromBox}>Fetch</button>
        </div>
      </details>

      <details class="card">
        <summary><h2>Simulated box (demo)</h2></summary>
        <p class="muted small">
          Generates a log with a warm spike, a cold dip, a sensor dropout and a missed-wake gap, so you can see
          the app before the hardware is ready.
        </p>
        <div class="row">
          <button class="btn" disabled={busy} onClick={() => fromSim(24)}>1-day log</button>
          <button class="btn" disabled={busy} onClick={() => fromSim(80)}>80-hour log</button>
          <button class="btn" disabled={busy} onClick={() => fromSim(24 * 7)}>1-week log</button>
        </div>
      </details>
    </section>
  );
}

function localStorageGet(k: string): string | null {
  try { return localStorage.getItem(k); } catch { return null; }
}
function localStorageSet(k: string, v: string) {
  try { localStorage.setItem(k, v); } catch { /* ignore */ }
}
