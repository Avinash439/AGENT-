/**
 * IRCTC Browser Automation Engine using Playwright.
 * Handles login, train search, passenger filling, and booking flow.
 */
import { chromium } from 'playwright';
import dotenv from 'dotenv';
import { createLogger } from '../utils/logger.js';
dotenv.config();

const log = createLogger('automation');

const IRCTC_BASE = 'https://www.irctc.co.in/nget/train-search';
const IRCTC_LOGIN = 'https://www.irctc.co.in/nget/train-search';

const SLOW_MO = parseInt(process.env.BROWSER_SLOWDOWN_MS || '120');
const HEADLESS = process.env.HEADLESS === 'true';

// ── Class code map ────────────────────────────────────────────────────────────
const CLASS_MAP = {
  '1A': 'First AC',      'first ac': '1A',
  '2A': 'Second AC',     'second ac': '2A',  '2ac': '2A',
  '3A': 'Third AC',      'third ac': '3A',   '3ac': '3A',
  'SL': 'Sleeper',       'sleeper': 'SL',
  'CC': 'Chair Car',     'chair car': 'CC',
  '2S': 'Second Sitting','second sitting': '2S',
  'EC': 'Exec Chair Car',
};

export function normalizeClass(input) {
  const upper = input.toUpperCase().trim();
  if (['1A','2A','3A','SL','CC','2S','EC'].includes(upper)) return upper;
  return CLASS_MAP[input.toLowerCase().trim()] || '3A';
}

// ── Main booking automation ───────────────────────────────────────────────────

export class IRCTCAutomation {
  constructor() {
    this.browser = null;
    this.page = null;
    this.onStatusUpdate = null; // callback(status, message)
  }

  async launch() {
    log.info('Launching browser...');
    this.browser = await chromium.launch({
      headless: HEADLESS,
      slowMo: SLOW_MO,
      args: ['--disable-blink-features=AutomationControlled'],
    });
    const context = await this.browser.newContext({
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) ' +
        'AppleWebKit/537.36 (KHTML, like Gecko) ' +
        'Chrome/124.0.0.0 Safari/537.36',
      viewport: { width: 1280, height: 800 },
    });
    this.page = await context.newPage();
    // Remove webdriver fingerprint
    await this.page.addInitScript(() => {
      Object.defineProperty(navigator, 'webdriver', { get: () => false });
    });
  }

  async close() {
    if (this.browser) {
      await this.browser.close();
      this.browser = null;
      this.page = null;
    }
  }

  _status(status, message) {
    log.info(`[${status}] ${message}`);
    if (this.onStatusUpdate) this.onStatusUpdate(status, message);
  }

  // ── Step 1: Login ──────────────────────────────────────────────────────────
  async login(username, password) {
    this._status('LOGGING_IN', 'Navigating to IRCTC...');
    await this.page.goto(IRCTC_LOGIN, { waitUntil: 'networkidle' });

    // Click LOGIN button in nav
    await this.page.click('a.loginText, button:has-text("LOGIN")').catch(() => {});
    await this.page.waitForTimeout(1500);

    // Fill credentials
    await this.page.fill('input[formcontrolname="userid"], input[placeholder*="User Name"]', username);
    await this.page.fill('input[formcontrolname="password"], input[type="password"]', password);

    this._status('LOGGING_IN', 'Credentials entered — waiting for CAPTCHA solve if present...');

    // CAPTCHA: pause and wait for user to solve if captcha is visible
    const captchaVisible = await this.page.isVisible('app-captcha, .captcha-container, img[alt*="captcha"]').catch(() => false);
    if (captchaVisible) {
      this._status('CAPTCHA_REQUIRED', 'Please solve the CAPTCHA in the browser window. Waiting up to 60s...');
      await this.page.waitForNavigation({ timeout: 60000, waitUntil: 'networkidle' })
        .catch(() => this._status('CAPTCHA_TIMEOUT', 'Continuing after timeout — you may need to retry.'));
    } else {
      await this.page.click('button[type="submit"], button:has-text("SIGN IN"), button:has-text("Login")');
      await this.page.waitForNavigation({ timeout: 30000, waitUntil: 'networkidle' }).catch(() => {});
    }

    const loggedIn = await this.page.isVisible('a:has-text("MY ACCOUNT"), a:has-text("Logout"), .user-name').catch(() => false);
    if (!loggedIn) {
      throw new Error('Login failed — check credentials or solve CAPTCHA manually');
    }
    this._status('LOGGED_IN', `Logged in as ${username}`);
    return true;
  }

  // ── Step 2: Search trains ──────────────────────────────────────────────────
  async searchTrains({ fromStation, toStation, date, trainClass, quota = 'TATKAL' }) {
    this._status('SEARCHING', `Searching ${fromStation} → ${toStation} on ${date} [${quota}/${trainClass}]`);

    await this.page.goto(IRCTC_BASE, { waitUntil: 'networkidle' });

    // From station
    await this.page.fill('input[placeholder*="From"], input[id*="origin"]', fromStation);
    await this.page.waitForTimeout(800);
    await this.page.click(`.ui-autocomplete-list-item:first-child, .ng-option:first-child`).catch(async () => {
      await this.page.keyboard.press('ArrowDown');
      await this.page.keyboard.press('Enter');
    });

    // To station
    await this.page.fill('input[placeholder*="To"], input[id*="destination"]', toStation);
    await this.page.waitForTimeout(800);
    await this.page.click(`.ui-autocomplete-list-item:first-child, .ng-option:first-child`).catch(async () => {
      await this.page.keyboard.press('ArrowDown');
      await this.page.keyboard.press('Enter');
    });

    // Date — format DD/MM/YYYY
    const [y, m, d] = date.split('-');
    const formattedDate = `${d}/${m}/${y}`;
    await this.page.fill('input[placeholder*="Date"], p-calendar input', formattedDate);
    await this.page.waitForTimeout(500);

    // Quota — select TATKAL
    try {
      await this.page.click(`p-dropdown[formcontrolname="journeyQuota"] .ui-dropdown-trigger`);
      await this.page.click(`li[aria-label="${quota}"], .ui-dropdown-item:has-text("${quota}")`);
    } catch { log.warn('Could not set quota dropdown — continuing'); }

    // Submit search
    await this.page.click('button:has-text("SEARCH"), button[type="submit"]:has-text("Find")');
    await this.page.waitForTimeout(3000);

    // Parse available trains
    const trains = await this._parseTrainList(trainClass);
    this._status('SEARCH_DONE', `Found ${trains.length} trains`);
    return trains;
  }

  async _parseTrainList(trainClass) {
    const rows = await this.page.$$('app-train-avl-enq, .train-info').catch(() => []);
    const trains = [];
    for (const row of rows) {
      try {
        const number = await row.$eval('.trainNo, .train-number', el => el.innerText.trim()).catch(() => '');
        const name   = await row.$eval('.trainName, .train-name', el => el.innerText.trim()).catch(() => '');
        const dep    = await row.$eval('.dpTime, .departure', el => el.innerText.trim()).catch(() => '');
        const arr    = await row.$eval('.arTime, .arrival',  el => el.innerText.trim()).catch(() => '');
        const avl    = await row.$eval(`.avail-status, [class*="${trainClass}"] .avail`, el => el.innerText.trim()).catch(() => 'AVAILABLE');
        if (number) trains.push({ number, name, departure: dep, arrival: arr, availability: avl });
      } catch { /* skip malformed row */ }
    }
    return trains;
  }

  // ── Step 3: Select train and class ────────────────────────────────────────
  async selectTrain(trainNumber, trainClass) {
    this._status('SELECTING', `Selecting train ${trainNumber} class ${trainClass}`);

    // Click the Book Now button for the matching train
    const trainRows = await this.page.$$('app-train-avl-enq, .train-info');
    let found = false;
    for (const row of trainRows) {
      const num = await row.$eval('.trainNo, .train-number', el => el.innerText.trim()).catch(() => '');
      if (num.includes(trainNumber)) {
        // Click the class availability cell
        await row.$eval(`[class*="${trainClass}"] .avail, .seat-avail-${trainClass}`, el => el.click()).catch(() => {});
        await this.page.waitForTimeout(1000);
        found = true;
        break;
      }
    }
    if (!found) throw new Error(`Train ${trainNumber} not found in search results`);

    // Click Book Now
    await this.page.click('button:has-text("Book Now"), button.btnDefault:has-text("Book")');
    await this.page.waitForNavigation({ waitUntil: 'networkidle', timeout: 20000 }).catch(() => {});
    this._status('TRAIN_SELECTED', `Train ${trainNumber} selected`);
  }

  // ── Step 4: Fill passenger details ────────────────────────────────────────
  async fillPassengers(passengers) {
    this._status('FILLING', `Filling details for ${passengers.length} passenger(s)`);

    for (let i = 0; i < passengers.length; i++) {
      const p = passengers[i];
      const idx = i;

      // Name
      await this.page.fill(
        `#psgn-name-${idx}, input[formcontrolname="passengerName"]:nth-of-type(${idx + 1})`,
        p.name
      ).catch(async () => {
        const inputs = await this.page.$$('input[placeholder*="Passenger Name"]');
        if (inputs[idx]) await inputs[idx].fill(p.name);
      });

      // Age
      await this.page.fill(
        `#psgn-age-${idx}, input[formcontrolname="passengerAge"]:nth-of-type(${idx + 1})`,
        String(p.age)
      ).catch(async () => {
        const inputs = await this.page.$$('input[placeholder*="Age"]');
        if (inputs[idx]) await inputs[idx].fill(String(p.age));
      });

      // Gender
      const genderSelects = await this.page.$$('select[formcontrolname="passengerGender"], select.gender-select');
      if (genderSelects[idx]) {
        await genderSelects[idx].selectOption(p.gender);
      }

      // Berth preference
      const berthSelects = await this.page.$$('select[formcontrolname="passengerBerthChoice"], select.berth-select');
      if (berthSelects[idx]) {
        await berthSelects[idx].selectOption(p.berth_pref || 'LB').catch(() => {});
      }

      // ID type and number
      const idTypeSelects = await this.page.$$('select[formcontrolname="passengerNationality"], select.id-type-select');
      if (idTypeSelects[idx]) {
        await idTypeSelects[idx].selectOption(p.id_type || 'AADHAAR').catch(() => {});
      }

      log.info(`Passenger ${i + 1} filled: ${p.name}`);
    }

    // Mobile number (use first passenger's mobile or env fallback)
    const mobile = passengers[0].mobile || process.env.IRCTC_MOBILE || '';
    if (mobile) {
      await this.page.fill(
        'input[formcontrolname="mobileNumber"], input[placeholder*="Mobile"]',
        mobile
      ).catch(() => {});
    }

    this._status('PASSENGERS_FILLED', 'All passenger details filled');
  }

  // ── Step 5: Proceed to payment ─────────────────────────────────────────────
  async proceedToPayment() {
    this._status('PROCEEDING_TO_PAYMENT', 'Clicking "Continue" to payment...');

    // Agree to terms if checkbox present
    const termsCheck = await this.page.$('input[type="checkbox"][formcontrolname="coachType"], #travel-insurance-no');
    if (termsCheck) {
      const checked = await termsCheck.isChecked();
      if (!checked) await termsCheck.check().catch(() => {});
    }

    // Click continue
    await this.page.click('button:has-text("Continue"), button:has-text("NEXT")');
    await this.page.waitForTimeout(2000);

    // Get fare
    const fare = await this.page.$eval(
      '.total-fare, .fare-total, [class*="totalFare"]',
      el => el.innerText.trim()
    ).catch(() => 'Unknown');

    this._status('AWAITING_PAYMENT', `Total fare: ${fare}. Please complete payment in the browser.`);
    return fare;
  }

  // ── Step 6: Wait for booking confirmation ──────────────────────────────────
  async waitForConfirmation(timeoutMs = 300000) {
    this._status('WAITING_FOR_PNR', 'Waiting for payment and PNR confirmation...');

    const start = Date.now();
    let pnr = null;

    while (Date.now() - start < timeoutMs) {
      // Check for PNR on confirmation page
      const pnrEl = await this.page.$('.pnrNumber, [class*="pnr"], #pnrNo').catch(() => null);
      if (pnrEl) {
        pnr = await pnrEl.innerText().catch(() => null);
        if (pnr && pnr.trim().length >= 10) break;
      }
      // Check for failure
      const failed = await this.page.isVisible('.booking-failed, .payment-failed, .error-message').catch(() => false);
      if (failed) throw new Error('Payment/booking failed on IRCTC side');
      await this.page.waitForTimeout(3000);
    }

    if (!pnr) throw new Error('PNR not received within timeout');
    this._status('BOOKED', `🎉 Booking confirmed! PNR: ${pnr.trim()}`);
    return pnr.trim();
  }

  // ── Full booking orchestration ─────────────────────────────────────────────
  async bookTatkal({ fromStation, toStation, date, trainClass, passengers, onStatus }) {
    if (onStatus) this.onStatusUpdate = onStatus;

    await this.launch();
    try {
      await this.login(process.env.IRCTC_USERNAME, process.env.IRCTC_PASSWORD);

      const trains = await this.searchTrains({
        fromStation, toStation, date,
        trainClass: normalizeClass(trainClass),
        quota: 'TATKAL',
      });

      if (trains.length === 0) throw new Error('No trains found for this route/date');

      // Pick first available train
      const train = trains.find(t =>
        t.availability && !t.availability.includes('WL') && !t.availability.includes('REGRET')
      ) || trains[0];

      this._status('TRAIN_PICKED', `Picked: ${train.number} ${train.name}`);
      await this.selectTrain(train.number, normalizeClass(trainClass));
      await this.fillPassengers(passengers);
      const fare = await this.proceedToPayment();
      const pnr = await this.waitForConfirmation(parseInt(process.env.PAYMENT_TIMEOUT_MS || '300000'));

      return { success: true, pnr, train, fare };
    } catch (err) {
      log.error('Booking error:', err.message);
      return { success: false, error: err.message };
    }
    // NOTE: browser stays open so user can see payment page. Call close() after confirmation.
  }
}
