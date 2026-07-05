/**
 * Database setup — creates SQLite schema for passengers, bookings, trains.
 * Run once: node src/db/setup.js
 */
import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = process.env.DB_PATH || path.resolve(__dirname, '../../data/tatkal.db');

// Ensure data directory exists
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  -- ── Passenger Profiles ───────────────────────────────────────
  CREATE TABLE IF NOT EXISTS passengers (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT    NOT NULL,           -- e.g. "Avinash Kumar"
    alias       TEXT    UNIQUE NOT NULL,    -- e.g. "avinash" (used in natural language)
    age         INTEGER NOT NULL,
    gender      TEXT    NOT NULL CHECK(gender IN ('M','F','T')),
    berth_pref  TEXT    DEFAULT 'LB'       CHECK(berth_pref IN ('LB','MB','UB','SL','SU','WS','ND')),
    id_type     TEXT    NOT NULL DEFAULT 'AADHAAR' CHECK(id_type IN ('AADHAAR','PAN','PASSPORT','VOTER_ID','DRIVING_LICENSE')),
    id_number   TEXT    NOT NULL,
    mobile      TEXT,
    email       TEXT,
    created_at  DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at  DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  -- ── Saved Routes ─────────────────────────────────────────────
  CREATE TABLE IF NOT EXISTS saved_routes (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    alias        TEXT UNIQUE NOT NULL,     -- e.g. "blr-hyd"
    from_station TEXT NOT NULL,            -- station code e.g. "SBC"
    to_station   TEXT NOT NULL,            -- station code e.g. "SC"
    from_name    TEXT,                     -- human name e.g. "Bangalore"
    to_name      TEXT,                     -- human name e.g. "Hyderabad"
    created_at   DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  -- ── Booking Sessions ─────────────────────────────────────────
  CREATE TABLE IF NOT EXISTS bookings (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id      TEXT UNIQUE NOT NULL,
    status          TEXT NOT NULL DEFAULT 'PENDING'
                        CHECK(status IN ('PENDING','SEARCHING','FILLING','AWAITING_PAYMENT',
                                        'BOOKED','FAILED','CANCELLED')),
    from_station    TEXT NOT NULL,
    to_station      TEXT NOT NULL,
    travel_date     TEXT NOT NULL,         -- YYYY-MM-DD
    train_number    TEXT,
    train_name      TEXT,
    class           TEXT NOT NULL DEFAULT '3A',
    quota           TEXT NOT NULL DEFAULT 'TATKAL',
    pnr             TEXT,
    total_fare      REAL,
    passenger_ids   TEXT NOT NULL,         -- JSON array of passenger IDs
    raw_request     TEXT,                  -- original user message
    error_message   TEXT,
    created_at      DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at      DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  -- ── Station Code Cache ────────────────────────────────────────
  CREATE TABLE IF NOT EXISTS stations (
    code        TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    state       TEXT,
    aliases     TEXT                       -- JSON array of city name aliases
  );

  -- ── Auto-update updated_at ────────────────────────────────────
  CREATE TRIGGER IF NOT EXISTS passengers_updated
    AFTER UPDATE ON passengers
    BEGIN
      UPDATE passengers SET updated_at = CURRENT_TIMESTAMP WHERE id = NEW.id;
    END;

  CREATE TRIGGER IF NOT EXISTS bookings_updated
    AFTER UPDATE ON bookings
    BEGIN
      UPDATE bookings SET updated_at = CURRENT_TIMESTAMP WHERE id = NEW.id;
    END;
`);

// ── Seed common stations ─────────────────────────────────────────────────────
const seedStations = db.prepare(`
  INSERT OR IGNORE INTO stations(code, name, state, aliases) VALUES (?,?,?,?)
`);

const stations = [
  ['SBC',  'KSR Bengaluru',             'Karnataka', JSON.stringify(['bangalore','bengaluru','blr'])],
  ['MYS',  'Mysuru Junction',           'Karnataka', JSON.stringify(['mysore','mysuru'])],
  ['SC',   'Secunderabad Junction',     'Telangana',  JSON.stringify(['secunderabad'])],
  ['HYB',  'Hyderabad Deccan',          'Telangana',  JSON.stringify(['hyderabad','hyd'])],
  ['CSTM', 'Chhatrapati Shivaji Terminus','Maharashtra',JSON.stringify(['mumbai','bombay','cst'])],
  ['NDLS', 'New Delhi',                 'Delhi',      JSON.stringify(['new delhi','delhi','ndls'])],
  ['MAS',  'Chennai Central',           'Tamil Nadu', JSON.stringify(['chennai','madras'])],
  ['PUNE', 'Pune Junction',             'Maharashtra',JSON.stringify(['pune','poona'])],
  ['ADI',  'Ahmedabad Junction',        'Gujarat',    JSON.stringify(['ahmedabad','amd'])],
  ['CCT',  'Kolkata',                   'West Bengal',JSON.stringify(['kolkata','calcutta','howrah'])],
  ['HWH',  'Howrah Junction',           'West Bengal',JSON.stringify(['howrah'])],
];

const insertMany = db.transaction((rows) => {
  for (const row of rows) seedStations.run(...row);
});
insertMany(stations);

console.log('✅  Database ready at', DB_PATH);
console.log('    Tables: passengers, saved_routes, bookings, stations');
db.close();
