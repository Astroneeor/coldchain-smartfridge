import { useMemo, useState } from 'preact/hooks';
import { analyze } from '../core/analyze';
import { go, type ScreenProps } from './App';
import { ExcursionChip } from './bits';
import { Chart, ChartLegend } from './Chart';
import { fmtDuration, fromLocalInput, toLocalInput } from '../core/format';

const HOUR = 3600_000;

type Props = ScreenProps & ({ tripId: number } | { device: string; from: number; to: number });

/** Set (or change) the trip's start and end on the box's timeline. */
export function TripEditor(props: Props) {
  const { store, changed } = props;
  const existing = 'tripId' in props ? store.getTrip(props.tripId) : null;
  const device = existing?.device ?? (props as { device: string }).device;
  const limits = store.deviceLimits(device) ?? { lowC: 2, highC: 8, intervalS: 120 };
  const range = store.deviceRange(device);

  const [start, setStart] = useState(existing?.startUtc ?? (props as { from: number }).from);
  const [end, setEnd] = useState(existing?.endUtc ?? (props as { to: number }).to);
  const [label, setLabel] = useState(existing?.label ?? '');
  const [notes, setNotes] = useState(existing?.notes ?? '');
  const [error, setError] = useState<string | null>(null);

  // Show some context around the window so the user can drag it wider.
  const ctx = useMemo(() => {
    const pad = Math.max(6 * HOUR, (end - start) * 0.25);
    return store.readings(device, Math.min(start, end) - pad, Math.max(start, end) + pad);
  }, [device]);

  const lowC = existing?.lowC ?? limits.lowC;
  const highC = existing?.highC ?? limits.highC;
  const intervalS = existing?.intervalS ?? limits.intervalS;
  const inWindow = useMemo(() => ctx.filter((r) => r.utc >= start && r.utc <= end), [ctx, start, end]);
  const a = useMemo(() => analyze(inWindow, { lowC, highC, intervalS }), [inWindow]);
  const valid = end > start;

  async function save() {
    try {
      const id = await store.saveTrip({ id: existing?.id, device, startUtc: start, endUtc: end, label: label.trim(), notes: notes.trim(), lowC, highC, intervalS });
      changed();
      go(`#/trip/${id}`);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const nudge = (which: 'start' | 'end', ms: number) => (which === 'start' ? setStart((v) => v + ms) : setEnd((v) => v + ms));

  return (
    <section>
      <a class="back" href={existing ? `#/trip/${existing.id}` : '#/'}>← {existing ? 'Back to trip' : 'Trips'}</a>
      <h1>{existing ? 'Edit trip' : 'Set the trip'}</h1>
      <p class="muted">
        The box logs all the time. Set the start and end to match the trip in your shipping paperwork (packed
        → received). Only readings inside the trip are checked.
      </p>

      <div class="card">
        <div class="chart-head">
          <strong>{device}</strong>
          <span class="muted small">Drag across the graph to set the trip (desktop)</span>
        </div>
        <Chart
          readings={ctx}
          lowC={lowC} highC={highC} intervalS={intervalS}
          window={{ start, end }}
          onSelect={(a, b) => { setStart(Math.round(a / 60_000) * 60_000); setEnd(Math.round(b / 60_000) * 60_000); }}
          height={220}
        />
        <ChartLegend />

        <div class="window-grid">
          {(['start', 'end'] as const).map((w) => (
            <label key={w} class="field">
              <span>{w === 'start' ? 'Trip started (packed)' : 'Trip ended (received)'}</span>
              <input type="datetime-local" value={toLocalInput(w === 'start' ? start : end)}
                onChange={(e) => {
                  const v = fromLocalInput((e.currentTarget as HTMLInputElement).value);
                  if (!Number.isNaN(v)) (w === 'start' ? setStart : setEnd)(v);
                }}
              />
              <div class="nudge">
                <button class="btn small" onClick={() => nudge(w, -HOUR)}>−1 h</button>
                <button class="btn small" onClick={() => nudge(w, -10 * 60_000)}>−10 min</button>
                <button class="btn small" onClick={() => nudge(w, 10 * 60_000)}>+10 min</button>
                <button class="btn small" onClick={() => nudge(w, HOUR)}>+1 h</button>
              </div>
            </label>
          ))}
        </div>
        {range && (
          <button class="btn link" onClick={() => { setStart(range.first); setEnd(range.last); }}>
            Use everything this box has logged
          </button>
        )}
        <p class="summary-line">
          {valid ? (
            <>
              {fmtDuration(end - start)} · {a.readingCount} readings · <ExcursionChip count={a.excursions.length} empty={a.readingCount === 0} />
            </>
          ) : (
            <span class="error-text">The end must be after the start.</span>
          )}
        </p>
      </div>

      <div class="card">
        <label class="field">
          <span>Name (optional)</span>
          <input value={label} placeholder="e.g. Insulin delivery, Nov 20" onInput={(e) => setLabel((e.currentTarget as HTMLInputElement).value)} />
        </label>
        <label class="field">
          <span>Notes (optional)</span>
          <textarea rows={2} value={notes} placeholder="Shipment number, who packed it…" onInput={(e) => setNotes((e.currentTarget as HTMLTextAreaElement).value)} />
        </label>
      </div>

      {error && <p class="error">{error}</p>}
      <div class="row end">
        <a class="btn" href={existing ? `#/trip/${existing.id}` : '#/'}>Cancel</a>
        <button class="btn primary" disabled={!valid} onClick={save}>Save trip</button>
      </div>
    </section>
  );
}
