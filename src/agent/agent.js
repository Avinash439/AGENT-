/**
 * AI Agent Core — parses natural language booking requests using OpenAI
 * function calling and orchestrates the full booking pipeline.
 */
import OpenAI from 'openai';
import dayjs from 'dayjs';
import { v4 as uuidv4 } from 'uuid';
import dotenv from 'dotenv';
import {
  getPassengerByAlias, resolveStation,
  createBooking, updateBooking, listPassengers,
  addPassenger, deletePassenger, listBookings,
} from '../db/db.js';
import { IRCTCAutomation } from '../automation/irctc.js';
import { sendNotification } from '../notifications/notify.js';
import { createLogger } from '../utils/logger.js';
dotenv.config();

const log = createLogger('agent');

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
const MODEL = process.env.OPENAI_MODEL || 'gpt-4o';

// ── Tool definitions for OpenAI function calling ──────────────────────────────

const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'book_tatkal',
      description:
        'Book a Tatkal train ticket on IRCTC. Use when the user asks to book a ticket. ' +
        'Resolve passenger aliases from the local database. Resolve city names to station codes.',
      parameters: {
        type: 'object',
        properties: {
          from_city: { type: 'string', description: 'Origin city or station code, e.g. "Bangalore" or "SBC"' },
          to_city:   { type: 'string', description: 'Destination city or station code, e.g. "Hyderabad" or "SC"' },
          date:      { type: 'string', description: 'Travel date in YYYY-MM-DD format. Use "tomorrow" relative to today.' },
          class:     { type: 'string', enum: ['1A','2A','3A','SL','CC','2S','EC'], description: 'Train class' },
          passengers:{ type: 'array', items: { type: 'string' }, description: 'List of passenger aliases from the database, e.g. ["avinash"]' },
          quota:     { type: 'string', enum: ['TATKAL','GENERAL','LADIES'], default: 'TATKAL' },
        },
        required: ['from_city', 'to_city', 'date', 'class', 'passengers'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'add_passenger',
      description: 'Save a new passenger profile to the local database.',
      parameters: {
        type: 'object',
        properties: {
          name:       { type: 'string', description: 'Full name as on ID' },
          alias:      { type: 'string', description: 'Short alias for referencing, e.g. "avinash"' },
          age:        { type: 'integer' },
          gender:     { type: 'string', enum: ['M','F','T'] },
          berth_pref: { type: 'string', enum: ['LB','MB','UB','SL','SU','WS','ND'], default: 'LB' },
          id_type:    { type: 'string', enum: ['AADHAAR','PAN','PASSPORT','VOTER_ID','DRIVING_LICENSE'], default: 'AADHAAR' },
          id_number:  { type: 'string' },
          mobile:     { type: 'string' },
          email:      { type: 'string' },
        },
        required: ['name', 'alias', 'age', 'gender', 'id_type', 'id_number'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_passengers',
      description: 'List all saved passenger profiles.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delete_passenger',
      description: 'Remove a passenger profile by alias.',
      parameters: {
        type: 'object',
        properties: { alias: { type: 'string' } },
        required: ['alias'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_bookings',
      description: 'Show recent booking history.',
      parameters: {
        type: 'object',
        properties: { limit: { type: 'integer', default: 10 } },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'check_station',
      description: 'Resolve a city name to an IRCTC station code.',
      parameters: {
        type: 'object',
        properties: { city: { type: 'string' } },
        required: ['city'],
      },
    },
  },
];

// ── Tool executor ─────────────────────────────────────────────────────────────

async function executeTool(name, args, onStatus) {
  switch (name) {

    case 'book_tatkal': {
      // Resolve stations
      const fromStation = resolveStation(args.from_city);
      const toStation   = resolveStation(args.to_city);
      if (!fromStation) return { error: `Unknown origin: "${args.from_city}". Use add station or try full station name.` };
      if (!toStation)   return { error: `Unknown destination: "${args.to_city}". Use add station or try full station name.` };

      // Resolve date
      let date = args.date;
      if (date === 'tomorrow') date = dayjs().add(1, 'day').format('YYYY-MM-DD');
      else if (date === 'today') date = dayjs().format('YYYY-MM-DD');

      // Resolve passengers
      const passengers = [];
      for (const alias of args.passengers) {
        const p = getPassengerByAlias(alias);
        if (!p) return { error: `Passenger "${alias}" not found in database. Please add them first.` };
        passengers.push(p);
      }

      // Create booking record
      const sessionId = uuidv4();
      createBooking({
        session_id:   sessionId,
        from_station: fromStation.code,
        to_station:   toStation.code,
        travel_date:  date,
        class:        args.class,
        quota:        args.quota || 'TATKAL',
        passenger_ids: JSON.stringify(passengers.map(p => p.id)),
        raw_request:  JSON.stringify(args),
      });

      // Launch automation
      const automation = new IRCTCAutomation();
      automation.onStatusUpdate = onStatus;

      updateBooking(sessionId, { status: 'SEARCHING' });

      const result = await automation.bookTatkal({
        fromStation: fromStation.code,
        toStation:   toStation.code,
        date, trainClass: args.class, passengers,
        onStatus,
      });

      if (result.success) {
        updateBooking(sessionId, {
          status: 'BOOKED',
          pnr: result.pnr,
          train_number: result.train?.number,
          train_name:   result.train?.name,
          total_fare:   parseFloat(result.fare) || null,
        });
        await sendNotification({
          subject: `✅ Tatkal Booked! PNR: ${result.pnr}`,
          message: `Your Tatkal ticket is confirmed!\n\nPNR: ${result.pnr}\nTrain: ${result.train?.number} - ${result.train?.name}\nRoute: ${fromStation.name} → ${toStation.name}\nDate: ${date}\nPassengers: ${passengers.map(p => p.name).join(', ')}\nFare: ₹${result.fare}`,
        });
        await automation.close();
        return { success: true, pnr: result.pnr, train: result.train, fare: result.fare, session_id: sessionId };
      } else {
        updateBooking(sessionId, { status: 'FAILED', error_message: result.error });
        await sendNotification({
          subject: `❌ Tatkal Booking Failed`,
          message: `Booking attempt failed.\nRoute: ${fromStation.name} → ${toStation.name}\nDate: ${date}\nError: ${result.error}`,
        });
        return { success: false, error: result.error, session_id: sessionId };
      }
    }

    case 'add_passenger': {
      try {
        addPassenger({ ...args, alias: args.alias.toLowerCase() });
        return { success: true, message: `Passenger "${args.name}" saved with alias "${args.alias}".` };
      } catch (e) {
        return { error: e.message };
      }
    }

    case 'list_passengers': {
      const passengers = listPassengers();
      if (passengers.length === 0) return { passengers: [], message: 'No passengers saved yet.' };
      return { passengers: passengers.map(p => ({
        alias: p.alias, name: p.name, age: p.age,
        gender: p.gender, berth_pref: p.berth_pref, id_type: p.id_type,
      }))};
    }

    case 'delete_passenger': {
      deletePassenger(args.alias);
      return { success: true, message: `Passenger "${args.alias}" removed.` };
    }

    case 'list_bookings': {
      const bookings = listBookings(args.limit || 10);
      return { bookings };
    }

    case 'check_station': {
      const station = resolveStation(args.city);
      if (!station) return { error: `No station found for "${args.city}"` };
      return { code: station.code, name: station.name, state: station.state };
    }

    default:
      return { error: `Unknown tool: ${name}` };
  }
}

// ── Conversation Agent ────────────────────────────────────────────────────────

export class TatkalAgent {
  constructor() {
    this.history = [
      {
        role: 'system',
        content: `You are an AI assistant that books Tatkal train tickets on IRCTC.

Today is ${dayjs().format('dddd, MMMM D, YYYY')}.

Guidelines:
- When a user says "Book Tatkal from X to Y tomorrow in 3AC for Avinash", call book_tatkal immediately.
- Always resolve city names to station codes using resolveStation.
- If a passenger alias isn't in the DB, ask the user to add them first (or call add_passenger).
- Show friendly, concise status updates.
- Never ask for information that can be inferred (e.g., tomorrow = today + 1 day).
- For confirmations before booking, ask once: "Shall I go ahead and book for <summary>? (yes/no)"
- After booking, always show PNR and fare.`,
      },
    ];
    this.onStatus = null;
  }

  async chat(userMessage) {
    this.history.push({ role: 'user', content: userMessage });

    let response = await openai.chat.completions.create({
      model: MODEL,
      messages: this.history,
      tools: TOOLS,
      tool_choice: 'auto',
    });

    let message = response.choices[0].message;
    this.history.push(message);

    // Agentic loop — handle tool calls
    while (message.tool_calls && message.tool_calls.length > 0) {
      const toolResults = [];

      for (const tc of message.tool_calls) {
        const name = tc.function.name;
        const args = JSON.parse(tc.function.arguments);
        log.info(`Tool call: ${name}`, args);

        const result = await executeTool(name, args, this.onStatus);
        log.info(`Tool result: ${name}`, result);

        toolResults.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: JSON.stringify(result),
        });
      }

      this.history.push(...toolResults);

      // Get next response from model
      response = await openai.chat.completions.create({
        model: MODEL,
        messages: this.history,
        tools: TOOLS,
        tool_choice: 'auto',
      });

      message = response.choices[0].message;
      this.history.push(message);
    }

    return message.content || '';
  }

  resetHistory() {
    this.history = this.history.slice(0, 1); // keep system prompt
  }
}
