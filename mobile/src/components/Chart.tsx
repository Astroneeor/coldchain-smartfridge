import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View, type GestureResponderEvent, type LayoutChangeEvent, type ViewStyle } from 'react-native';
import Svg, { Circle, ClipPath, Defs, G, Line, Path, Rect, Text as SvgText } from 'react-native-svg';
import { fmtDateTime, fmtRange } from '@core/format';
import type { Excursion, Gap, Reading } from '@core/types';
import { clampRange, timeTicks, zoomRange, type Range } from '@core/zoom';
import { useTheme } from '@/lib/theme';

interface Props {
  readings: Reading[];
  lowC: number;
  highC: number;
  intervalS: number;
  excursions?: Excursion[];
  gaps?: Gap[];
  /** Trip editor: highlight this window and dim the rest. */
  window?: { start: number; end: number };
  /** Visible time range; undefined = all readings. */
  view?: { start: number; end: number };
  /** Change this to drop the user's own zoom and go back to `view`. */
  viewKey?: number;
  /** Tells the parent whether the user has zoomed away from `view`. */
  onZoomed?: (zoomed: boolean) => void;
  height?: number;
  /** Reports the reading under the finger (null when cleared). */
  onScrub?: (r: Reading | null) => void;
}

const FONT = Platform.OS === 'web' ? 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif' : undefined;
// On web, stop the browser's own pinch-zoom so ours gets the fingers (vertical scroll still works).
const WEB_TOUCH = (Platform.OS === 'web' ? { touchAction: 'pan-y' } : null) as ViewStyle | null;
const PAD = { l: 34, r: 8, t: 8, b: 24 };

/** Index of the reading nearest to utc (readings sorted by utc). */
function nearest(rs: Reading[], utc: number): number {
  let lo = 0;
  let hi = rs.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (rs[mid].utc < utc) lo = mid + 1;
    else hi = mid;
  }
  if (lo > 0 && Math.abs(rs[lo - 1].utc - utc) < Math.abs(rs[lo].utc - utc)) return lo - 1;
  return lo;
}

export function Chart(p: Props) {
  const c = useTheme();
  const [w, setW] = useState(0);
  const [cursor, setCursor] = useState<Reading | null>(null);
  const h = p.height ?? 240;
  const pw = Math.max(1, w - PAD.l - PAD.r);
  const ph = h - PAD.t - PAD.b;

  const clipId = `plot${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const [zoom, setZoom] = useState<Range | null>(null); // the user's own zoom; null = follow `view`
  const first = p.readings[0]?.utc ?? 0;
  const bounds: Range = { start: first, end: Math.max(first + 1, p.readings[p.readings.length - 1]?.utc ?? 0) };
  const minSpan = p.intervalS * 1000 * 5;
  const base = p.view ? clampRange(p.view, bounds, minSpan) : bounds;
  const { start: x0, end: x1 } = zoom ?? base;
  const show = (r: Range) => { setZoom(r); p.onZoomed?.(true); };
  useEffect(() => {
    setZoom(null);
    p.onZoomed?.(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.view?.start, p.view?.end, p.viewKey, p.readings]);

  const { yMin, yMax } = useMemo(() => {
    let lo = p.lowC - 1;
    let hi = p.highC + 1;
    for (const r of p.readings) for (const v of r.t) if (v !== null) { if (v < lo) lo = v; if (v > hi) hi = v; }
    return { yMin: Math.floor(lo), yMax: Math.ceil(hi) };
  }, [p.readings, p.lowC, p.highC]);

  const X = (t: number) => PAD.l + ((t - x0) / Math.max(1, x1 - x0)) * pw;
  const Y = (v: number) => PAD.t + (1 - (v - yMin) / (yMax - yMin)) * ph;

  // One path per sensor. Per pixel column keep min and max so peaks survive.
  const paths = useMemo(() => {
    if (!w) return ['', '', ''];
    const gapMs = 2 * p.intervalS * 1000;
    return [0, 1, 2].map((s) => {
      let d = '';
      let pen = false;
      let col = -1;
      let lo: number | null = null;
      let hi: number | null = null;
      let loT = 0;
      let hiT = 0;
      let prevUtc = -Infinity;
      const flush = () => {
        if (lo === null || hi === null) return;
        const pts = loT <= hiT ? [[loT, lo], [hiT, hi]] : [[hiT, hi], [loT, lo]];
        for (const [t, v] of lo === hi ? [pts[0]] : pts) {
          d += `${pen ? 'L' : 'M'}${X(t).toFixed(1)},${Y(v).toFixed(1)}`;
          pen = true;
        }
        lo = hi = null;
      };
      for (const r of p.readings) {
        if (r.utc < x0 - gapMs || r.utc > x1 + gapMs) { prevUtc = r.utc; continue; }
        const v = r.t[s];
        if (v === null || r.utc - prevUtc > gapMs) { flush(); pen = false; }
        prevUtc = r.utc;
        if (v === null) continue;
        const cx = Math.floor(X(r.utc));
        if (cx !== col) { flush(); col = cx; }
        if (lo === null || v < lo) { lo = v; loT = r.utc; }
        if (hi === null || v > hi) { hi = v; hiT = r.utc; }
      }
      flush();
      return d;
    });
  }, [p.readings, w, x0, x1, yMin, yMax, p.intervalS]);

  const span = (a: number, b: number, fill: string, key: string) => {
    const l = Math.max(PAD.l, X(a));
    const r = Math.min(PAD.l + pw, X(b));
    return r > l ? <Rect key={key} x={l} y={PAD.t} width={Math.max(2, r - l)} height={ph} fill={fill} /> : null;
  };

  const xTicks = timeTicks({ start: x0, end: x1 }, Math.max(3, pw / 70));
  const yStep = yMax - yMin > 10 ? 4 : 2;
  const yTicks: number[] = [];
  for (let v = Math.ceil(yMin / yStep) * yStep; v <= yMax; v += yStep) yTicks.push(v);

  const tickLabel = (t: number) => {
    const d = new Date(t);
    if (d.getHours() === 0 && d.getMinutes() === 0) return `${d.getMonth() + 1}/${d.getDate()}`;
    const hr = d.getHours() % 12 || 12;
    const mi = d.getMinutes() ? `:${String(d.getMinutes()).padStart(2, '0')}` : '';
    return `${hr}${mi}${d.getHours() < 12 ? 'am' : 'pm'}`;
  };

  const scrub = (e: GestureResponderEvent) => {
    if (!p.readings.length) return;
    const t = x0 + ((e.nativeEvent.locationX - PAD.l) / pw) * (x1 - x0);
    const r = p.readings[nearest(p.readings, Math.min(x1, Math.max(x0, t)))];
    setCursor(r);
    p.onScrub?.(r);
  };

  // Two fingers pinch and pan; one finger reads values. Everything is measured from the pinch's
  // first frame, so rounding never accumulates.
  const pinch = useRef<{ a: number; b: number; left: number; range: Range } | null>(null);
  const wasPinch = useRef(false);
  const touchMove = (e: GestureResponderEvent) => {
    const touches = e.nativeEvent.touches;
    if (touches.length < 2) {
      pinch.current = null;
      if (!wasPinch.current) scrub(e); // ignore the finger left over after a pinch
      return;
    }
    const [l, r] = [...touches].sort((m, n) => Number(m.identifier) - Number(n.identifier));
    if (!pinch.current) {
      pinch.current = { a: l.pageX, b: r.pageX, left: l.pageX - l.locationX + PAD.l, range: { start: x0, end: x1 } };
      wasPinch.current = true;
      return;
    }
    const s = pinch.current;
    const factor = Math.max(24, Math.abs(r.pageX - l.pageX)) / Math.max(24, Math.abs(s.b - s.a));
    const span = s.range.end - s.range.start;
    const mid0 = (s.a + s.b) / 2;
    const anchor = s.range.start + ((mid0 - s.left) / pw) * span;
    const z = zoomRange(s.range, factor, anchor, bounds, minSpan);
    const shift = (((l.pageX + r.pageX) / 2 - mid0) / pw) * (z.end - z.start);
    show(clampRange({ start: z.start - shift, end: z.end - shift }, bounds, minSpan));
  };
  const touchEnd = () => { pinch.current = null; wasPinch.current = false; };

  // Buttons zoom around the selected reading when it's on screen, otherwise the middle.
  const zoomBy = (factor: number) => {
    const anchor = cursor && cursor.utc >= x0 && cursor.utc <= x1 ? cursor.utc : (x0 + x1) / 2;
    show(zoomRange({ start: x0, end: x1 }, factor, anchor, bounds, minSpan));
  };
  const panBy = (frac: number) => {
    const d = (x1 - x0) * frac;
    show(clampRange({ start: x0 + d, end: x1 + d }, bounds, minSpan));
  };
  const atFull = x0 <= bounds.start && x1 >= bounds.end;
  const control = (label: string, text: string, disabled: boolean, onPress: () => void) => (
    <Pressable
      key={label} accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={onPress}
      style={({ pressed }) => [styles.control, { borderColor: c.line, backgroundColor: c.bg, opacity: disabled ? 0.35 : pressed ? 0.6 : 1 }]}
    >
      <Text style={{ color: c.text, fontSize: text.length > 1 ? 14 : 20, fontWeight: '600' }}>{text}</Text>
    </Pressable>
  );

  // Zoomed in far enough to tell readings apart: draw each one as a dot.
  const visible = p.readings.filter((r) => r.utc >= x0 && r.utc <= x1);
  const dots = visible.length <= pw / 5 ? visible : [];

  const cx = cursor && cursor.utc >= x0 && cursor.utc <= x1 ? X(cursor.utc) : null;

  return (
    <View>
      <View style={[styles.readout, { borderColor: c.line }]}>
        {cursor ? (
          <>
            <Text style={[styles.readTime, { color: c.text }]}>{fmtDateTime(cursor.utc)}</Text>
            {cursor.t.map((v, i) => (
              <Text key={i} style={[styles.readVal, { color: v === null ? c.bad : c.sensors[i] }]}>
                {v === null ? 'missing' : `${v.toFixed(1)}°`}
              </Text>
            ))}
          </>
        ) : (
          <Text style={[styles.hint, { color: c.muted }]}>Drag to read values, pinch to zoom</Text>
        )}
      </View>
      <View
        onLayout={(e: LayoutChangeEvent) => setW(e.nativeEvent.layout.width)}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderGrant={touchMove}
        onResponderStart={touchMove}
        onResponderMove={touchMove}
        onResponderRelease={touchEnd}
        onResponderTerminate={touchEnd}
        onResponderTerminationRequest={() => !pinch.current} // don't let the page scroll mid-pinch
        testID="chart"
        style={[{ height: h }, WEB_TOUCH]}
      >
        {w > 0 && (
          <Svg width={w} height={h} pointerEvents="none">
            <Defs><ClipPath id={clipId}><Rect x={PAD.l} y={PAD.t - 2} width={pw} height={ph + 4} /></ClipPath></Defs>
            <Rect x={PAD.l} y={Y(p.highC)} width={pw} height={Y(p.lowC) - Y(p.highC)} fill={c.band} />
            {(p.excursions ?? []).map((e, i) => span(e.start, e.end, c.excFill, `e${i}`))}
            {(p.gaps ?? []).map((g, i) => span(g.start, g.end, c.gapFill, `g${i}`))}
            {yTicks.map((v) => (
              <G key={`y${v}`}>
                <Line x1={PAD.l} x2={PAD.l + pw} y1={Y(v)} y2={Y(v)} stroke={c.grid} />
                <SvgText fontFamily={FONT} x={PAD.l - 6} y={Y(v) + 4} fontSize={11} fill={c.muted} textAnchor="end">{`${v}°`}</SvgText>
              </G>
            ))}
            {xTicks.map((t) => (
              <G key={`x${t}`}>
                <Line x1={X(t)} x2={X(t)} y1={PAD.t} y2={PAD.t + ph} stroke={c.grid} />
                <SvgText fontFamily={FONT} x={X(t)} y={h - 6} fontSize={11} fill={c.muted} textAnchor="middle" fontWeight={new Date(t).getHours() === 0 && new Date(t).getMinutes() === 0 ? '600' : '400'}>
                  {tickLabel(t)}
                </SvgText>
              </G>
            ))}
            <G clipPath={`url(#${clipId})`}>
              {dots.map((r) => r.t.map((v, i) => v === null ? null : <Circle key={`${r.utc}-${r.seq}-${i}`} cx={X(r.utc)} cy={Y(v)} r={2.4} fill={c.sensors[i]} />))}
            {paths.map((d, i) => <Path key={i} d={d} stroke={c.sensors[i]} strokeWidth={1.6} fill="none" strokeLinejoin="round" />)}
            </G>
            {[p.lowC, p.highC].map((v) => (
              <Line key={`l${v}`} x1={PAD.l} x2={PAD.l + pw} y1={Y(v)} y2={Y(v)} stroke={c.limit} strokeDasharray="4 4" />
            ))}
            {p.window && (
              <>
                {span(x0, p.window.start, c.dim, 'w0')}
                {span(p.window.end, x1, c.dim, 'w1')}
                {[p.window.start, p.window.end].map((t, i) =>
                  t >= x0 && t <= x1 ? <Line key={`wl${i}`} x1={X(t)} x2={X(t)} y1={PAD.t} y2={PAD.t + ph} stroke={c.accent} strokeWidth={2} /> : null,
                )}
              </>
            )}
            {cx !== null && <Line x1={cx} x2={cx} y1={PAD.t} y2={PAD.t + ph} stroke={c.text} strokeWidth={1} opacity={0.5} />}
          </Svg>
        )}
      </View>
      <View style={styles.controls}>
        {control('Zoom out', '−', atFull, () => zoomBy(0.5))}
        {control('Zoom in', '+', x1 - x0 <= Math.min(minSpan, bounds.end - bounds.start), () => zoomBy(2))}
        {control('Earlier', '‹', x0 <= bounds.start, () => panBy(-0.5))}
        {control('Later', '›', x1 >= bounds.end, () => panBy(0.5))}
        {control('Reset zoom', 'Reset', !zoom, () => { setZoom(null); p.onZoomed?.(false); })}
      </View>
      <Text style={[styles.rangeText, { color: c.muted }]}>Showing {fmtRange(x0, x1)}</Text>
    </View>
  );
}

export function ChartLegend() {
  const c = useTheme();
  const item = (key: string, swatch: object, label: string) => (
    <View key={key} style={styles.legendItem}>
      <View style={swatch} />
      <Text style={[styles.legendText, { color: c.muted }]}>{label}</Text>
    </View>
  );
  return (
    <View style={styles.legend}>
      {c.sensors.map((col, i) => item(`s${i}`, { width: 12, height: 3, borderRadius: 2, backgroundColor: col }, `Sensor ${i + 1}`))}
      {item('band', { width: 12, height: 10, backgroundColor: c.band, borderWidth: 1, borderColor: c.limit, borderStyle: 'dashed' }, 'Safe range')}
      {item('exc', { width: 12, height: 10, backgroundColor: c.excFill }, 'Out of range')}
      {item('gap', { width: 12, height: 10, backgroundColor: c.gapFill }, 'No data')}
    </View>
  );
}

const styles = StyleSheet.create({
  readout: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 32, paddingBottom: 6, marginBottom: 4, borderBottomWidth: StyleSheet.hairlineWidth, flexWrap: 'wrap' },
  readTime: { fontWeight: '600', fontSize: 13, fontVariant: ['tabular-nums'] },
  readVal: { fontWeight: '600', fontSize: 13, fontVariant: ['tabular-nums'] },
  hint: { fontSize: 13 },
  controls: { flexDirection: 'row', gap: 6, marginTop: 6 },
  control: { minWidth: 44, height: 44, paddingHorizontal: 10, borderWidth: 1, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  rangeText: { fontSize: 12, marginTop: 6, fontVariant: ['tabular-nums'] },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 8 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendText: { fontSize: 12 },
});
