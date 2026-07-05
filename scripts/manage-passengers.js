#!/usr/bin/env node
/**
 * Quick passenger management CLI.
 * node scripts/manage-passengers.js add
 * node scripts/manage-passengers.js list
 * node scripts/manage-passengers.js delete <alias>
 */
import readline from 'readline';
import chalk from 'chalk';
import dotenv from 'dotenv';
import { addPassenger, listPassengers, deletePassenger, getPassengerByAlias } from '../src/db/db.js';
dotenv.config();

const [,, cmd, ...rest] = process.argv;

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const ask = (q) => new Promise(res => rl.question(chalk.yellow(q), res));

async function main() {
  switch (cmd) {
    case 'list': {
      const passengers = listPassengers();
      if (passengers.length === 0) {
        console.log(chalk.gray('No passengers saved.'));
      } else {
        console.log(chalk.bold('\n  Saved Passengers\n  ' + '─'.repeat(60)));
        for (const p of passengers) {
          console.log(
            chalk.white(`  ${p.alias.padEnd(12)}`) +
            chalk.cyan(`${p.name.padEnd(25)}`) +
            chalk.gray(`Age:${p.age} ${p.gender} | ${p.id_type} ${p.id_number}`)
          );
        }
        console.log();
      }
      break;
    }

    case 'delete': {
      const alias = rest[0];
      if (!alias) { console.error(chalk.red('Usage: manage-passengers.js delete <alias>')); break; }
      const p = getPassengerByAlias(alias);
      if (!p) { console.error(chalk.red(`Passenger "${alias}" not found.`)); break; }
      const confirm = await ask(`Delete ${p.name} (${alias})? [y/N] `);
      if (confirm.toLowerCase() === 'y') {
        deletePassenger(alias);
        console.log(chalk.green(`✅  Deleted "${alias}"`));
      }
      break;
    }

    case 'add': {
      console.log(chalk.bold('\n  Add Passenger Profile\n'));
      const name       = await ask('Full name (as on ID): ');
      const alias      = await ask('Alias (e.g. "avinash"): ');
      const age        = await ask('Age: ');
      const gender     = await ask('Gender [M/F/T]: ');
      const berth      = await ask('Berth preference [LB/MB/UB/SL/SU/WS/ND] (default LB): ') || 'LB';
      const idType     = await ask('ID type [AADHAAR/PAN/PASSPORT/VOTER_ID/DRIVING_LICENSE]: ') || 'AADHAAR';
      const idNumber   = await ask('ID number: ');
      const mobile     = await ask('Mobile (optional): ');
      const email      = await ask('Email (optional): ');

      addPassenger({ name, alias: alias.toLowerCase(), age: parseInt(age), gender: gender.toUpperCase(),
        berth_pref: berth.toUpperCase(), id_type: idType.toUpperCase(), id_number: idNumber, mobile, email });
      console.log(chalk.green(`\n✅  Passenger "${name}" saved as alias "${alias.toLowerCase()}"\n`));
      break;
    }

    default:
      console.log(chalk.white('Usage:\n  node scripts/manage-passengers.js add\n  node scripts/manage-passengers.js list\n  node scripts/manage-passengers.js delete <alias>'));
  }
  rl.close();
}

main().catch(err => { console.error(chalk.red(err.message)); rl.close(); process.exit(1); });
