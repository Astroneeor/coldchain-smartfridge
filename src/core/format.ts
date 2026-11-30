export const fmtTemp = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${v.toFixed(1)} °C`);

export function fmtDuration(ms: number): string {
  const min = Math.round(ms / 60_000);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h < 48) return m ? `${h} h ${m} min` : `${h} h`;
  const d = Math.floor(h / 24);
  const hh = h % 24;
  return hh ? `${d} d ${hh} h` : `${d} d`;
}

const dtf = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const df = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const tf = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

export const fmtDateTime = (ms: number) => dtf.format(ms);
export const fmtDate = (ms: number) => df.format(ms);
export const fmtTime = (ms: number) => tf.format(ms);

export function fmtRange(a: number, b: number): string {
  const sameDay = new Date(a).toDateString() === new Date(b).toDateString();
  return sameDay ? `${fmtDateTime(a)} – ${fmtTime(b)}` : `${fmtDateTime(a)} – ${fmtDateTime(b)}`;
}

/** epoch ms <-> value for <input type="datetime-local"> in local time */
export function toLocalInput(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
export const fromLocalInput = (s: string) => new Date(s).getTime();
