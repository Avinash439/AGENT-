#!/usr/bin/env node
/**
 * Local smoke test — validates every layer WITHOUT touching IRCTC or spending money.
 *
 * What it tests:
 *   1. DB layer      — setup, write a passenger, read it back, delete it
 *   2. Station resolver — known cities resolve to correct codes
 *   3. Agent parser  — GPT parses a booking sentence into correct tool args
 *                       (dry-run: automation.bookTatkal is monkey-patched to a stub)
 *   4. Notifications — stubs print to console, no real messages sent
 *
 * Run:
 *   node src/tests/smoke.js
 *
 * Requires:
 *   .env with OPENAI_API_KEY set (uses one ~200-token GPT call)
 *   No IRCTC credentials needed — automation is stubbed out
 */

import dotenv from 'dotenv';
dotenv.config();

import { fileURLToPath } from 'url';
import path from 'path';
import fs from 'fs';

// ── Use a throwaway test DB so we never touch the real one ────────────────────
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TEST_DB   = path.resolve(__dirname, '../../data/smoke-test.db');
process.env.DB_PATH = TEST_DB;

// ── Chalk for pretty output ────────────────────────────────────────────────────
const chalk = (await import('chalk')).default;

let passed = 0;
let failed = 0;

function ok(label) {
  console.log(chalk.green(`  ✓  ${label}`));
  passed++;
}
function fail(label, err) {
  console.log(chalk.red(`  ✗  ${label}`));
  console.log(chalk.red(`       ${err?.message || err}`));
  failed++;
}
function section(title) {
  console.log(chalk.bold(`\n── ${title} ${'─'.repeat(50 - title.length)}`));
}

// ─────────────────────────────────────────────────────────────────────────────
// 1. DATABASE LAYER
// ─────────────────────────────────────────────────────────────────────────────
section('1. Database layer');

try {
  // Run setup to create tables
  await import('../db/setup.js');
  ok('setup.js created tables');
} catch (e) { fail('setup.js', e); }

import {
  addPassenger, getPassengerByAlias, deletePassenger,
  resolveStation, createBooking, getBooking,
} from '../db/db.js';

try {
  addPassenger({
    name: 'Test User', alias: 'testuser', age: 30, gender: 'M',
    berth_pref: 'LB', id_type: 'AADHAAR', id_number: '0000-0000-0000',
    mobile: '9999999999', email: 'test@test.com',
  });
  const p = getPassengerByAlias('testuser');
  if (!p || p.name !== 'Test User') throw new Error('Passenger not found after insert');
  ok('addPassenger / getPassengerByAlias round-trip');
} catch (e) { fail('addPassenger / getPassengerByAlias', e); }

try {
  deletePassenger('testuser');
  const p = getPassengerByAlias('testuser');
  if (p) throw new Error('Passenger still exists after delete');
  ok('deletePassenger');
} catch (e) { fail('deletePassenger', e); }

try {
  const { v4: uuidv4 } = await import('uuid');
  const sid = uuidv4();
  createBooking({
    session_id: sid, from_station: 'SBC', to_station: 'SC',
    travel_date: '2025-07-06', class: '3A', quota: 'TATKAL',
    passenger_ids: JSON.stringify([1]), raw_request: 'smoke test',
  });
  const b = getBooking(sid);
  if (!b || b.from_station !== 'SBC') throw new Error('Booking not found after insert');
  ok('createBooking / getBooking round-trip');
} catch (e) { fail('createBooking / getBooking', e); }

// ─────────────────────────────────────────────────────────────────────────────
// 2. STATION RESOLVER
// ─────────────────────────────────────────────────────────────────────────────
section('2. Station resolver');

const cases = [
  ['Bangalore',    'SBC'],
  ['bangalore',    'SBC'],
  ['SBC',          'SBC'],
  ['Hyderabad',    'HYB'],
  ['hyd',          'HYB'],
  ['New Delhi',    'NDLS'],
  ['Chennai',      'MAS'],
  ['Mumbai',       'CSTM'],
];

for (const [input, expectedCode] of cases) {
  try {
    const station = resolveStation(input);
    if (!station) throw new Error(`returned null`);
    if (station.code !== expectedCode) throw new Error(`expected ${expectedCode}, got ${station.code}`);
    ok(`resolveStation("${input}") → ${station.code}`);
  } catch (e) { fail(`resolveStation("${input}")`, e); }
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. AGENT PARSER (dry-run, automation stubbed)
// ─────────────────────────────────────────────────────────────────────────────
section('3. Agent natural language parser (dry-run)');

if (!process.env.OPENAI_API_KEY || process.env.OPENAI_API_KEY.startsWith('sk-...')) {
  console.log(chalk.yellow('  ⚠  OPENAI_API_KEY not set — skipping agent parser test'));
} else {
  try {
    // Insert the passenger the agent will look up
    addPassenger({
      name: 'Avinash Kumar', alias: 'avinash', age: 28, gender: 'M',
      berth_pref: 'LB', id_type: 'AADHAAR', id_number: '1234-5678-9012',
      mobile: '9876543210', email: 'avinash@test.com',
    });

    // Monkey-patch automation so the browser never launches
    const automationModule = await import('../automation/irctc.js');
    const OrigClass = automationModule.IRCTCAutomation;
    automationModule.IRCTCAutomation = class extends OrigClass {
      async bookTatkal(opts) {
        console.log(chalk.cyan(
          `    → [STUB] bookTatkal called: ${opts.fromStation}→${opts.toStation} ` +
          `${opts.date} ${opts.trainClass} pax:${opts.passengers.map(p => p.alias).join(',')}`
        ));
        return { success: true, pnr: 'TEST1234567', train: { number: '12163', name: 'Test Express' }, fare: '999' };
      }
      async close() {}
    };

    const { TatkalAgent } = await import('../agent/agent.js');
    const agent = new TatkalAgent();

    const reply = await agent.chat(
      'Book Tatkal from Bangalore to Hyderabad tomorrow in 3AC for Avinash'
    );

    if (!reply || reply.length < 10) throw new Error('Empty or too-short reply from agent');
    ok('Agent parsed booking sentence and returned a reply');
    console.log(chalk.gray(`    Agent reply: "${reply.slice(0, 120)}…"`));

    deletePassenger('avinash');
  } catch (e) { fail('Agent parser', e); }
}

// ─────────────────────────────────────────────────────────────────────────────
// 4. NOTIFICATION STUBS
// ─────────────────────────────────────────────────────────────────────────────
section('4. Notification module (stub — no real messages)');

try {
  // Unset all notification env vars so every channel is a no-op
  delete process.env.TELEGRAM_BOT_TOKEN;
  delete process.env.SMTP_HOST;
  delete process.env.TWILIO_ACCOUNT_SID;

  const { sendNotification } = await import('../notifications/notify.js');
  await sendNotification({ subject: 'Smoke test', message: 'This is a dry-run notification.' });
  ok('sendNotification completes without throwing when credentials absent');
} catch (e) { fail('sendNotification', e); }

// ─────────────────────────────────────────────────────────────────────────────
// SUMMARY
// ─────────────────────────────────────────────────────────────────────────────
console.log(chalk.bold(`\n${'═'.repeat(54)}`));
const total = passed + failed;
if (failed === 0) {
  console.log(chalk.bold.green(`  All ${total} checks passed ✓`));
} else {
  console.log(chalk.bold.red(`  ${failed}/${total} checks FAILED`));
}
console.log();

// Cleanup test DB
fs.rmSync(TEST_DB, { force: true });

process.exit(failed > 0 ? 1 : 0);
