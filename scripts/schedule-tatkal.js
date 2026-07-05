#!/usr/bin/env node
/**
 * Tatkal Timer — schedules a booking request to fire exactly at
 * Tatkal window open time (10:00 AM for same-day, configurable).
 *
 * Usage:
 *   node scripts/schedule-tatkal.js \
 *     --from SBC --to SC --date 2025-07-06 \
 *     --class 3A --passengers avinash
 */
import { parseArgs } from 'node:util';
import dayjs from 'dayjs';
import chalk from 'chalk';
import dotenv from 'dotenv';
import { TatkalAgent } from '../src/agent/agent.js';
dotenv.config();

const { values: args } = parseArgs({
  options: {
    from:       { type: 'string' },
    to:         { type: 'string' },
    date:       { type: 'string', default: dayjs().add(1,'day').format('YYYY-MM-DD') },
    class:      { type: 'string', default: '3A' },
    passengers: { type: 'string', default: '' },     // comma-separated aliases
    hour:       { type: 'string', default: process.env.TATKAL_OPEN_HOUR  || '10' },
    minute:     { type: 'string', default: process.env.TATKAL_OPEN_MINUTE || '0' },
  },
  strict: false,
});

if (!args.from || !args.to) {
  console.error(chalk.red('Usage: node scripts/schedule-tatkal.js --from SBC --to SC --date YYYY-MM-DD --class 3A --passengers avinash'));
  process.exit(1);
}

const passengerList = args.passengers.split(',').map(s => s.trim()).filter(Boolean);

// Compute next fire time
const now       = dayjs();
let   fireTime  = now
  .hour(parseInt(args.hour))
  .minute(parseInt(args.minute))
  .second(0)
  .millisecond(0);

// If the target time is already past today, shift to tomorrow
if (fireTime.isBefore(now)) {
  fireTime = fireTime.add(1, 'day');
}

const msUntilFire = fireTime.diff(now);
const travelDate  = args.date;

console.log(chalk.bold('\n📅  Tatkal Scheduler'));
console.log(`  Route:      ${args.from} → ${args.to}`);
console.log(`  Travel Date: ${travelDate}`);
console.log(`  Class:      ${args.class}`);
console.log(`  Passengers: ${passengerList.join(', ')}`);
console.log(`  Will book at: ${fireTime.format('DD MMM YYYY HH:mm:ss')} (in ${Math.round(msUntilFire / 1000)}s)\n`);

setTimeout(async () => {
  console.log(chalk.bold.green('\n⏰  Tatkal window open! Starting booking...\n'));

  const agent = new TatkalAgent();
  agent.onStatus = (status, msg) => console.log(chalk.cyan(`  ⟳ [${status}] ${msg}`));

  const query = `Book Tatkal from ${args.from} to ${args.to} on ${travelDate} in ${args.class} for ${passengerList.join(' and ')}`;
  console.log(chalk.yellow(`  Sending: "${query}"\n`));

  try {
    const reply = await agent.chat(query);
    console.log(chalk.green('Agent: ' + reply));
  } catch (err) {
    console.error(chalk.red('Booking error: ' + err.message));
    process.exit(1);
  }
}, msUntilFire);
