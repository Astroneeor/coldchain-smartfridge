import { useMemo, useState } from 'preact/hooks';
import { analyze } from '../core/analyze';
import { toLogCsv } from '../core/csv';
import { go, type ScreenProps } from './App';
import { ExcursionChip, download } from './bits';
import { Chart, ChartLegend } from './Chart';
import { fmtDate, fmtDateTime, fmtDuration, fmtRange, fmtTemp, fmtTime } from '../core/format';

const DAY = 24 * 3600_000;

export function TripDetail({ store, changed, id, version }: ScreenProps & { id: number }) {
  const trip = useMemo(() => store.getTrip(id), [store, id, version]);
  const readings = useMemo(() => (trip ? store.readings(trip.device, trip.startUtc, trip.endUtc) : []), [trip]);
  const a = useMemo(() => (trip ? analyze(readings, trip) : null), [readings]);
  const [view, setView] = useState<{ start: number; end: number } | undefined>(undefined);

  if (!trip || !a) {
    return (
      <section>
        <a class="back" href="#/">← Trips</a>
        <p>This trip doesn't exist anymore.</p>
      </section>
    );
  }

  // One zoom chip per calendar day the trip touches.
  const days: { start: number; end: number }[] = [];
  for (let d = new Date(trip.startUtc).setHours(0, 0, 0, 0); d < trip.endUtc; d += DAY) {
    const s = Math.max(d, trip.startUtc);
    const e = Math.min(d + DAY, trip.endUtc);
    if (e > s) days.push({ start: s, end: e });
  }

  const exportCsv = () => {
    const lim = store.deviceLimits(trip.device);
    const csv = toLogCsv(
      {
        device: trip.device, logId: lim?.logId ?? 'export', intervalS: trip.intervalS, lowC: trip.lowC, highC: trip.highC, fw: lim?.fw ?? null,
        extra: { trip_start: new Date(trip.startUtc).toISOString(), trip_end: new Date(trip.endUtc).toISOString() },
      },
      readings,
    );
    const day = new Date(trip.startUtc).toISOString().slice(0, 10);
    download(`${trip.device}_${day}_trip.csv`, csv);
  };

  const remove = async () => {
    if (!confirm('Delete this trip? The box readings stay saved, so you can set it again.')) return;
    await store.deleteTrip(trip.id);
    changed();
    go('#/');
  };

  const outOfRange = a.excursions.length > 0;

  return (
    <section>
      <a class="back" href="#/">← Trips</a>
      <div class="title-row">
        <div>
          <h1>{trip.label || 'Untitled trip'}</h1>
          <p class="muted small">{trip.device} · {fmtRange(trip.startUtc, trip.endUtc)}</p>
        </div>
        <ExcursionChip count={a.excursions.length} empty={a.readingCount === 0} />
      </div>

      <div class={`headline ${outOfRange ? 'bad' : 'ok'}`}>
        {a.readingCount === 0
          ? 'No readings were saved for this time window.'
          : outOfRange
            ? <>The box was outside {trip.lowC.toFixed(1)}–{trip.highC.toFixed(1)} °C for <b>{fmtDuration(a.timeOutOfRangeMs)}</b> in {a.excursions.length} excursion{a.excursions.length === 1 ? '' : 's'}.</>
            : <>All readings stayed within {trip.lowC.toFixed(1)}–{trip.highC.toFixed(1)} °C.</>}
        {a.unmonitoredMs > 0 && <> No data for <b>{fmtDuration(a.unmonitoredMs)}</b> (the box missed readings).</>}
      </div>

      <dl class="stats">
        <div><dt>Trip length</dt><dd>{fmtDuration(trip.endUtc - trip.startUtc)}</dd></div>
        <div><dt>Lowest</dt><dd>{fmtTemp(a.minC)}</dd></div>
        <div><dt>Highest</dt><dd>{fmtTemp(a.maxC)}</dd></div>
        <div><dt>Readings</dt><dd>{a.readingCount}<span class="muted small"> every {Math.round(trip.intervalS / 60)} min</span></dd></div>
      </dl>

      <div class="card">
        <div class="zoom" role="group" aria-label="Zoom">
          <button class={`chip-btn ${!view ? 'on' : ''}`} onClick={() => setView(undefined)}>Whole trip</button>
          {days.length > 1 && days.map((d) => (
            <button key={d.start} class={`chip-btn ${view?.start === d.start ? 'on' : ''}`} onClick={() => setView(d)}>
              {fmtDate(d.start)}
            </button>
          ))}
        </div>
        {readings.length > 0 ? (
          <Chart
            readings={readings}
            lowC={trip.lowC} highC={trip.highC} intervalS={trip.intervalS}
            excursions={a.excursions} gaps={a.gaps} view={view}
          />
        ) : <p class="muted">Nothing to plot.</p>}
        <ChartLegend />
        <p class="muted small hint">Drag across the graph to zoom in (double-click to reset).</p>
      </div>

      {a.excursions.length > 0 && (
        <div class="card">
          <h2>Excursions</h2>
          <div class="table-wrap">
            <table class="exc">
              <thead>
                <tr><th>When</th><th>How long</th><th>What</th><th>Sensors</th></tr>
              </thead>
              <tbody>
                {a.excursions.map((e) => (
                  <tr key={e.start} onClick={() => setView({ start: e.start - 2 * 3600_000, end: e.end + 2 * 3600_000 })}>
                    <td class="when">
                      {fmtDateTime(e.start)}
                      <div class="muted small">{e.ongoing ? 'still out at last reading' : `back in range ${fmtTime(e.end)}`}</div>
                    </td>
                    <td data-label="How long">{fmtDuration(e.durationMs)}</td>
                    <td data-label="What">
                      {e.kinds.includes('high') && <div>Up to <b>{fmtTemp(e.peakC)}</b></div>}
                      {e.kinds.includes('low') && <div>Down to <b>{fmtTemp(e.lowestC)}</b></div>}
                      {e.kinds.includes('missing') && <div>Sensor not reading</div>}
                      {e.acked && <div class="muted small">Alarm acknowledged on box</div>}
                    </td>
                    <td data-label="Sensors">{e.sensors.join(', ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p class="muted small hint">Tap a row to zoom the graph to it.</p>
        </div>
      )}

      {trip.notes && <div class="card"><h2>Notes</h2><p>{trip.notes}</p></div>}

      <div class="row">
        <button class="btn" onClick={exportCsv}>Export CSV</button>
        <a class="btn" href={`#/trip/${trip.id}/edit`}>Edit trip</a>
        <button class="btn danger" onClick={remove}>Delete</button>
      </div>

      <p class="disclaimer">
        This is the temperature record from the box. It doesn't tell you whether a medicine is still safe to use.
        If anything was out of range, ask your pharmacist.
      </p>
    </section>
  );
}
