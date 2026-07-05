/**
 * Main entry point — runs a simple Tatkal agent loop.
 * Delegates to src/agent/cli.js for the full interactive experience.
 */
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';
import path from 'path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Ensure DB is initialized
try {
  execSync(`node ${path.join(__dirname, 'src/db/setup.js')}`, { stdio: 'inherit' });
} catch { /* already set up */ }

// Launch the CLI agent
await import('./src/agent/cli.js');
