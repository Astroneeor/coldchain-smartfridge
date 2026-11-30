import { useMemo } from 'preact/hooks';
import { analyze } from '../core/analyze';
import type { ScreenProps } from './App';
import { ExcursionChip } from './bits';
import { fmtDuration, fmtRange } from '../core/format';

export function TripsList({ store, version }: ScreenProps) {
  const trips = useMemo(
    () =>
      store.listTrips().map((t) => ({
        trip: t,
        a: analyze(store.readings(t.device, t.startUtc, t.endUtc), t),
      })),
    [store, version],
  );

  if (trips.length === 0) {
    return (
      <section class="empty">
        <h1>No trips yet</h1>
        <p class="muted">
          When a box arrives, download its log from the box's Wi-Fi page and open it here. You can also try
          the app with a simulated box.
        </p>
        <a class="btn primary" href="#/import">Get data from box</a>
      </section>
    );
  }

  return (
    <section>
      <h1>Trips</h1>
      <p class="muted small">Kept on this device for one year.</p>
      <ul class="trip-list">
        {trips.map(({ trip, a }) => (
          <li key={trip.id}>
            <a href={`#/trip/${trip.id}`} class="trip-row">
              <div>
                <div class="trip-title">{trip.label || 'Untitled trip'}</div>
                <div class="muted small">
                  {trip.device} · {fmtRange(trip.startUtc, trip.endUtc)} · {fmtDuration(trip.endUtc - trip.startUtc)}
                </div>
              </div>
              <ExcursionChip count={a.excursions.length} empty={a.readingCount === 0} />
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
