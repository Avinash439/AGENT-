#!/usr/bin/env node
/**
 * Interactive CLI — chat interface for the Tatkal Booking Agent.
 * Run: node src/agent/cli.js
 */
import readline from 'readline';
import chalk from 'chalk';
import dotenv from 'dotenv';
import { TatkalAgent } from './agent.js';
dotenv.config();

const agent = new TatkalAgent();

// Status update handler — prints inline progress to terminal
agent.onStatus = (status, message) => {
  console.log(chalk.cyan(`  ⟳ [${status}] ${message}`));
};

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
  terminal: true,
});

// Banner
console.log(chalk.bold.green('\n╔══════════════════════════════════════════════╗'));
console.log(chalk.bold.green('║       🚂  TATKAL BOOKING AI AGENT  🚂        ║'));
console.log(chalk.bold.green('╚══════════════════════════════════════════════╝'));
console.log(chalk.gray('  Powered by OpenAI + Playwright + IRCTC\n'));
console.log(chalk.white('  Try: ') + chalk.yellow('"Book Tatkal from Bangalore to Hyderabad tomorrow in 3AC for Avinash"'));
console.log(chalk.white('  Or:  ') + chalk.yellow('"Add passenger Avinash, age 28, male, Aadhaar 1234-5678-9012"'));
console.log(chalk.white('  Or:  ') + chalk.yellow('"Show my passengers" | "Show recent bookings" | "exit"\n'));

function prompt() {
  rl.question(chalk.bold.blue('You: '), async (input) => {
    const text = input.trim();
    if (!text) { prompt(); return; }

    if (['exit', 'quit', 'bye'].includes(text.toLowerCase())) {
      console.log(chalk.green('\nGoodbye! Happy travels! 🚂\n'));
      rl.close();
      process.exit(0);
    }

    if (text.toLowerCase() === 'reset') {
      agent.resetHistory();
      console.log(chalk.gray('  Conversation reset.\n'));
      prompt();
      return;
    }

    try {
      process.stdout.write(chalk.bold.green('Agent: '));
      const reply = await agent.chat(text);
      console.log(chalk.green(reply));
      console.log();
    } catch (err) {
      console.error(chalk.red('  Error: ' + err.message));
    }
    prompt();
  });
}

prompt();
