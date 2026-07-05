/**
 * Multi-channel notification service.
 * Supports: Telegram, Email (SMTP), WhatsApp (Twilio).
 */
import nodemailer from 'nodemailer';
import dotenv from 'dotenv';
import { createLogger } from '../utils/logger.js';
dotenv.config();

const log = createLogger('notifications');

// ── Telegram ─────────────────────────────────────────────────────────────────

async function sendTelegram(message) {
  const token  = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) return;

  try {
    const url = `https://api.telegram.org/bot${token}/sendMessage`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: message, parse_mode: 'Markdown' }),
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.description);
    log.info('Telegram notification sent');
  } catch (err) {
    log.error('Telegram notification failed:', err.message);
  }
}

// ── Email ─────────────────────────────────────────────────────────────────────

async function sendEmail(subject, message) {
  const host = process.env.SMTP_HOST;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  const to   = process.env.NOTIFY_EMAIL;
  if (!host || !user || !pass || !to) return;

  try {
    const transporter = nodemailer.createTransport({
      host,
      port: parseInt(process.env.SMTP_PORT || '587'),
      secure: process.env.SMTP_PORT === '465',
      auth: { user, pass },
    });
    await transporter.sendMail({
      from: `"Tatkal Agent" <${user}>`,
      to,
      subject,
      text: message,
      html: `<pre style="font-family:monospace">${message.replace(/\n/g,'<br/>')}</pre>`,
    });
    log.info('Email notification sent to', to);
  } catch (err) {
    log.error('Email notification failed:', err.message);
  }
}

// ── WhatsApp via Twilio ───────────────────────────────────────────────────────

async function sendWhatsApp(message) {
  const sid   = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  const from  = process.env.TWILIO_WHATSAPP_FROM;
  const to    = process.env.TWILIO_WHATSAPP_TO;
  if (!sid || !token || !from || !to) return;

  try {
    const encoded = Buffer.from(`${sid}:${token}`).toString('base64');
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: 'POST',
      headers: {
        'Authorization': `Basic ${encoded}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ From: from, To: to, Body: message }),
    });
    const data = await res.json();
    if (data.error_code) throw new Error(data.message);
    log.info('WhatsApp notification sent');
  } catch (err) {
    log.error('WhatsApp notification failed:', err.message);
  }
}

// ── Unified send ─────────────────────────────────────────────────────────────

export async function sendNotification({ subject, message }) {
  await Promise.allSettled([
    sendTelegram(`*${subject}*\n\n${message}`),
    sendEmail(subject, message),
    sendWhatsApp(`${subject}\n\n${message}`),
  ]);
}
