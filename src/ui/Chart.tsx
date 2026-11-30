import { useEffect, useRef } from 'preact/hooks';
import uPlot, { type AlignedData, type Options } from 'uplot';
import 'uplot/dist/uPlot.min.css';
import type { Excursion, Gap, Reading } from '../core/types';
import { fmtDateTime } from '../core/format';

export const SENSOR_COLORS = ['var(--s1)', 'var(--s2)', 'var(--s3)'];

interface Props {
  readings: Reading[];
  lowC: number;
  highC: number;
  intervalS: number;
  excursions?: Excursion[];
  gaps?: Gap[];
  /** Highlight this window and dim everything outside it (trip editor). */
  window?: { start: number; end: number };
  /** Visible x range in ms; undefined = everything. */
  view?: { start: number; end: number };
  /** Drag-select on desktop. */
  onSelect?: (start: number, end: number) => void;
  height?: number;
}

function cssVar(el: Element, name: string) {
  return getComputedStyle(el).getPropertyValue(name).trim() || '#888';
}

/** uPlot wants columns, in seconds, with a null row wherever the line should break. */
function toData(readings: Reading[], intervalS: number): AlignedData {
  const xs: number[] = [];
  const cols: (number | null)[][] = [[], [], []];
  for (let i = 0; i < readings.length; i++) {
    const r = readings[i];
    if (i > 0 && r.utc - readings[i - 1].utc > 2 * intervalS * 1000) {
      xs.push((readings[i - 1].utc + r.utc) / 2000);
      cols.forEach((c) => c.push(null));
    }
    xs.push(r.utc / 1000);
    r.t.forEach((v, s) => cols[s].push(v));
  }
  return [xs, ...cols];
}

export function Chart(p: Props) {
  const host = useRef<HTMLDivElement>(null);
  const plot = useRef<uPlot | null>(null);
  const props = useRef(p);
  props.current = p;

  useEffect(() => {
    const el = host.current!;
    const color = (n: string) => cssVar(el, n);
    const temps = p.readings.flatMap((r) => r.t.filter((v): v is number => v !== null));
    const yMin = Math.min(p.lowC - 1, ...temps);
    const yMax = Math.max(p.highC + 1, ...temps);

    const fillSpan = (u: uPlot, a: number, b: number, style: string) => {
      const x0 = u.valToPos(a / 1000, 'x', true);
      const x1 = u.valToPos(b / 1000, 'x', true);
      const { top, height, left, width } = u.bbox;
      const l = Math.max(left, Math.min(x0, x1));
      const r = Math.min(left + width, Math.max(x0, x1));
      if (r <= l) return;
      u.ctx.fillStyle = style;
      u.ctx.fillRect(l, top, Math.max(r - l, 2), height);
    };

    const opts: Options = {
      width: el.clientWidth,
      height: p.height ?? 280,
      padding: [12, 8, 0, 0],
      legend: { show: false },
      cursor: {
        drag: { x: true, y: false, setScale: !p.onSelect },
        points: { size: 6 },
      },
      scales: {
        x: { time: true },
        y: { range: [Math.floor(yMin), Math.ceil(yMax)] },
      },
      axes: [
        { stroke: color('--muted'), grid: { stroke: color('--grid'), width: 1 }, ticks: { show: false } },
        {
          stroke: color('--muted'), grid: { stroke: color('--grid'), width: 1 }, ticks: { show: false },
          size: 44, values: (_u, vals) => vals.map((v) => `${v}°`),
        },
      ],
      series: [
        {},
        ...[0, 1, 2].map((i) => ({
          label: `Sensor ${i + 1}`,
          stroke: color(`--s${i + 1}`),
          width: 1.75,
          spanGaps: false,
        })),
      ],
      hooks: {
        drawClear: [
          (u) => {
            const { ctx, bbox } = u;
            ctx.save();
            // Safe band
            const yHi = u.valToPos(p.highC, 'y', true);
            const yLo = u.valToPos(p.lowC, 'y', true);
            ctx.fillStyle = color('--band');
            ctx.fillRect(bbox.left, yHi, bbox.width, yLo - yHi);
            ctx.restore();
            const cur = props.current;
            for (const e of cur.excursions ?? []) fillSpan(u, e.start, e.end, color('--exc-fill'));
            for (const g of cur.gaps ?? []) fillSpan(u, g.start, g.end, color('--gap-fill'));
          },
        ],
        draw: [
          (u) => {
            const { ctx, bbox } = u;
            const cur = props.current;
            ctx.save();
            if (cur.window) {
              const [xmin, xmax] = [u.scales.x.min! * 1000, u.scales.x.max! * 1000];
              fillSpan(u, xmin, cur.window.start, color('--dim'));
              fillSpan(u, cur.window.end, xmax, color('--dim'));
              ctx.strokeStyle = color('--accent');
              ctx.lineWidth = 2 * devicePixelRatio;
              for (const t of [cur.window.start, cur.window.end]) {
                const x = u.valToPos(t / 1000, 'x', true);
                if (x < bbox.left || x > bbox.left + bbox.width) continue;
                ctx.beginPath();
                ctx.moveTo(x, bbox.top);
                ctx.lineTo(x, bbox.top + bbox.height);
                ctx.stroke();
              }
            }
            // Limit lines
            ctx.setLineDash([4 * devicePixelRatio, 4 * devicePixelRatio]);
            ctx.strokeStyle = color('--limit');
            ctx.lineWidth = devicePixelRatio;
            for (const v of [cur.lowC, cur.highC]) {
              const y = u.valToPos(v, 'y', true);
              ctx.beginPath();
              ctx.moveTo(bbox.left, y);
              ctx.lineTo(bbox.left + bbox.width, y);
              ctx.stroke();
            }
            ctx.restore();
          },
        ],
        setSelect: [
          (u) => {
            const cb = props.current.onSelect;
            if (!cb || u.select.width < 4) return;
            const a = u.posToVal(u.select.left, 'x') * 1000;
            const b = u.posToVal(u.select.left + u.select.width, 'x') * 1000;
            u.setSelect({ left: 0, top: 0, width: 0, height: 0 }, false);
            cb(a, b);
          },
        ],
        setCursor: [
          (u) => {
            const tip = el.querySelector<HTMLDivElement>('.tip')!;
            const i = u.cursor.idx;
            if (i === null || i === undefined || u.cursor.left === undefined || u.cursor.left < 0) {
              tip.hidden = true;
              return;
            }
            const d = u.data;
            if (d[1][i] === null && d[2][i] === null && d[3][i] === null) {
              tip.hidden = true;
              return;
            }
            const t = (v: number | null | undefined) => (v === null || v === undefined ? 'missing' : `${v.toFixed(2)}°`);
            tip.innerHTML =
              `<b>${fmtDateTime(d[0][i] * 1000)}</b>` +
              [1, 2, 3].map((s) => `<span><i style="background:var(--s${s})"></i>${t(d[s][i])}</span>`).join('');
            tip.hidden = false;
            const x = u.cursor.left + u.bbox.left / devicePixelRatio;
            const flip = x > el.clientWidth / 2;
            tip.style.left = flip ? '' : `${x + 12}px`;
            tip.style.right = flip ? `${el.clientWidth - x + 12}px` : '';
          },
        ],
      },
    };

    const u = new uPlot(opts, toData(p.readings, p.intervalS), el);
    plot.current = u;
    const hideTip = () => { el.querySelector<HTMLDivElement>('.tip')!.hidden = true; };
    el.addEventListener('mouseleave', hideTip);
    const ro = new ResizeObserver(() => u.setSize({ width: el.clientWidth, height: p.height ?? 280 }));
    ro.observe(el);
    return () => {
      ro.disconnect();
      el.removeEventListener('mouseleave', hideTip);
      u.destroy();
      plot.current = null;
    };
  }, [p.readings, p.lowC, p.highC, p.intervalS, p.height]);

  // Cheap updates: redraw overlays / change zoom without rebuilding the chart.
  useEffect(() => {
    const u = plot.current;
    if (!u) return;
    const xs = u.data[0];
    const min = p.view ? p.view.start / 1000 : xs[0];
    const max = p.view ? p.view.end / 1000 : xs[xs.length - 1];
    u.setScale('x', { min, max });
    u.redraw(false);
  }, [p.view?.start, p.view?.end, p.window?.start, p.window?.end, p.excursions, p.gaps]);

  return (
    <div class="chart" ref={host}>
      <div class="tip" hidden />
    </div>
  );
}

export function ChartLegend() {
  return (
    <div class="legend">
      {[1, 2, 3].map((s) => (
        <span key={s}><i style={{ background: `var(--s${s})` }} />Sensor {s}</span>
      ))}
      <span><i class="sw band" />Safe range</span>
      <span><i class="sw exc" />Out of range</span>
      <span><i class="sw gap" />No data</span>
    </div>
  );
}
