/**
 * The box → app data contract. ALL knowledge of the CSV format lives here.
 * If the firmware's output changes, change this file only.
 *
 *   # device=BOX-0042,log_id=9f3a11c0,fw=0.1,interval_s=120,low_c=2.0,high_c=8.0
 *   seq,utc,t1,t2,t3,batt_v,state
 *   1,2026-11-20T08:00:00Z,4.31,4.12,4.40,4.48,NORMAL
 */
import { SENSOR_COUNT, type BoxState, type LogHeader, type ParsedLog, type Reading } from './types';

export class CsvError extends Error {
  constructor(public line: number, message: string) {
    super(line > 0 ? `Line ${line}: ${message}` : message);
  }
}

const STATES: BoxState[] = ['NORMAL', 'ALARM', 'RECOVERED', 'ACKED'];
const SENSOR_COLS = Array.from({ length: SENSOR_COUNT }, (_, i) => `t${i + 1}`);
const REQUIRED_COLS = ['seq', 'utc', ...SENSOR_COLS];
const REQUIRED_HEADER = ['device', 'log_id', 'interval_s', 'low_c', 'high_c'];

function num(raw: string, line: number, what: string): number {
  const v = Number(raw);
  if (raw.trim() === '' || !Number.isFinite(v)) throw new CsvError(line, `${what} is not a number ("${raw}")`);
  return v;
}

function optNum(raw: string | undefined, line: number, what: string): number | null {
  if (raw === undefined || raw.trim() === '') return null;
  return num(raw, line, what);
}

function parseHeader(text: string): LogHeader {
  const body = text.replace(/^#\s*/, '');
  const kv: Record<string, string> = {};
  for (const part of body.split(',')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    kv[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  for (const k of REQUIRED_HEADER) {
    if (!kv[k]) throw new CsvError(1, `header is missing "${k}"`);
  }
  const intervalS = num(kv.interval_s, 1, 'interval_s');
  if (intervalS <= 0) throw new CsvError(1, 'interval_s must be positive');
  const lowC = num(kv.low_c, 1, 'low_c');
  const highC = num(kv.high_c, 1, 'high_c');
  if (lowC >= highC) throw new CsvError(1, 'low_c must be below high_c');
  const { device, log_id, interval_s, low_c, high_c, fw, ...extra } = kv;
  return { device, logId: log_id, intervalS, lowC, highC, fw: fw ?? null, extra };
}

export function parseLogCsv(text: string): ParsedLog {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  if (!lines[0]?.startsWith('#')) {
    throw new CsvError(1, 'first line must be the "# device=...,log_id=..." header');
  }
  const header = parseHeader(lines[0]);

  const colLine = lines[1]?.trim();
  if (!colLine) throw new CsvError(2, 'missing column names line');
  const cols = colLine.split(',').map((c) => c.trim().toLowerCase());
  for (const c of REQUIRED_COLS) {
    if (!cols.includes(c)) throw new CsvError(2, `missing column "${c}"`);
  }
  const idx = (c: string) => cols.indexOf(c);

  const readings: Reading[] = [];
  const seen = new Set<number>();
  for (let i = 2; i < lines.length; i++) {
    const lineNo = i + 1;
    const raw = lines[i].trim();
    if (raw === '' || raw.startsWith('#')) continue;
    const f = raw.split(',');
    const seq = num(f[idx('seq')], lineNo, 'seq');
    if (!Number.isInteger(seq) || seq < 0) throw new CsvError(lineNo, 'seq must be a whole number');
    if (seen.has(seq)) throw new CsvError(lineNo, `seq ${seq} appears twice`);
    seen.add(seq);
    const utcRaw = f[idx('utc')]?.trim() ?? '';
    const utc = Date.parse(utcRaw);
    if (!/^\d{4}-\d{2}-\d{2}T/.test(utcRaw) || Number.isNaN(utc)) {
      throw new CsvError(lineNo, `utc is not an ISO-8601 time ("${utcRaw}")`);
    }
    const t = SENSOR_COLS.map((c) => optNum(f[idx(c)], lineNo, c));
    const battV = idx('batt_v') >= 0 ? optNum(f[idx('batt_v')], lineNo, 'batt_v') : null;
    let state: BoxState | null = null;
    if (idx('state') >= 0) {
      const s = (f[idx('state')] ?? '').trim().toUpperCase();
      if (s !== '') {
        if (!STATES.includes(s as BoxState)) throw new CsvError(lineNo, `unknown state "${s}"`);
        state = s as BoxState;
      }
    }
    readings.push({ seq, utc, t, battV, state });
  }
  if (readings.length === 0) throw new CsvError(0, 'the file has no readings');
  readings.sort((a, b) => a.seq - b.seq);
  return { header, readings };
}

const fmt = (v: number | null, digits: number) => (v === null ? '' : v.toFixed(digits));

export function toLogCsv(header: LogHeader, readings: Reading[]): string {
  const h = [
    `device=${header.device}`,
    `log_id=${header.logId}`,
    ...(header.fw ? [`fw=${header.fw}`] : []),
    `interval_s=${header.intervalS}`,
    `low_c=${header.lowC.toFixed(1)}`,
    `high_c=${header.highC.toFixed(1)}`,
    ...Object.entries(header.extra).map(([k, v]) => `${k}=${v}`),
  ].join(',');
  const rows = readings.map((r) =>
    [
      r.seq,
      new Date(r.utc).toISOString().replace('.000Z', 'Z'),
      ...r.t.map((v) => fmt(v, 2)),
      fmt(r.battV, 2),
      r.state ?? '',
    ].join(','),
  );
  return [`# ${h}`, ['seq', 'utc', ...SENSOR_COLS, 'batt_v', 'state'].join(','), ...rows].join('\n') + '\n';
}
