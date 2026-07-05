# 🚂 Tatkal Booking AI Agent

An AI-powered agent that books IRCTC Tatkal train tickets using natural language commands. Powered by OpenAI GPT-4o, Playwright browser automation, a local SQLite passenger database, and multi-channel notifications (Telegram, Email, WhatsApp).

---

## ✨ Features

| Feature | Details |
|---|---|
| 🤖 Natural language booking | "Book Tatkal from Bangalore to Hyderabad tomorrow in 3AC for Avinash" |
| 🗄️ Passenger profiles | SQLite — stores name, age, gender, ID, berth preference |
| 🌐 Browser automation | Playwright: logs in, fills forms, waits for payment |
| ⏰ Tatkal timer | Fires the booking script exactly at 10:00 AM opening |
| 📣 Notifications | Telegram, Email (SMTP), WhatsApp (Twilio) on success/failure |
| 🔄 Full booking loop | Search → Select → Fill passengers → Payment handoff → PNR |

---

## 🏗️ Project Structure

```
IRCTC/
├── src/
│   ├── agent/
│   │   ├── agent.js          # OpenAI function-calling agent
│   │   └── cli.js            # Interactive terminal chat
│   ├── automation/
│   │   └── irctc.js          # Playwright browser automation
│   ├── db/
│   │   ├── setup.js          # One-time DB init
│   │   └── db.js             # SQLite CRUD layer
│   ├── notifications/
│   │   └── notify.js         # Telegram + Email + WhatsApp
│   └── utils/
│       └── logger.js         # Winston structured logger
├── scripts/
│   ├── manage-passengers.js  # CLI to add/list/delete passengers
│   └── schedule-tatkal.js    # Tatkal timer (fire at 10:00 AM)
├── data/                     # SQLite DB lives here (auto-created)
├── logs/                     # Log files (auto-created)
├── .env.example              # Copy to .env and fill in secrets
├── package.json
└── README.md
```

---

## 🚀 Quick Start

### 1. Prerequisites
```bash
node --version   # >= 18
npm --version
```

### 2. Install dependencies
```bash
npm install
npx playwright install chromium
```

### 3. Configure
```bash
cp .env.example .env
# Edit .env — fill in IRCTC_USERNAME, IRCTC_PASSWORD, OPENAI_API_KEY
# Add Telegram / SMTP / Twilio for notifications (optional)
```

### 4. Initialize the database
```bash
npm run setup-db
```

### 5. Add your passenger profile
```bash
node scripts/manage-passengers.js add
# Follow prompts to enter name, age, gender, Aadhaar, etc.
```

### 6. Start the agent
```bash
npm run agent
# or
npm start
```

---

## 💬 Example Conversations

```
You: Book Tatkal from Bangalore to Hyderabad tomorrow in 3AC for Avinash

Agent: I'll book a Tatkal ticket for you!
  ⟳ [LOGGING_IN] Navigating to IRCTC...
  ⟳ [LOGGED_IN] Logged in as your_username
  ⟳ [SEARCHING] Searching SBC → SC on 2025-07-06 [TATKAL/3A]
  ⟳ [TRAIN_PICKED] Picked: 12163 Chennai Express
  ⟳ [FILLING] Filling details for 1 passenger(s)
  ⟳ [AWAITING_PAYMENT] Total fare: ₹1,245. Please complete payment in the browser.
  ⟳ [BOOKED] 🎉 Booking confirmed! PNR: 4512345678

✅ Ticket booked! PNR: 4512345678 | Train: 12163 | Fare: ₹1,245
Notifications sent to Telegram, Email.
```

```
You: Add passenger Priya, age 25, female, Aadhaar 9876-5432-1011, mobile 9876543210

Agent: Passenger "Priya" saved with alias "priya". ✅
```

```
You: Show my passengers

Agent: You have 2 passengers saved:
  • avinash — Avinash Kumar, Age 28, Male, Berth: LB
  • priya   — Priya Sharma,  Age 25, Female, Berth: LB
```

```
You: Show recent bookings

Agent: Here are your last 5 bookings: ...
```

---

## ⏰ Tatkal Timer (Auto-fire at 10:00 AM)

```bash
# Schedule to book exactly when Tatkal window opens (10:00 AM)
node scripts/schedule-tatkal.js \
  --from SBC \
  --to SC \
  --date 2025-07-06 \
  --class 3A \
  --passengers avinash
```

The script sleeps until 10:00:00 AM and then immediately fires the booking agent.

---

## 📣 Notification Setup

### Telegram
1. Create a bot via [@BotFather](https://t.me/BotFather), get the token.
2. Start a chat with the bot, get your `chat_id` via `https://api.telegram.org/bot<TOKEN>/getUpdates`.
3. Set `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` in `.env`.

### Email (Gmail)
1. Enable 2FA on your Google account.
2. Generate an App Password at [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords).
3. Set `SMTP_USER`, `SMTP_PASS`, `NOTIFY_EMAIL` in `.env`.

### WhatsApp (Twilio Sandbox)
1. Create a free [Twilio](https://www.twilio.com) account.
2. Join the WhatsApp sandbox by texting the sandbox number.
3. Set `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_WHATSAPP_FROM`, `TWILIO_WHATSAPP_TO`.

---

## ⚙️ Environment Variables

| Variable | Required | Description |
|---|---|---|
| `OPENAI_API_KEY` | ✅ | OpenAI API key |
| `OPENAI_MODEL` | | Default `gpt-4o` |
| `IRCTC_USERNAME` | ✅ | Your IRCTC login |
| `IRCTC_PASSWORD` | ✅ | Your IRCTC password |
| `HEADLESS` | | `false` shows browser window (default) |
| `BROWSER_SLOWDOWN_MS` | | Delay between actions, default `120` |
| `TATKAL_OPEN_HOUR` | | Hour Tatkal opens, default `10` |
| `TELEGRAM_BOT_TOKEN` | | Telegram notifications |
| `TELEGRAM_CHAT_ID` | | Telegram chat ID |
| `SMTP_HOST` | | Email SMTP host |
| `SMTP_USER` | | Email sender |
| `SMTP_PASS` | | Email app password |
| `NOTIFY_EMAIL` | | Email recipient |
| `TWILIO_ACCOUNT_SID` | | WhatsApp via Twilio |
| `DB_PATH` | | SQLite path, default `./data/tatkal.db` |

---

## ⚠️ Disclaimer

This tool automates your own IRCTC account for personal use. Use responsibly and in accordance with IRCTC's Terms of Service. The CAPTCHA on login requires manual solving in the browser window — the agent pauses and waits for you.

---

## 🛠️ Tech Stack

- **AI:** OpenAI GPT-4o (function calling)
- **Automation:** Playwright (Chromium)
- **Database:** SQLite via `better-sqlite3`
- **Notifications:** Telegram Bot API, Nodemailer, Twilio
- **Runtime:** Node.js 18+
