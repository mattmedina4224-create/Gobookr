#!/usr/bin/env node
'use strict';
// End-to-end check of the shared scheduler against a running Tovara with tests/fixtures/scheduler/seed.sql loaded
// (shop 50 in SCHEDULER_PILOT_SHOP_IDS). Drives the real pages in Chromium (desktop + iPhone) and the JSON API.
//   node scripts/scheduler-e2e.js http://localhost:3000 /tmp/scheduler-shots
// Run the app with TRUST_PROXY=1 so each simulated customer gets its own rate-limit bucket.
// Needs playwright (npm install --no-save playwright@1). Exits non-zero on any failure.

const path = require('path');
const fs = require('fs');
let playwright; try { playwright = require('playwright'); } catch (_) { playwright = require(process.env.PLAYWRIGHT_PATH || 'playwright'); }
const { chromium, devices } = playwright;

const base = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, '');
const out = process.argv[3] || '/tmp/scheduler-shots';
fs.mkdirSync(out, { recursive: true });
const SHOP = 50;
const S = { owner: ['design-owner-session', 'csrf-owner'], manager: ['sched-manager-session', 'csrf-manager'], staff: ['sched-staff-session', 'csrf-staff'], outsider: ['sched-outsider-session', 'csrf-outsider'] };
const M = { riley: 500, jamal: 501, andre: 502 };
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: Boolean(ok), detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`); };

async function api(who, method, p, body) {
  const headers = { Accept: 'application/json' };
  if (who) headers.Cookie = `gobookr_session=${S[who][0]}`;
  if (body) headers['Content-Type'] = 'application/json';
  const r = await fetch(base + p, { method, headers, body: body ? JSON.stringify({ _csrf: who ? S[who][1] : undefined, shop: SHOP, ...body }) : undefined, redirect: 'manual' });
  let j = {}; try { j = await r.json(); } catch (_) {}
  return { status: r.status, body: j };
}
const day = (who, date) => api(who, 'GET', `/dashboard/schedule/day?shop=${SHOP}${date ? '&date=' + date : ''}`);
function addDays(date, n) { const [y, m, d] = date.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); }
const weekday = (date) => new Date(date + 'T12:00:00Z').getUTCDay();

(async () => {
  const today = (await day('owner')).body.today;
  // A Tuesday at least two days out: every barber works 9–6 with lunch 12–12:30.
  let D = addDays(today, 2); while (weekday(D) !== 2) D = addDays(D, 1);
  const DST = '2027-03-14'; // spring forward in Denver

  // ---- permissions ----------------------------------------------------------------------------------------
  check('signed-out JSON is refused', (await day(null)).status === 401);
  check('a professional outside the team is refused', (await day('outsider')).status === 403);
  const staffDay = await day('staff', D);
  check('staff see only their own column', staffDay.status === 200 && staffDay.body.members.length === 1 && staffDay.body.members[0].id === M.jamal && staffDay.body.can_manage === false,
    `columns=${staffDay.body.members && staffDay.body.members.map((m) => m.name).join(',')}`);
  const staffWrite = await api('staff', 'POST', '/dashboard/schedule/entries', { kind: 'block', member_id: M.jamal, date: D, start: '15:00', duration_minutes: 30 });
  check('staff cannot change the shop calendar', staffWrite.status === 403);
  const staffHours = await fetch(`${base}/dashboard/schedule/staff?shop=${SHOP}`, { headers: { Cookie: `gobookr_session=${S.staff[0]}` } });
  check('staff cannot open staff hours', staffHours.status === 403);
  const mgrWrite = await api('manager', 'POST', '/dashboard/schedule/entries', { kind: 'appointment', member_id: M.andre, date: D, start: '16:00', service_id: 500, customer_name: 'Manager test' });
  check('managers can book for any barber', mgrWrite.status === 201, JSON.stringify(mgrWrite.body).slice(0, 120));
  const unknownShop = await api('owner', 'GET', '/dashboard/schedule/day?shop=1');
  check('locations outside the pilot stay off', unknownShop.status === 404);

  // ---- availability rules (same for every path) -------------------------------------------------------------
  const lunch = await api('owner', 'POST', '/dashboard/schedule/entries', { kind: 'appointment', member_id: M.riley, date: D, start: '12:00', service_id: 500, customer_name: 'Lunch clash' });
  check('appointments cannot go in a lunch break', lunch.status === 409 && /break/i.test(lunch.body.error), lunch.body.error);
  const late = await api('owner', 'POST', '/dashboard/schedule/entries', { kind: 'appointment', member_id: M.riley, date: D, start: '17:45', service_id: 501, customer_name: 'Too late' });
  check('appointments cannot run past working hours', late.status === 409 && /hours/i.test(late.body.error), late.body.error);
  const wrongSvc = await api('owner', 'POST', '/dashboard/schedule/entries', { kind: 'appointment', member_id: M.andre, date: D, start: '10:00', service_id: 504, customer_name: 'No kids cuts' });
  check('a barber can only be booked for services they perform', wrongSvc.status === 422, wrongSvc.body.error);
  const blockOverAppt = await api('owner', 'POST', '/dashboard/schedule/entries', { kind: 'block', member_id: M.andre, date: D, start: '16:00', duration_minutes: 60, block_reason: 'Time off' });
  check('blocked time cannot cover a booked appointment', blockOverAppt.status === 409, blockOverAppt.body.error);
  const dstGap = await api('owner', 'POST', '/dashboard/schedule/entries', { kind: 'block', member_id: M.riley, date: DST, start: '02:30', duration_minutes: 30 });
  check('a local time skipped by daylight saving is refused', dstGap.status === 422 && /clocks change/.test(dstGap.body.error), dstGap.body.error);
  const dstDay = await day('owner', DST);
  check('the daylight-saving day still loads with the right hours', dstDay.status === 200 && dstDay.body.members[0].hours[0][0] === 540, JSON.stringify(dstDay.body.members && dstDay.body.members[0].hours));

  // ---- simultaneous booking: 12 customers ask for the same slot at once ------------------------------------------
  const racers = Array.from({ length: 12 }, (_, i) => fetch(`${base}/shop/${SHOP}/appointments`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Forwarded-For': `10.0.0.${i + 1}` }, redirect: 'manual',
    body: new URLSearchParams({ service_id: '500', choice: String(M.jamal), member_id: String(M.jamal), date: D, start: '14:00', customer_name: `Racer ${i + 1}`, customer_phone: '303-555-01' + String(i).padStart(2, '0') }).toString(),
  }).then(async (r) => ({ status: r.status, booked: r.status === 200 && /You’re booked/.test(await r.text()) })));
  const raced = await Promise.all(racers);
  const after = (await day('owner', D)).body.entries.filter((e) => e.member_id === M.jamal && e.start === 14 * 60);
  check('simultaneous bookings: exactly one wins', raced.filter((r) => r.booked).length === 1 && after.length === 1, `booked=${raced.filter((r) => r.booked).length}, on calendar=${after.length}`);
  check('the others are told the time was just taken', raced.filter((r) => !r.booked).every((r) => r.status === 302));

  // ---- browser: desktop ----------------------------------------------------------------------------------
  const browser = await chromium.launch();
  const errors = [];
  let ctxCount = 0;
  async function pageFor(who, opts = {}) {
    const ctx = await browser.newContext({ ...(opts.mobile ? devices['iPhone 14'] : { viewport: { width: 1440, height: 980 } }), extraHTTPHeaders: { 'X-Forwarded-For': '10.1.0.' + (++ctxCount) } });
    if (who) await ctx.addCookies([{ name: 'gobookr_session', value: S[who][0], url: base }]);
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(`${who}: ${e.message}`));
    return p;
  }
  const shot = (p, name, full = false) => p.screenshot({ path: path.join(out, name + '.png'), fullPage: full });
  const cell = (p, member, minute) => p.locator(`[data-slot="${minute}"][data-m="${member}"]`);

  const owner = await pageFor('owner');
  await owner.goto(`${base}/dashboard/schedule?shop=${SHOP}&date=${D}`, { waitUntil: 'networkidle' });
  await shot(owner, '01-desktop-day');
  // Book an appointment from an open slot.
  await cell(owner, M.riley, 10 * 60).click();
  await owner.selectOption('[data-sheet-body] select[name=service_id]', '501');
  await owner.fill('[data-sheet-body] input[name=customer_name]', 'Taylor Q.');
  await owner.fill('[data-sheet-body] input[name=customer_phone]', '303-555-0123');
  await shot(owner, '02-desktop-new-appointment');
  await owner.click('[data-sheet-body] button[value=save]');
  await owner.waitForSelector('.sch-entry:has-text("Taylor Q.")');
  check('owner books an appointment from an open slot', await owner.locator('.sch-entry:has-text("Taylor Q.")').count() === 1);
  // Walk-in.
  await cell(owner, M.jamal, 9 * 60 + 30).click();
  await owner.click('[data-sheet-body] [data-kind=walk_in]');
  await owner.selectOption('[data-sheet-body] select[name=service_id]', '502');
  await owner.click('[data-sheet-body] button[value=save]');
  await owner.waitForSelector('.sch-entry.is-walk_in');
  check('owner records a walk-in', await owner.locator('.sch-entry.is-walk_in').count() >= 1);
  // Lunch block on a different time (Andre's lunch moved to 1:00 today).
  await cell(owner, M.andre, 13 * 60).click();
  await owner.click('[data-sheet-body] [data-kind=block]');
  await owner.selectOption('[data-sheet-body] select[name=block_reason]', 'Lunch');
  await owner.selectOption('[data-sheet-body] select[name=duration_minutes]', '30');
  await owner.click('[data-sheet-body] button[value=save]');
  await owner.waitForSelector('.sch-entry.is-block:has-text("Lunch")');
  check('owner blocks time for lunch', await owner.locator('.sch-entry.is-block:has-text("Lunch")').count() === 1);
  const blocked = await api('owner', 'POST', '/dashboard/schedule/entries', { kind: 'appointment', member_id: M.andre, date: D, start: '13:00', service_id: 502, customer_name: 'Over lunch' });
  check('nobody can book over the lunch block', blocked.status === 409, blocked.body.error);
  await shot(owner, '03-desktop-after-booking');
  // Reschedule: move Taylor to Andre at 3:00.
  await owner.click('.sch-entry:has-text("Taylor Q.")');
  await owner.selectOption('[data-sheet-body] select[name=member_id]', String(M.andre));
  await owner.fill('[data-sheet-body] input[name=start]', '15:00');
  await shot(owner, '04-desktop-reschedule');
  await owner.click('[data-sheet-body] button[value=save]');
  await owner.waitForTimeout(600);
  const moved = (await day('owner', D)).body.entries.find((e) => e.customer_name === 'Taylor Q.');
  check('owner reschedules to another barber and time', moved && moved.member_id === M.andre && moved.start === 15 * 60, moved ? `${moved.member_id} @ ${moved.start}` : 'missing');
  // Reschedule into a conflict is refused (stale version also refused).
  const clash = await api('owner', 'POST', `/dashboard/schedule/entries/${moved.id}`, { member_id: M.andre, date: D, start: '16:00', version: moved.version });
  check('rescheduling onto a booked time is refused', clash.status === 409, clash.body.error);
  const stale = await api('owner', 'POST', `/dashboard/schedule/entries/${moved.id}`, { notes: 'x', version: moved.version - 1 });
  check('an edit based on an old copy is refused', stale.status === 409, stale.body.error);
  // Cancel (two taps).
  await owner.click('.sch-entry:has-text("Taylor Q.")');
  await owner.click('[data-sheet-body] button[value=cancel]');
  await owner.click('[data-sheet-body] button[value=cancel]');
  await owner.waitForTimeout(600);
  check('owner cancels an appointment', (await day('owner', D)).body.entries.every((e) => e.customer_name !== 'Taylor Q.'));
  const rebook = await api('owner', 'POST', '/dashboard/schedule/entries', { kind: 'appointment', member_id: M.andre, date: D, start: '15:00', service_id: 501, customer_name: 'Rebooked after cancel' });
  check('a cancelled time can be booked again', rebook.status === 201, rebook.body.error);
  // Filter to one barber and the Today button.
  await owner.selectOption('[data-filter]', String(M.jamal));
  check('filter shows one barber', await owner.locator('.sch-colhead').count() === 1);
  await shot(owner, '05-desktop-filtered');
  await owner.click('[data-today]');
  await owner.waitForTimeout(500);
  check('Today jumps back to today', (await owner.inputValue('[data-date]')) === today);
  // Staff hours page saves.
  await owner.goto(`${base}/dashboard/schedule/staff?shop=${SHOP}&member=${M.andre}`, { waitUntil: 'networkidle' });
  await owner.fill(`#member-${M.andre} input[name=end_6]`, '15:00');
  await shot(owner, '06-desktop-staff-hours', true);
  await owner.click(`#member-${M.andre} button[type=submit]`);
  await owner.waitForLoadState('networkidle');
  const sat = (await day('owner', (() => { let s = addDays(today, 1); while (weekday(s) !== 6) s = addDays(s, 1); return s; })())).body.members.find((m) => m.id === M.andre);
  check('owner changes a barber’s Saturday hours', sat && sat.hours[0][1] === 15 * 60, JSON.stringify(sat && sat.hours));

  // ---- browser: customer booking -----------------------------------------------------------------------------
  const cust = await pageFor(null, { mobile: true });
  await cust.goto(`${base}/shop/${SHOP}/appointments`, { waitUntil: 'networkidle' });
  await cust.click('.sch-option:has-text("Haircut and beard")');
  await cust.click('.sch-option:has-text("First available")');
  await cust.click(`[data-d="${D}"]`).catch(async () => { await cust.fill('[data-later]', D); });
  await cust.waitForSelector('.sch-time');
  await shot(cust, '07-iphone-book-times', true);
  await cust.click('.sch-time >> nth=0');
  await cust.fill('input[name=customer_name]', 'Online Customer');
  await cust.fill('input[name=customer_phone]', '(303) 555-0177');
  await shot(cust, '08-iphone-book-details', true);
  await Promise.all([cust.waitForNavigation(), cust.click('[data-details] button[type=submit]')]);
  const done = await cust.textContent('h1');
  await shot(cust, '09-iphone-booked', true);
  const onCal = (await day('owner', D)).body.entries.find((e) => e.customer_name === 'Online Customer');
  check('customer books "first available" from the shop page', /booked/i.test(done) && onCal && onCal.source === 'online', onCal ? `with member ${onCal.member_id} at ${onCal.start}` : done);

  // ---- browser: iPhone calendar -------------------------------------------------------------------------------
  const phone = await pageFor('manager', { mobile: true });
  await phone.goto(`${base}/dashboard/schedule?shop=${SHOP}&date=${D}`, { waitUntil: 'networkidle' });
  await shot(phone, '10-iphone-calendar');
  await phone.click(`[data-person="${M.andre}"]`);
  check('iPhone shows one barber at a time and switches with the chips', (await phone.locator('.sch-col').count()) === 1 && (await phone.locator(`.sch-col[data-col="${M.andre}"]`).count()) === 1);
  await shot(phone, '11-iphone-switched');
  await cell(phone, M.andre, 11 * 60).click();
  await phone.selectOption('[data-sheet-body] select[name=service_id]', '500');
  await phone.fill('[data-sheet-body] input[name=customer_name]', 'Phone booking');
  await shot(phone, '12-iphone-sheet');
  await phone.click('[data-sheet-body] button[value=save]');
  await phone.waitForSelector('.sch-entry:has-text("Phone booking")');
  check('manager books from an iPhone', true);
  const staffPhone = await pageFor('staff', { mobile: true });
  await staffPhone.goto(`${base}/dashboard/schedule?shop=${SHOP}&date=${D}`, { waitUntil: 'networkidle' });
  await shot(staffPhone, '13-iphone-staff-own-schedule');
  check('staff view on iPhone is their own read-only column', (await staffPhone.locator('.sch-col').count()) === 1 && (await staffPhone.locator('button[data-slot]').count()) === 0);

  check('no script errors in any page', errors.length === 0, errors.join(' | '));
  await browser.close();

  const failed = results.filter((r) => !r.ok);
  fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify({ base, date: D, passed: results.length - failed.length, failed: failed.length, results }, null, 2));
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})().catch((err) => { console.error(err); process.exit(1); });
