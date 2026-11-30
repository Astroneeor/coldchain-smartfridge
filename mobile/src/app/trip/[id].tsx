import * as Sharing from 'expo-sharing';
import { File, Paths } from 'expo-file-system';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { analyze } from '@core/analyze';
import { toLogCsv } from '@core/csv';
import { fmtDate, fmtDateTime, fmtDuration, fmtRange, fmtTemp, fmtTime } from '@core/format';
import { Chart, ChartLegend } from '@/components/Chart';
import { Banner, Button, Card, ExcursionChip, H1, H2, Pill, Row, Screen, T } from '@/components/ui';
import { useLoad, useStore } from '@/lib/StoreContext';
import { useTheme } from '@/lib/theme';

const DAY = 24 * 3600_000;

async function shareCsv(filename: string, csv: string) {
  if (Platform.OS === 'web') {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = filename;
    a.click();
    return;
  }
  const f = new File(Paths.cache, filename);
  if (f.exists) f.delete();
  f.create();
  f.write(csv);
  await Sharing.shareAsync(f.uri, { mimeType: 'text/csv', UTI: 'public.comma-separated-values-text', dialogTitle: filename });
}

function confirm(message: string): Promise<boolean> {
  if (Platform.OS === 'web') return Promise.resolve(window.confirm(message));
  return new Promise((resolve) =>
    Alert.alert('Delete trip?', message, [
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
      { text: 'Delete', style: 'destructive', onPress: () => resolve(true) },
    ]),
  );
}

export default function TripScreen() {
  const c = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { store, changed } = useStore();
  const [view, setViewRange] = useState<{ start: number; end: number } | undefined>();
  const [viewKey, setViewKey] = useState(0);
  const [zoomed, setZoomed] = useState(false);
  const setView = (v: { start: number; end: number } | undefined) => {
    setViewRange(v);
    setViewKey((k) => k + 1); // also drops a pinch-zoom when the same button is tapped again
  };

  const data = useLoad(async (s) => {
    const trip = await s.getTrip(Number(id));
    if (!trip) return null;
    const readings = await s.readings(trip.device, trip.startUtc, trip.endUtc);
    return { trip, readings, a: analyze(readings, trip) };
  }, [id]);

  if (data === undefined) return <Screen><T muted>Loading…</T></Screen>;
  if (data === null) return <Screen><T>This trip doesn't exist anymore.</T></Screen>;
  const { trip, readings, a } = data;

  const days: { start: number; end: number }[] = [];
  for (let d = new Date(trip.startUtc).setHours(0, 0, 0, 0); d < trip.endUtc; d += DAY) {
    const s = Math.max(d, trip.startUtc);
    const e = Math.min(d + DAY, trip.endUtc);
    if (e > s) days.push({ start: s, end: e });
  }

  const exportCsv = async () => {
    const lim = await store.deviceLimits(trip.device);
    const csv = toLogCsv(
      {
        device: trip.device, logId: lim?.logId ?? 'export', fw: lim?.fw ?? null,
        intervalS: trip.intervalS, lowC: trip.lowC, highC: trip.highC,
        extra: { trip_start: new Date(trip.startUtc).toISOString(), trip_end: new Date(trip.endUtc).toISOString() },
      },
      readings,
    );
    await shareCsv(`${trip.device}_${new Date(trip.startUtc).toISOString().slice(0, 10)}_trip.csv`, csv);
  };

  const remove = async () => {
    if (!(await confirm('The box readings stay saved, so you can set the trip again.'))) return;
    await store.deleteTrip(trip.id);
    changed();
    router.back();
  };

  const out = a.excursions.length > 0;
  const range = `${trip.lowC.toFixed(1)}–${trip.highC.toFixed(1)} °C`;

  return (
    <Screen>
      <Stack.Screen options={{ title: trip.label || 'Trip' }} />
      <View style={{ gap: 4 }}>
        <H1>{trip.label || 'Untitled trip'}</H1>
        <T muted small>{trip.device} · {fmtRange(trip.startUtc, trip.endUtc)}</T>
        <View style={{ marginTop: 4 }}><ExcursionChip count={a.excursions.length} empty={a.readingCount === 0} /></View>
      </View>

      <Banner kind={a.readingCount === 0 ? 'info' : out ? 'bad' : 'ok'}>
        <T>
          {a.readingCount === 0
            ? 'No readings were saved for this time window.'
            : out
              ? `The box was outside ${range} for ${fmtDuration(a.timeOutOfRangeMs)} in ${a.excursions.length} excursion${a.excursions.length === 1 ? '' : 's'}.`
              : `All readings stayed within ${range}.`}
          {a.unmonitoredMs > 0 ? ` No data for ${fmtDuration(a.unmonitoredMs)} (the box missed readings).` : ''}
        </T>
      </Banner>

      <View style={styles.stats}>
        {[
          ['Trip length', fmtDuration(trip.endUtc - trip.startUtc)],
          ['Lowest', fmtTemp(a.minC)],
          ['Highest', fmtTemp(a.maxC)],
          ['Readings', `${a.readingCount}`],
        ].map(([k, v]) => (
          <View key={k} style={[styles.stat, { backgroundColor: c.surface, borderColor: c.line }]}>
            <T muted small>{k}</T>
            <T bold style={{ fontSize: 19 }}>{v}</T>
          </View>
        ))}
      </View>

      <Card>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
          <Pill label="Whole trip" on={!view && !zoomed} onPress={() => setView(undefined)} />
          {days.length > 1 && days.map((d) => (
            <Pill key={d.start} label={fmtDate(d.start)} on={!zoomed && view?.start === d.start && view.end === d.end} onPress={() => setView(d)} />
          ))}
        </ScrollView>
        {readings.length > 0 ? (
          <Chart readings={readings} lowC={trip.lowC} highC={trip.highC} intervalS={trip.intervalS} excursions={a.excursions} gaps={a.gaps} view={view} viewKey={viewKey} onZoomed={setZoomed} />
        ) : <T muted>Nothing to plot.</T>}
        <ChartLegend />
      </Card>

      {out && (
        <Card>
          <H2>Excursions</H2>
          <T muted small>Tap one to zoom the graph to it.</T>
          {a.excursions.map((e) => (
            <Pressable
              key={e.start}
              onPress={() => setView({ start: e.start - 2 * 3600_000, end: e.end + 2 * 3600_000 })}
              style={({ pressed }) => [styles.exc, { borderTopColor: c.line, opacity: pressed ? 0.6 : 1 }]}
            >
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                <T bold>{fmtDateTime(e.start)}</T>
                <T bold style={{ color: c.bad }}>{fmtDuration(e.durationMs)}</T>
              </View>
              <T muted small>{e.ongoing ? 'Still out of range at the last reading' : `Back in range at ${fmtTime(e.end)}`}</T>
              {e.kinds.includes('high') && <T small>Up to <T small bold>{fmtTemp(e.peakC)}</T></T>}
              {e.kinds.includes('low') && <T small>Down to <T small bold>{fmtTemp(e.lowestC)}</T></T>}
              {e.kinds.includes('missing') && <T small>A sensor stopped reading</T>}
              <T muted small>Sensor{e.sensors.length > 1 ? 's' : ''} {e.sensors.join(', ')}{e.acked ? ' · alarm acknowledged on the box' : ''}</T>
            </Pressable>
          ))}
        </Card>
      )}

      {!!trip.notes && <Card><H2>Notes</H2><T>{trip.notes}</T></Card>}

      <Row>
        <Button title="Export CSV" onPress={exportCsv} />
        <Button title="Edit trip" onPress={() => router.push({ pathname: '/trip/edit', params: { id: String(trip.id) } })} />
        <Button title="Delete" kind="danger" onPress={remove} />
      </Row>

      <View style={[styles.disclaimer, { borderTopColor: c.line }]}>
        <T muted small>
          This is the temperature record from the box. It doesn't tell you whether a medicine is still safe to use. If
          anything was out of range, ask your pharmacist.
        </T>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  stats: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  stat: { flexGrow: 1, flexBasis: '45%', borderWidth: 1, borderRadius: 14, padding: 12 },
  exc: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10, marginTop: 4, gap: 2 },
  disclaimer: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 12, marginTop: 8 },
});
