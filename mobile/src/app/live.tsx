import { useEffect, useState } from 'react';
import { Platform, StyleSheet, TextInput, View } from 'react-native';
import { LIVE_START, startLive, whereIs, type LiveState, type Where } from '@core/live';
import { Banner, Button, Card, H2, Screen, T } from '@/components/ui';
import { useTheme } from '@/lib/theme';

const DEFAULT_URL = 'http://192.168.4.1/log.csv';

const WHERE_TEXT: Record<Where, (lo: number, hi: number) => string> = {
  in: () => 'in range',
  above: (_, hi) => `above ${hi.toFixed(1)} °C`,
  below: (lo) => `below ${lo.toFixed(1)} °C`,
  missing: () => 'no reading',
};

export default function LiveScreen() {
  const c = useTheme();
  const [url, setUrl] = useState(DEFAULT_URL);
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

  const r = live.reading;
  const lost = live.status === 'lost';
  const webHttps = Platform.OS === 'web' && typeof location !== 'undefined' && location.protocol === 'https:' && url.startsWith('http:');
  const chip =
    live.status === 'connecting' ? 'Connecting…'
    : lost ? (live.at ? `Lost contact ${Math.max(0, Math.round((now - live.at) / 1000))} s ago` : 'No contact')
    : '● Live';

  return (
    <Screen>
      <T muted small>Reads the box's sensors right now. Nothing here is saved to the box's log.</T>

      <Card>
        <TextInput
          value={url}
          onChangeText={setUrl}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          accessibilityLabel="Box address"
          style={[styles.input, { color: c.text, borderColor: c.line, backgroundColor: c.bg }]}
        />
        {watching
          ? <Button title="Stop" onPress={() => setWatching(null)} />
          : <Button kind="primary" title="Show live" onPress={() => setWatching(url)} />}
        {!watching && <T muted small>Join the box's Wi-Fi first (hold its button for 3 seconds).</T>}
        {webHttps && (
          <Banner kind="bad"><T style={{ color: c.bad }}>This page is on https, and browsers block it from talking to the box's http address. Use the phone app, or open http://192.168.4.1 on the box's Wi-Fi.</T></Banner>
        )}
      </Card>

      {watching && (
        <Card>
          <View style={styles.head}>
            <H2>{r?.device ?? 'Box'}</H2>
            <View style={[styles.chip, { backgroundColor: lost ? c.badBg : live.status === 'live' ? c.okBg : c.bg }]}>
              <T small bold style={{ color: lost ? c.bad : live.status === 'live' ? c.ok : c.muted }}>{chip}</T>
            </View>
          </View>
          {lost && live.error && <Banner kind="bad"><T style={{ color: c.bad }}>{live.error}</T></Banner>}
          {r && (
            <>
              <View style={[styles.temps, lost && { opacity: 0.5 }]}>
                {r.temps.map((t, i) => {
                  const w = whereIs(t, r.lowC, r.highC);
                  const out = w !== 'in';
                  return (
                    <View key={i} style={[styles.tile, { backgroundColor: out ? c.badBg : c.bg }]}>
                      <T small bold style={{ color: c.sensors[i] }}>Sensor {i + 1}</T>
                      <T style={[styles.big, out && { color: c.bad }]}>{t === null ? '—' : `${t.toFixed(1)}°`}</T>
                      <T small muted style={{ textAlign: 'center' }}>{WHERE_TEXT[w](r.lowC, r.highC)}</T>
                    </View>
                  );
                })}
              </View>
              <T small muted>
                Box state: {r.state} · {r.readings} readings saved
                {r.lastSavedUtc ? ` · last at ${new Date(r.lastSavedUtc).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}${r.clockOk ? '' : ' (time not sure)'}` : ''}
                {` · next in ${r.nextSaveS} s`}
                {!r.clockOk ? ' · clock not set yet' : ''}
                {r.saveErrors > 0 ? ` · ${r.saveErrors} FAILED TO SAVE` : ''}
              </T>
            </>
          )}
        </Card>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  input: { borderWidth: 1, borderRadius: 11, paddingHorizontal: 12, minHeight: 46, fontSize: 16 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  chip: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  temps: { flexDirection: 'row', gap: 8, marginVertical: 4 },
  tile: { flex: 1, alignItems: 'center', gap: 2, paddingVertical: 12, paddingHorizontal: 4, borderRadius: 10 },
  big: { fontSize: 28, lineHeight: 34, fontWeight: '700', fontVariant: ['tabular-nums'] },
});
