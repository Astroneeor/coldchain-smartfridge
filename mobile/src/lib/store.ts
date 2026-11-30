/**
 * On-device storage (expo-sqlite). Same schema and rules as the web app's src/db/db.ts:
 * every reading stored once per (device, log_id, seq); trips are user-set time windows.
 * Cloud sync would go here.
 */
import * as SQLite from 'expo-sqlite';
import type { BoxState, ParsedLog, Reading } from '@core/types';

export interface Trip {
  id: number;
  device: string;
  startUtc: number;
  endUtc: number;
  label: string;
  notes: string;
  lowC: number;
  highC: number;
  intervalS: number;
  createdAt: number;
}
export type TripInput = Omit<Trip, 'id' | 'createdAt'> & { id?: number };

export interface ImportResult {
  device: string;
  added: number;
  alreadyHad: number;
  firstNewUtc: number | null;
  lastNewUtc: number | null;
}

export interface DeviceLimits {
  lowC: number;
  highC: number;
  intervalS: number;
  logId: string;
  fw: string | null;
}

const RETENTION_MS = 365 * 24 * 3600_000;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS logs (
  device TEXT NOT NULL, log_id TEXT NOT NULL,
  interval_s REAL NOT NULL, low_c REAL NOT NULL, high_c REAL NOT NULL,
  fw TEXT, extra_json TEXT NOT NULL DEFAULT '{}', imported_at INTEGER NOT NULL,
  PRIMARY KEY (device, log_id)
);
CREATE TABLE IF NOT EXISTS readings (
  device TEXT NOT NULL, log_id TEXT NOT NULL, seq INTEGER NOT NULL, utc INTEGER NOT NULL,
  t1 REAL, t2 REAL, t3 REAL, batt_v REAL, state TEXT,
  PRIMARY KEY (device, log_id, seq)
);
CREATE INDEX IF NOT EXISTS readings_by_time ON readings (device, utc);
CREATE TABLE IF NOT EXISTS trips (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  device TEXT NOT NULL, start_utc INTEGER NOT NULL, end_utc INTEGER NOT NULL,
  label TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
  low_c REAL NOT NULL, high_c REAL NOT NULL, interval_s REAL NOT NULL, created_at INTEGER NOT NULL
);
`;

interface TripRow {
  id: number; device: string; start_utc: number; end_utc: number; label: string; notes: string;
  low_c: number; high_c: number; interval_s: number; created_at: number;
}
const toTrip = (r: TripRow): Trip => ({
  id: r.id, device: r.device, startUtc: r.start_utc, endUtc: r.end_utc, label: r.label, notes: r.notes,
  lowC: r.low_c, highC: r.high_c, intervalS: r.interval_s, createdAt: r.created_at,
});

export class Store {
  private constructor(private db: SQLite.SQLiteDatabase) {}

  static async open(name = 'coldchain.db'): Promise<Store> {
    const db = await SQLite.openDatabaseAsync(name);
    await db.execAsync(SCHEMA);
    const s = new Store(db);
    await s.prune();
    return s;
  }

  async importLog({ header, readings }: ParsedLog, now = Date.now()): Promise<ImportResult> {
    const res: ImportResult = { device: header.device, added: 0, alreadyHad: 0, firstNewUtc: null, lastNewUtc: null };
    await this.db.withTransactionAsync(async () => {
      await this.db.runAsync(
        `INSERT OR IGNORE INTO logs (device, log_id, interval_s, low_c, high_c, fw, extra_json, imported_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [header.device, header.logId, header.intervalS, header.lowC, header.highC, header.fw, JSON.stringify(header.extra), now],
      );
      const stmt = await this.db.prepareAsync(
        `INSERT OR IGNORE INTO readings (device, log_id, seq, utc, t1, t2, t3, batt_v, state)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const fix = await this.db.prepareAsync('UPDATE readings SET utc = ? WHERE device = ? AND log_id = ? AND seq = ? AND utc <> ?');
      try {
        for (const r of readings) {
          const out = await stmt.executeAsync([header.device, header.logId, r.seq, r.utc, r.t[0], r.t[1], r.t[2], r.battV, r.state]);
          if (out.changes > 0) {
            res.added++;
            if (res.firstNewUtc === null || r.utc < res.firstNewUtc) res.firstNewUtc = r.utc;
            if (res.lastNewUtc === null || r.utc > res.lastNewUtc) res.lastNewUtc = r.utc;
          } else {
            res.alreadyHad++;
            await fix.executeAsync([r.utc, header.device, header.logId, r.seq, r.utc]); // the box corrected its clock
          }
        }
      } finally {
        await stmt.finalizeAsync();
        await fix.finalizeAsync();
      }
    });
    return res;
  }

  async readings(device: string, fromUtc: number, toUtc: number): Promise<Reading[]> {
    const rows = await this.db.getAllAsync<{
      seq: number; utc: number; t1: number | null; t2: number | null; t3: number | null; batt_v: number | null; state: string | null;
    }>(
      'SELECT seq, utc, t1, t2, t3, batt_v, state FROM readings WHERE device = ? AND utc BETWEEN ? AND ? ORDER BY utc, seq',
      [device, fromUtc, toUtc],
    );
    return rows.map((r) => ({ seq: r.seq, utc: r.utc, t: [r.t1, r.t2, r.t3], battV: r.batt_v, state: r.state as BoxState | null }));
  }

  async deviceLimits(device: string): Promise<DeviceLimits | null> {
    const r = await this.db.getFirstAsync<{ log_id: string; low_c: number; high_c: number; interval_s: number; fw: string | null }>(
      'SELECT log_id, low_c, high_c, interval_s, fw FROM logs WHERE device = ? ORDER BY imported_at DESC LIMIT 1',
      [device],
    );
    return r ? { lowC: r.low_c, highC: r.high_c, intervalS: r.interval_s, logId: r.log_id, fw: r.fw } : null;
  }

  async deviceRange(device: string): Promise<{ first: number; last: number } | null> {
    const r = await this.db.getFirstAsync<{ a: number | null; b: number | null }>(
      'SELECT MIN(utc) AS a, MAX(utc) AS b FROM readings WHERE device = ?',
      [device],
    );
    return r && r.a !== null && r.b !== null ? { first: r.a, last: r.b } : null;
  }

  async listTrips(): Promise<Trip[]> {
    return (await this.db.getAllAsync<TripRow>('SELECT * FROM trips ORDER BY end_utc DESC, id DESC')).map(toTrip);
  }

  async getTrip(id: number): Promise<Trip | null> {
    const r = await this.db.getFirstAsync<TripRow>('SELECT * FROM trips WHERE id = ?', [id]);
    return r ? toTrip(r) : null;
  }

  async saveTrip(t: TripInput, now = Date.now()): Promise<number> {
    if (t.endUtc <= t.startUtc) throw new Error('The trip must end after it starts.');
    if (t.id) {
      await this.db.runAsync(
        'UPDATE trips SET device=?, start_utc=?, end_utc=?, label=?, notes=?, low_c=?, high_c=?, interval_s=? WHERE id=?',
        [t.device, t.startUtc, t.endUtc, t.label, t.notes, t.lowC, t.highC, t.intervalS, t.id],
      );
      return t.id;
    }
    const r = await this.db.runAsync(
      `INSERT INTO trips (device, start_utc, end_utc, label, notes, low_c, high_c, interval_s, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [t.device, t.startUtc, t.endUtc, t.label, t.notes, t.lowC, t.highC, t.intervalS, now],
    );
    return r.lastInsertRowId;
  }

  async deleteTrip(id: number) {
    await this.db.runAsync('DELETE FROM trips WHERE id = ?', [id]);
  }

  /** Drops trips that ended, and readings taken, more than a year ago. */
  async prune(now = Date.now()) {
    const cutoff = now - RETENTION_MS;
    await this.db.runAsync('DELETE FROM trips WHERE end_utc < ?', [cutoff]);
    await this.db.runAsync('DELETE FROM readings WHERE utc < ?', [cutoff]);
    await this.db.runAsync(
      'DELETE FROM logs WHERE NOT EXISTS (SELECT 1 FROM readings r WHERE r.device = logs.device AND r.log_id = logs.log_id)',
    );
  }
}
