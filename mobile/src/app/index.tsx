import { router } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';
import { analyze } from '@core/analyze';
import { fmtDuration, fmtRange } from '@core/format';
import { Button, ExcursionChip, H1, Screen, T } from '@/components/ui';
import { useLoad } from '@/lib/StoreContext';
import { useTheme } from '@/lib/theme';

export default function TripsScreen() {
  const c = useTheme();
  const trips = useLoad(async (store) => {
    const list = await store.listTrips();
    return Promise.all(list.map(async (t) => ({ trip: t, a: analyze(await store.readings(t.device, t.startUtc, t.endUtc), t) })));
  }, []);

  if (!trips) return <Screen><T muted>Loading…</T></Screen>;

  if (trips.length === 0) {
    return (
      <Screen>
        <View style={styles.empty}>
          <H1>No trips yet</H1>
          <T muted style={{ textAlign: 'center' }}>
            When a box arrives, get its log over the box's Wi-Fi. You can also try the app with a simulated box.
          </T>
          <Button kind="primary" title="Get data from box" onPress={() => router.push('/import')} />
          <Button title="Live temperatures" onPress={() => router.push('/live')} />
        </View>
      </Screen>
    );
  }

  return (
    <Screen>
      <Button kind="primary" title="Get data from box" onPress={() => router.push('/import')} />
      <Button title="Live temperatures" onPress={() => router.push('/live')} />
      <T muted small>Trips are kept on this device for one year.</T>
      {trips.map(({ trip, a }) => (
        <Pressable
          key={trip.id}
          onPress={() => router.push({ pathname: '/trip/[id]', params: { id: String(trip.id) } })}
          style={({ pressed }) => [styles.row, { backgroundColor: c.surface, borderColor: c.line, opacity: pressed ? 0.7 : 1 }]}
        >
          <View style={{ flex: 1, gap: 2 }}>
            <T bold>{trip.label || 'Untitled trip'}</T>
            <T muted small>{trip.device} · {fmtRange(trip.startUtc, trip.endUtc)}</T>
            <T muted small>{fmtDuration(trip.endUtc - trip.startUtc)}</T>
          </View>
          <ExcursionChip count={a.excursions.length} empty={a.readingCount === 0} />
        </Pressable>
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  empty: { alignItems: 'center', gap: 12, paddingVertical: 48 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, borderRadius: 14, borderWidth: 1 },
});
