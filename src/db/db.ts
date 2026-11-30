/**
 * Local storage: a real SQLite database (sql.js / WebAssembly), saved to the
 * browser's IndexedDB after every write. Everything the UI stores goes through
 * this module, so cloud sync can be added here later.
 */
import initSqlJs, { type Database, type SqlValue } from 'sql.js';
import type { BoxState, ParsedLog, Reading } from '../core/types';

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
  logId: string;
  added: number;
  alreadyHad: number;
  firstNewUtc: number | null;
  lastNewUtc: number | null;
}

export interface Persistence {
  load(): Promise<Uint8Array | null>;
  save(bytes: Uint8Array): Promise<void>;
}

const RETENTION_MS = 365 * 24 * 3600_000;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS logs (
  device TEXT NOT NULL,
  log_id TEXT NOT NULL,
  interval_s REAL NOT NULL,
  low_c REAL NOT NULL,
  high_c REAL NOT NULL,
  fw TEXT,
  extra_json TEXT NOT NULL DEFAULT '{}',
  imported_at INTEGER NOT NULL,
  PRIMARY KEY (device, log_id)
);
CREATE TABLE IF NOT EXISTS readings (
  device TEXT NOT NULL,
  log_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  utc INTEGER NOT NULL,
  t1 REAL, t2 REAL, t3 REAL,
  batt_v REAL,
  state TEXT,
  PRIMARY KEY (device, log_id, seq)
);
CREATE INDEX IF NOT EXISTS readings_by_time ON readings (device, utc);
CREATE TABLE IF NOT EXISTS trips (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  device TEXT NOT NULL,
  start_utc INTEGER NOT NULL,
  end_utc INTEGER NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  low_c REAL NOT NULL,
  high_c REAL NOT NULL,
  interval_s REAL NOT NULL,
  created_at INTEGER NOT NULL
);
`;

export class Store {
  private constructor(private db: Database, private persistence: Persistence | null) {}

  static async open(opts: { wasmUrl?: string; persistence?: Persistence | null } = {}): Promise<Store> {
    const SQL = await initSqlJs(opts.wasmUrl ? { locateFile: () => opts.wasmUrl! } : undefined);
    const bytes = opts.persistence ? await opts.persistence.load() : null;
    const db = bytes ? new SQL.Database(bytes) : new SQL.Database();
    db.run('PRAGMA foreign_keys = ON;');
    db.run(SCHEMA);
    return new Store(db, opts.persistence ?? null);
  }

  private rows(sql: string, params: SqlValue[] = []): Record<string, SqlValue>[] {
    const stmt = this.db.prepare(sql);
    stmt.bind(params);
    const out: Record<string, SqlValue>[] = [];
    while (stmt.step()) out.push(stmt.getAsObject());
    stmt.free();
    return out;
  }

  private async flush() {
    if (this.persistence) await this.persistence.save(this.db.export());
  }

  /** Adds readings it doesn't have yet. Re-importing the same file adds nothing. */
  async importLog({ header, readings }: ParsedLog, now = Date.now()): Promise<ImportResult> {
    const result: ImportResult = {
      device: header.device, logId: header.logId, added: 0, alreadyHad: 0, firstNewUtc: null, lastNewUtc: null,
    };
    this.db.run('BEGIN');
    try {
      this.db.run(
        `INSERT OR IGNORE INTO logs (device, log_id, interval_s, low_c, high_c, fw, extra_json, imported_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [header.device, header.logId, header.intervalS, header.lowC, header.highC, header.fw, JSON.stringify(header.extra), now],
      );
      const stmt = this.db.prepare(
        `INSERT OR IGNORE INTO readings (device, log_id, seq, utc, t1, t2, t3, batt_v, state)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of readings) {
        stmt.run([header.device, header.logId, r.seq, r.utc, r.t[0], r.t[1], r.t[2], r.battV, r.state]);
        if (this.db.getRowsModified() > 0) {
          result.added++;
          if (result.firstNewUtc === null || r.utc < result.firstNewUtc) result.firstNewUtc = r.utc;
          if (result.lastNewUtc === null || r.utc > result.lastNewUtc) result.lastNewUtc = r.utc;
        } else {
          result.alreadyHad++;
          // The box may have corrected this reading's time since the last import.
          this.db.run('UPDATE readings SET utc = ? WHERE device = ? AND log_id = ? AND seq = ?', [r.utc, header.device, header.logId, r.seq]);
        }
      }
      stmt.free();
      this.db.run('COMMIT');
    } catch (e) {
      this.db.run('ROLLBACK');
      throw e;
    }
    await this.flush();
    return result;
  }

  readings(device: string, fromUtc: number, toUtc: number): Reading[] {
    return this.rows(
      `SELECT seq, utc, t1, t2, t3, batt_v, state FROM readings
       WHERE device = ? AND utc BETWEEN ? AND ? ORDER BY utc, seq`,
      [device, fromUtc, toUtc],
    ).map((r) => ({
      seq: r.seq as number,
      utc: r.utc as number,
      t: [r.t1 as number | null, r.t2 as number | null, r.t3 as number | null],
      battV: r.batt_v as number | null,
      state: r.state as BoxState | null,
    }));
  }

  /** Latest limits the box reported in its header. */
  deviceLimits(device: string): { lowC: number; highC: number; intervalS: number; logId: string; fw: string | null } | null {
    const r = this.rows(
      'SELECT log_id, low_c, high_c, interval_s, fw FROM logs WHERE device = ? ORDER BY imported_at DESC LIMIT 1',
      [device],
    )[0];
    return r
      ? { lowC: r.low_c as number, highC: r.high_c as number, intervalS: r.interval_s as number, logId: r.log_id as string, fw: r.fw as string | null }
      : null;
  }

  deviceRange(device: string): { first: number; last: number } | null {
    const r = this.rows('SELECT MIN(utc) AS a, MAX(utc) AS b FROM readings WHERE device = ?', [device])[0];
    return r && r.a !== null ? { first: r.a as number, last: r.b as number } : null;
  }

  listTrips(): Trip[] {
    return this.rows('SELECT * FROM trips ORDER BY end_utc DESC, id DESC').map(toTrip);
  }

  getTrip(id: number): Trip | null {
    const r = this.rows('SELECT * FROM trips WHERE id = ?', [id])[0];
    return r ? toTrip(r) : null;
  }

  async saveTrip(t: TripInput, now = Date.now()): Promise<number> {
    if (t.endUtc <= t.startUtc) throw new Error('The trip must end after it starts.');
    if (t.id) {
      this.db.run(
        `UPDATE trips SET device=?, start_utc=?, end_utc=?, label=?, notes=?, low_c=?, high_c=?, interval_s=? WHERE id=?`,
        [t.device, t.startUtc, t.endUtc, t.label, t.notes, t.lowC, t.highC, t.intervalS, t.id],
      );
      await this.flush();
      return t.id;
    }
    this.db.run(
      `INSERT INTO trips (device, start_utc, end_utc, label, notes, low_c, high_c, interval_s, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [t.device, t.startUtc, t.endUtc, t.label, t.notes, t.lowC, t.highC, t.intervalS, now],
    );
    const id = this.rows('SELECT last_insert_rowid() AS id')[0].id as number;
    await this.flush();
    return id;
  }

  async deleteTrip(id: number) {
    this.db.run('DELETE FROM trips WHERE id = ?', [id]);
    await this.flush();
  }

  /** Drops trips that ended, and readings taken, more than a year ago. */
  async prune(now = Date.now()): Promise<{ trips: number; readings: number }> {
    const cutoff = now - RETENTION_MS;
    this.db.run('DELETE FROM trips WHERE end_utc < ?', [cutoff]);
    const trips = this.db.getRowsModified();
    this.db.run('DELETE FROM readings WHERE utc < ?', [cutoff]);
    const readings = this.db.getRowsModified();
    this.db.run('DELETE FROM logs WHERE NOT EXISTS (SELECT 1 FROM readings r WHERE r.device = logs.device AND r.log_id = logs.log_id)');
    if (trips || readings) await this.flush();
    return { trips, readings };
  }
}

function toTrip(r: Record<string, SqlValue>): Trip {
  return {
    id: r.id as number,
    device: r.device as string,
    startUtc: r.start_utc as number,
    endUtc: r.end_utc as number,
    label: r.label as string,
    notes: r.notes as string,
    lowC: r.low_c as number,
    highC: r.high_c as number,
    intervalS: r.interval_s as number,
    createdAt: r.created_at as number,
  };
}

/** Saves the whole SQLite file as one blob in IndexedDB. */
export function indexedDbPersistence(name = 'coldchain', key = 'sqlite'): Persistence {
  const open = () =>
    new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(name, 1);
      req.onupgradeneeded = () => req.result.createObjectStore('files');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  return {
    async load() {
      const db = await open();
      return new Promise((resolve, reject) => {
        const req = db.transaction('files').objectStore('files').get(key);
        req.onsuccess = () => resolve((req.result as Uint8Array | undefined) ?? null);
        req.onerror = () => reject(req.error);
      });
    },
    async save(bytes) {
      const db = await open();
      return new Promise((resolve, reject) => {
        const tx = db.transaction('files', 'readwrite');
        tx.objectStore('files').put(bytes, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    },
  };
}
