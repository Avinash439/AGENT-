/**
 * Database access layer — CRUD for passengers, routes, bookings.
 */
import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = process.env.DB_PATH || path.resolve(__dirname, '../../data/tatkal.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

let _db = null;
export function getDb() {
  if (!_db) {
    _db = new Database(DB_PATH);
    _db.pragma('journal_mode = WAL');
    _db.pragma('foreign_keys = ON');
  }
  return _db;
}

// ── Passengers ──────────────────────────────────────────────────────────────

export function addPassenger(p) {
  const db = getDb();
  const stmt = db.prepare(`
    INSERT INTO passengers (name, alias, age, gender, berth_pref, id_type, id_number, mobile, email)
    VALUES (@name, @alias, @age, @gender, @berth_pref, @id_type, @id_number, @mobile, @email)
  `);
  return stmt.run(p);
}

export function updatePassenger(alias, fields) {
  const db = getDb();
  const sets = Object.keys(fields).map(k => `${k} = @${k}`).join(', ');
  const stmt = db.prepare(`UPDATE passengers SET ${sets} WHERE alias = @alias`);
  return stmt.run({ ...fields, alias });
}

export function getPassengerByAlias(alias) {
  return getDb().prepare('SELECT * FROM passengers WHERE alias = ?').get(alias.toLowerCase());
}

export function getPassengerById(id) {
  return getDb().prepare('SELECT * FROM passengers WHERE id = ?').get(id);
}

export function listPassengers() {
  return getDb().prepare('SELECT * FROM passengers ORDER BY name').all();
}

export function deletePassenger(alias) {
  return getDb().prepare('DELETE FROM passengers WHERE alias = ?').run(alias);
}

// ── Station lookup ──────────────────────────────────────────────────────────

export function resolveStation(nameOrCode) {
  const db = getDb();
  const upper = nameOrCode.toUpperCase();
  const lower = nameOrCode.toLowerCase();

  // Exact code match
  const byCode = db.prepare('SELECT * FROM stations WHERE code = ?').get(upper);
  if (byCode) return byCode;

  // Name match (case insensitive)
  const byName = db.prepare("SELECT * FROM stations WHERE LOWER(name) LIKE ?").get(`%${lower}%`);
  if (byName) return byName;

  // Alias match
  const all = db.prepare('SELECT * FROM stations').all();
  for (const s of all) {
    try {
      const aliases = JSON.parse(s.aliases || '[]');
      if (aliases.some(a => lower.includes(a) || a.includes(lower))) return s;
    } catch { /* skip */ }
  }
  return null;
}

// ── Saved Routes ─────────────────────────────────────────────────────────────

export function saveRoute(route) {
  const db = getDb();
  return db.prepare(`
    INSERT OR REPLACE INTO saved_routes (alias, from_station, to_station, from_name, to_name)
    VALUES (@alias, @from_station, @to_station, @from_name, @to_name)
  `).run(route);
}

export function getRoute(alias) {
  return getDb().prepare('SELECT * FROM saved_routes WHERE alias = ?').get(alias.toLowerCase());
}

// ── Bookings ─────────────────────────────────────────────────────────────────

export function createBooking(b) {
  const db = getDb();
  return db.prepare(`
    INSERT INTO bookings (session_id, status, from_station, to_station, travel_date,
                          class, quota, passenger_ids, raw_request)
    VALUES (@session_id, 'PENDING', @from_station, @to_station, @travel_date,
            @class, @quota, @passenger_ids, @raw_request)
  `).run(b);
}

export function updateBooking(sessionId, fields) {
  const db = getDb();
  const sets = Object.keys(fields).map(k => `${k} = @${k}`).join(', ');
  return db.prepare(`UPDATE bookings SET ${sets} WHERE session_id = @session_id`)
    .run({ ...fields, session_id: sessionId });
}

export function getBooking(sessionId) {
  return getDb().prepare('SELECT * FROM bookings WHERE session_id = ?').get(sessionId);
}

export function listBookings(limit = 20) {
  return getDb().prepare('SELECT * FROM bookings ORDER BY created_at DESC LIMIT ?').all(limit);
}
