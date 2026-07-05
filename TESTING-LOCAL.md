# Testing Locally — Tatkal Booking Agent

Two paths: **Path A** (bare Node.js, fastest) and **Path B** (Docker, closest to production). Use Path A while developing; use Path B before pushing to AWS.

---

## Prerequisites checklist

```bash
node --version        # must be >= 18  (you have v24)
npm --version         # any recent version
docker --version      # only needed for Path B
```

You need **one secret** for the full agent test:

| Secret | Where to get it | Required for |
|---|---|---|
| `OPENAI_API_KEY` | [platform.openai.com/api-keys](https://platform.openai.com/api-keys) | Agent parser test |
| `IRCTC_USERNAME` / `IRCTC_PASSWORD` | Your IRCTC account | Live booking only |

All other variables (Telegram, email, Twilio) are **optional** — the tests skip those channels gracefully if they are absent.

---

## Path A — Bare Node.js (recommended for development)

### Step 1 — Install dependencies (already done if you followed the main README)

```bash
cd /path/to/IRCTC
npm install
npx playwright install chromium     # ~94 MB, one-time
```

### Step 2 — Create your `.env`

```bash
cp .env.example .env
```

Open `.env` and fill in **at minimum**:

```
OPENAI_API_KEY=sk-...
IRCTC_USERNAME=your_username
IRCTC_PASSWORD=your_password
HEADLESS=false          # keeps the browser window visible so you can watch
BROWSER_SLOWDOWN_MS=200 # slows actions down so you can follow along
```

Leave everything else as-is for now.

### Step 3 — Initialise the database

```bash
npm run setup-db
```

Expected output:
```
✅  Database ready at /path/to/IRCTC/data/tatkal.db
    Tables: passengers, saved_routes, bookings, stations
```

### Step 4 — Run the smoke test (no browser, no IRCTC login needed)

This validates DB, station resolver, agent parser, and notification stubs all in one shot.

```bash
npm run test:smoke
```

Expected output:
```
── 1. Database layer ──────────────────────────────────────────────────────
  ✓  setup.js created tables
  ✓  addPassenger / getPassengerByAlias round-trip
  ✓  deletePassenger
  ✓  createBooking / getBooking round-trip

── 2. Station resolver ────────────────────────────────────────────────────
  ✓  resolveStation("Bangalore") → SBC
  ✓  resolveStation("bangalore") → SBC
  ✓  resolveStation("SBC") → SBC
  ✓  resolveStation("Hyderabad") → HYB
  ✓  resolveStation("hyd") → HYB
  ✓  resolveStation("New Delhi") → NDLS
  ✓  resolveStation("Chennai") → MAS
  ✓  resolveStation("Mumbai") → CSTM

── 3. Agent natural language parser (dry-run) ─────────────────────────────
  → [STUB] bookTatkal called: SBC→SC 2025-07-07 3A pax:avinash
  ✓  Agent parsed booking sentence and returned a reply
      Agent reply: "Your Tatkal ticket has been booked! PNR: TEST1234567…"

── 4. Notification module (stub — no real messages) ──────────────────────
  ✓  sendNotification completes without throwing when credentials absent

══════════════════════════════════════════════════════
  All 13 checks passed ✓
```

> If you see `OPENAI_API_KEY not set — skipping agent parser test`, open `.env` and add your key.

### Step 5 — Add your passenger profile

```bash
node scripts/manage-passengers.js add
```

Follow the prompts:
```
Full name (as on ID): Avinash Kumar
Alias (e.g. "avinash"): avinash
Age: 28
Gender [M/F/T]: M
Berth preference [LB/MB/UB/SL/SU/WS/ND] (default LB):
ID type [AADHAAR/PAN/PASSPORT/...]: AADHAAR
ID number: 1234-5678-9012
Mobile (optional): 9876543210
Email (optional): avinash@example.com
```

Verify it saved:
```bash
node scripts/manage-passengers.js list
```

```
  Saved Passengers
  ────────────────────────────────────────────────────────────
  avinash     Avinash Kumar             Age:28 M | AADHAAR 1234-5678-9012
```

### Step 6 — Run the interactive agent

```bash
npm run agent
```

The CLI starts. Try these commands in order of increasing complexity:

#### 6a. Station lookup (no OpenAI cost, instant)
```
You: Check station Bangalore
Agent: Bangalore → SBC (KSR Bengaluru, Karnataka)
```

#### 6b. Passenger management
```
You: Show my passengers
Agent: You have 1 passenger: avinash — Avinash Kumar, Age 28, Male, Berth: LB
```

#### 6c. Full dry-run booking (uses OpenAI, browser will open)
```
You: Book Tatkal from Bangalore to Hyderabad tomorrow in 3AC for Avinash
```

The agent will:
1. Ask for confirmation → type `yes`
2. Open a Chromium window
3. Navigate to IRCTC and log in (solve CAPTCHA manually if it appears)
4. Search trains, fill your details, pause at payment
5. Print PNR after you complete payment

#### 6d. Booking history
```
You: Show recent bookings
```

#### 6e. Exit
```
You: exit
```

---

### Step 7 — Test the Tatkal scheduler (optional)

This fires the booking immediately instead of waiting for 10 AM (set `--hour` to the current hour + 1 minute):

```bash
# Fire the scheduler 1 minute from now (adjust hour/minute to current time + 1 min)
node scripts/schedule-tatkal.js \
  --from SBC \
  --to SC \
  --date $(date -v+1d +%Y-%m-%d) \
  --class 3A \
  --passengers avinash \
  --hour $(date +%H) \
  --minute $(( $(date +%M) + 1 ))
```

You'll see:
```
📅  Tatkal Scheduler
  Route:       SBC → SC
  Travel Date: 2025-07-07
  Will book at: 05 Jul 2025 14:23:00 (in 58s)
```

After 58 seconds it fires the full booking pipeline.

---

## Path B — Docker (test the containerised build)

Use this to verify the image behaves identically to what runs on AWS.

### Step 1 — Build the image

```bash
docker compose build agent
```

This runs the 3-stage Dockerfile. Expect ~3–5 minutes on first build (downloads Chromium). Subsequent builds use the cache and take ~30 seconds.

### Step 2 — Run the smoke test inside the container

```bash
docker compose run --rm \
  -e OPENAI_API_KEY="$(grep OPENAI_API_KEY .env | cut -d= -f2)" \
  agent \
  node src/tests/smoke.js
```

This verifies the image works — SQLite compiles, Playwright installed, agent parses correctly.

### Step 3 — Interactive agent inside Docker

```bash
docker compose up agent
```

The container attaches stdin/tty. Use the same conversation commands as Path A Step 6.

> **Note on browser inside Docker:** `HEADLESS=true` is forced inside the container (set in `docker-compose.yml`). The browser runs headlessly — you cannot see the window. For CAPTCHA-solving during testing, use Path A (bare Node) which defaults to `HEADLESS=false`.

### Step 4 — Add a passenger inside Docker

```bash
MANAGE_CMD=add docker compose --profile manage run -it --rm manage
```

### Step 5 — Check the persisted volume

The SQLite database persists in the Docker named volume `tatkal-data`. To inspect it:

```bash
# Shell into a temporary container with the volume mounted
docker run --rm -it \
  -v irctc_tatkal-data:/data \
  node:24-bookworm-slim \
  bash -c "apt-get install -y sqlite3 -q && sqlite3 /data/tatkal.db '.tables'"
```

Expected: `bookings  passengers  saved_routes  stations`

---

## What each test validates

| Test | DB | OpenAI | Browser | IRCTC login |
|---|---|---|---|---|
| `npm run test:smoke` | ✅ real | ✅ 1 call | ❌ stubbed | ❌ not needed |
| `npm run agent` → station check | ✅ real | ✅ 1 call | ❌ no | ❌ no |
| `npm run agent` → booking intent | ✅ real | ✅ ~3 calls | ✅ real | ✅ needed |
| `docker compose run … smoke.js` | ✅ in container | ✅ 1 call | ❌ stubbed | ❌ not needed |
| Scheduler (adjusted time) | ✅ real | ✅ ~3 calls | ✅ real | ✅ needed |

---

## Common issues

| Symptom | Fix |
|---|---|
| `better-sqlite3: module not found` | Run `npm install` — native addon must be compiled for your Node version |
| `OPENAI_API_KEY not set` | Check `.env` exists and the key starts with `sk-` not `sk-...` |
| Browser opens then CAPTCHA appears | Solve it manually in the window — the agent waits up to 60 s |
| `Login failed — check credentials` | Verify `IRCTC_USERNAME` and `IRCTC_PASSWORD` in `.env` |
| Station not found | Use the exact station code (e.g. `SBC`) or add an alias via `db.js` |
| `Error: No trains found` | The route/date/class combination has no availability — try a different date |
| Docker `stdin_open` not working | Use `docker compose up agent` not `docker compose run` for interactive mode |
| `SCHED_DATE not set` in scheduler | Pass `--date` explicitly: `--date 2025-07-08` |

---

## Logs

All runs write structured logs to `./logs/agent.log`:

```bash
# Follow live
tail -f logs/agent.log

# Grep for errors only
grep '"level":"error"' logs/agent.log | jq .

# Grep for PNRs
grep 'PNR' logs/agent.log
```
