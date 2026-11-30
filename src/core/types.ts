export const SENSOR_COUNT = 3;

export type BoxState = 'NORMAL' | 'ALARM' | 'RECOVERED' | 'ACKED';

/** One wake of the box: one CSV row. Temperatures are °C, null = sensor missing. */
export interface Reading {
  seq: number;
  utc: number; // epoch ms
  t: (number | null)[]; // length SENSOR_COUNT
  battV: number | null;
  state: BoxState | null;
}

/** Header line of the CSV: identifies the box and the log, and the limits it used. */
export interface LogHeader {
  device: string;
  logId: string;
  intervalS: number;
  lowC: number;
  highC: number;
  fw: string | null;
  extra: Record<string, string>;
}

export interface ParsedLog {
  header: LogHeader;
  readings: Reading[];
}

export interface Excursion {
  start: number; // utc ms of first out-of-range reading
  end: number; // utc ms of first in-range reading that began recovery, or last reading if ongoing
  ongoing: boolean;
  durationMs: number; // end - start minus unmonitored gaps inside it
  peakC: number | null; // highest temp seen
  lowestC: number | null; // lowest temp seen
  kinds: ('high' | 'low' | 'missing')[];
  sensors: number[]; // 1-based sensor numbers involved
  acked: boolean; // box reported ACKED during it
}

export interface Gap {
  start: number;
  end: number;
}

export interface TripAnalysis {
  readingCount: number;
  firstUtc: number | null;
  lastUtc: number | null;
  minC: number | null;
  maxC: number | null;
  excursions: Excursion[];
  timeOutOfRangeMs: number;
  gaps: Gap[];
  unmonitoredMs: number;
  missingSeqCount: number;
}
