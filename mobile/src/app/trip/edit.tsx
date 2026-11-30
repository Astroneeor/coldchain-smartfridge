/**
 * Set (or change) a trip's start and end on the box's timeline.
 * Route params: ?id=<trip id> to edit, or ?device=&from=&to= for a new trip.
 * On a phone: drag along the graph, then tap "Set start here" / "Set end here".
 */
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { analyze } from '@core/analyze';
import { fmtDateTime, fmtDuration } from '@core/format';
import type { Reading } from '@core/types';
import { Chart, ChartLegend } from '@/components/Chart';
import { Banner, Button, Card, ExcursionChip, H2, Row, Screen, T } from '@/components/ui';
import { useStore } from '@/lib/StoreContext';
import type { Trip } from '@/lib/store';
import { useTheme } from '@/lib/theme';

const HOUR = 3600_000;
const MIN = 60_000;

interface Loaded {
  existing: Trip | null;
  device: string;
  ctx: Reading[];
  lowC: number;
  highC: number;
  intervalS: number;
  range: { first: number; last: number } | null;
}

export default function TripEditScreen() {
  const c = useTheme();
  const params = useLocalSearchParams<{ id?: string; device?: string; from?: string; to?: string }>();
  const { store, changed } = useStore();
  const [data, setData] = useState<Loaded | null>(null);
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState(0);
  const [label, setLabel] = useState('');
  const [notes, setNotes] = useState('');
  const [scrub, setScrub] = useState<Reading | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const existing = params.id ? await store.getTrip(Number(params.id)) : null;
      const device = existing?.device ?? params.device ?? '';
      const s = existing?.startUtc ?? Number(params.from);
      const e = existing?.endUtc ?? Number(params.to);
      const lim = await store.deviceLimits(device);
      // Show context around the window so it can be widened.
      const pad = Math.max(6 * HOUR, (e - s) * 0.25);
      const ctx = await store.readings(device, s - pad, e + pad);
      setData({
        existing, device, ctx,
        lowC: existing?.lowC ?? lim?.lowC ?? 2,
        highC: existing?.highC ?? lim?.highC ?? 8,
        intervalS: existing?.intervalS ?? lim?.intervalS ?? 120,
        range: await store.deviceRange(device),
      });
      setStart(s);
      setEnd(e);
      setLabel(existing?.label ?? '');
      setNotes(existing?.notes ?? '');
    })().catch((e) => setError(String(e)));
  }, [params.id, params.device, params.from, params.to]);

  const a = useMemo(
    () => (data ? analyze(data.ctx.filter((r) => r.utc >= start && r.utc <= end), data) : null),
    [data, start, end],
  );

  if (!data || !a) return <Screen>{error ? <T style={{ color: c.bad }}>{error}</T> : <T muted>Loading…</T>}</Screen>;
  const valid = end > start;

  const save = async () => {
    try {
      const id = await store.saveTrip({
        id: data.existing?.id, device: data.device, startUtc: start, endUtc: end,
        label: label.trim(), notes: notes.trim(), lowC: data.lowC, highC: data.highC, intervalS: data.intervalS,
      });
      changed();
      if (data.existing) router.back();
      else router.replace({ pathname: '/trip/[id]', params: { id: String(id) } });
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const edge = (which: 'start' | 'end') => {
    const v = which === 'start' ? start : end;
    const set = which === 'start' ? setStart : setEnd;
    return (
      <View style={styles.edge}>
        <T muted small bold>{which === 'start' ? 'Trip started (packed)' : 'Trip ended (received)'}</T>
        <T bold style={{ fontSize: 18 }}>{fmtDateTime(v)}</T>
        <Row>
          <Button small title="−1 h" onPress={() => set(v - HOUR)} />
          <Button small title="−10 min" onPress={() => set(v - 10 * MIN)} />
          <Button small title="+10 min" onPress={() => set(v + 10 * MIN)} />
          <Button small title="+1 h" onPress={() => set(v + HOUR)} />
        </Row>
      </View>
    );
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: data.existing ? 'Edit trip' : 'Set the trip' }} />
      <T muted>
        The box logs all the time. Set the start and end to match the trip in your shipping paperwork. Only readings
        inside the trip are checked.
      </T>

      <Card>
        <T bold>{data.device}</T>
        <Chart readings={data.ctx} lowC={data.lowC} highC={data.highC} intervalS={data.intervalS} window={{ start, end }} onScrub={setScrub} height={200} />
        <ChartLegend />
        <Row style={{ marginTop: 4 }}>
          <Button small kind="primary" title="Set start here" disabled={!scrub} onPress={() => scrub && setStart(scrub.utc)} />
          <Button small kind="primary" title="Set end here" disabled={!scrub} onPress={() => scrub && setEnd(scrub.utc)} />
        </Row>
      </Card>

      <Card>
        {edge('start')}
        {edge('end')}
        {data.range && (
          <Button kind="link" title="Use everything this box has logged" onPress={() => { setStart(data.range!.first); setEnd(data.range!.last); }} />
        )}
        {valid ? (
          <Row>
            <T muted small>{fmtDuration(end - start)} · {a.readingCount} readings</T>
            <ExcursionChip count={a.excursions.length} empty={a.readingCount === 0} />
          </Row>
        ) : (
          <T small style={{ color: c.bad }}>The end must be after the start.</T>
        )}
      </Card>

      <Card>
        <H2>Details</H2>
        <TextInput
          value={label} onChangeText={setLabel} placeholder="Name, e.g. Insulin delivery" placeholderTextColor={c.muted}
          style={[styles.input, { color: c.text, borderColor: c.line, backgroundColor: c.bg }]}
        />
        <TextInput
          value={notes} onChangeText={setNotes} placeholder="Notes: shipment number, who packed it…" placeholderTextColor={c.muted} multiline
          style={[styles.input, styles.notes, { color: c.text, borderColor: c.line, backgroundColor: c.bg }]}
        />
      </Card>

      {error && <Banner kind="bad"><T style={{ color: c.bad }}>{error}</T></Banner>}
      <Button kind="primary" title="Save trip" disabled={!valid} onPress={save} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  edge: { gap: 4, marginBottom: 8 },
  input: { borderWidth: 1, borderRadius: 11, paddingHorizontal: 12, minHeight: 46, fontSize: 16 },
  notes: { minHeight: 72, paddingTop: 12, textAlignVertical: 'top' },
});
