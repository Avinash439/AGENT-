/**
 * Winston-based structured logger.
 */
import winston from 'winston';
import path from 'path';
import fs from 'fs';
import dotenv from 'dotenv';
dotenv.config();

const LOG_DIR = process.env.LOG_DIR || './logs';
fs.mkdirSync(LOG_DIR, { recursive: true });

const { combine, timestamp, colorize, printf, errors } = winston.format;

const fmt = printf(({ level, message, timestamp, stack, ...meta }) => {
  const metaStr = Object.keys(meta).length ? ' ' + JSON.stringify(meta) : '';
  return `${timestamp} [${level}] ${stack || message}${metaStr}`;
});

export function createLogger(label) {
  return winston.createLogger({
    level: process.env.LOG_LEVEL || 'info',
    format: combine(errors({ stack: true }), timestamp({ format: 'HH:mm:ss' }), fmt),
    defaultMeta: { service: label },
    transports: [
      new winston.transports.Console({
        format: combine(colorize(), timestamp({ format: 'HH:mm:ss' }), fmt),
      }),
      new winston.transports.File({
        filename: path.join(LOG_DIR, 'agent.log'),
        maxsize: 5 * 1024 * 1024,
        maxFiles: 5,
        tailable: true,
      }),
    ],
  });
}
