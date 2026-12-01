import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { router } from 'expo-router';
import { useState } from 'react';
import { Platform, StyleSheet, TextInput, View } from 'react-native';
import { CsvError, parseLogCsv } from '@core/csv';
import { fmtRange } from '@core/format';
import { simulateLog } from '@core/simulate';
import type { ParsedLog } from '@core/types';
import { Banner, Button, Card, H2, Row, Screen, T } from '@/components/ui';
import { useStore } from '@/lib/StoreContext';
import { useTheme } from '@/lib/theme';

const DEFAULT_URL = 'http://192.168.4.1/log.csv';

async function readPicked(asset: DocumentPicker.DocumentPickerAsset): Promise<string> {
  if (Platform.OS === 'web') {
    if (asset.file) return asset.file.text();
    return (await fetch(asset.uri)).text();
  }
  return new File(asset.uri).textSync();
}

function goToNewTrip(device: string, from: number, to: number) {
  router.replace({ pathname: '/trip/edit', params: { device, from: String(from), to: String(to) } });
}

export default function ImportScreen() {
  const c = useTheme();
  const { store, changed } = useStore();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; device: string; range: { first: number; last: number } | null } | null>(null);
  const [url, setUrl] = useState(DEFAULT_URL);

  async function ingest(which: string, getLog: () => Promise<ParsedLog | null>) {
    setBusy(which);
    setError(null);
    setNotice(null);
    try {
      const log = await getLog();
      if (!log) return;
      const r = await store.importLog(log);
      changed();
      if (r.added > 0 && r.firstNewUtc !== null && r.lastNewUtc !== null) {
        goToNewTrip(r.device, r.firstNewUtc, r.lastNewUtc);
      } else {
        setNotice({
          text: `No new data from ${r.device} since the last sync (${r.alreadyHad} readings already saved).`,
          device: r.device,
          range: await store.deviceRange(r.device),
        });
      }
    } catch (e) {
      setError(e instanceof CsvError ? `This file isn't a valid box log. ${e.message}` : `Couldn't import: ${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  }

  const fromFile = () =>
    ingest('file', async () => {
      const res = await DocumentPicker.getDocumentAsync({ type: ['text/csv', 'text/comma-separated-values', 'text/plain', '*/*'], copyToCacheDirectory: true });
      if (res.canceled) return null;
      return parseLogCsv(await readPicked(res.assets[0]));
    });

  const fromBox = () =>
    ingest('box', async () => {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 15000);
      let res: Response;
      try {
        // Set the box's clock first: it corrects this run's times before we download them.
        // Best effort, so an older box still works.
        if (/\/log\.csv(\?.*)?$/.test(url)) {
          await fetch(url.replace(/\/log\.csv(\?.*)?$/, '/time'), {
            method: 'POST', headers: { 'Content-Type': 'text/plain' },
            body: String(Math.floor(Date.now() / 1000)), signal: ctl.signal,
          }).catch(() => undefined);
        }
        res = await fetch(url, { signal: ctl.signal });
      } catch {
        throw new Error("couldn't reach the box. Check that this phone is connected to the box's Wi-Fi.");
      } finally {
        clearTimeout(timer);
      }
      if (!res.ok) throw new Error(`the box answered ${res.status}`);
      return parseLogCsv(await res.text());
    });

  const fromSim = (hours: number) => ingest(`sim${hours}`, async () => simulateLog({ hours }));

  return (
    <Screen>
      {error && <Banner kind="bad"><T style={{ color: c.bad }}>{error}</T></Banner>}
      {notice && (
        <Banner kind="info">
          <T>{notice.text}</T>
          {notice.range && (
            <Button
              kind="link"
              title={`Make a trip from saved readings (${fmtRange(notice.range.first, notice.range.last)})`}
              onPress={() => goToNewTrip(notice.device, notice.range!.first, notice.range!.last)}
            />
          )}
        </Banner>
      )}

      <Card>
        <H2>Pull from the box</H2>
        <View style={styles.steps}>
          <T small muted>1. Hold the box's button for 3 seconds until the light blinks.</T>
          <T small muted>2. In this phone's Wi-Fi settings, join the box's network.</T>
          <T small muted>3. Come back here and tap Download.</T>
        </View>
        <TextInput
          value={url}
          onChangeText={setUrl}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          style={[styles.input, { color: c.text, borderColor: c.line, backgroundColor: c.bg }]}
        />
        <Button kind="primary" title="Download from box" onPress={fromBox} busy={busy === 'box'} disabled={!!busy} />
        <Button title="See live temperatures instead" onPress={() => router.push('/live')} disabled={!!busy} />
      </Card>

      <Card>
        <H2>Open a CSV file</H2>
        <T small muted>If you already downloaded the log from the box's Wi-Fi page, or someone sent it to you.</T>
        <Button title="Choose file" onPress={fromFile} busy={busy === 'file'} disabled={!!busy} />
      </Card>

      <Card>
        <H2>Simulated box (demo)</H2>
        <T small muted>A fake log with a warm spike, a cold dip, a sensor dropout and a missed-reading gap.</T>
        <Row>
          {[24, 80, 168].map((h) => (
            <Button key={h} small title={h === 24 ? '1 day' : h === 80 ? '80 hours' : '1 week'} onPress={() => fromSim(h)} busy={busy === `sim${h}`} disabled={!!busy} />
          ))}
        </Row>
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  steps: { gap: 2, marginBottom: 4 },
  input: { borderWidth: 1, borderRadius: 11, paddingHorizontal: 12, minHeight: 46, fontSize: 16 },
});
