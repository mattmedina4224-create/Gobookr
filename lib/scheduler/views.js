'use strict';
// Scheduler pages. Server renders the frame and the day's data; public/scheduler.js draws and drives the calendar.

const { escapeHtml: e } = require('../util');
const T = require('./time');

const v = (x) => e(x == null ? '' : String(x));
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const money = (c, type) => (c == null ? '' : (type === 'from' ? 'From $' : '$') + (c % 100 ? (c / 100).toFixed(2) : String(c / 100)));
const longDate = (date) => new Date(date + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
const CSS = '<link rel="stylesheet" href="/scheduler.css?v=1">';
// Data for scripts: JSON inside <script type="application/json"> with "<" escaped so it can never close the tag.
const dataTag = (id, obj) => `<script type="application/json" id="${id}">${JSON.stringify(obj).replace(/</g, '\\u003c')}</script>`;

function message(title, text) {
  return `${CSS}<section class="section container sch-narrow"><div class="panel"><h1>${v(title)}</h1><p>${v(text)}</p></div></section>`;
}

function chooser(list) {
  if (!list.length) return message('Schedule', 'Your account is not on the team of a location that uses the Tovara calendar yet.');
  return `${CSS}<section class="section container sch-narrow"><div class="panel"><h1>Choose a location</h1><ul class="sch-list">${list.map((s) => `<li><a href="/dashboard/schedule?shop=${s.id}"><strong>${v(s.name)}</strong><span>${v([s.city, s.state].filter(Boolean).join(', '))}</span></a></li>`).join('')}</ul></div></section>`;
}

// Owners see the calendar inside My Business, with the same sidebar and top bar.
function inConsole({ ctx, shop, title, content }) {
  const BC = require('../business-console');
  const P = require('../shop-profile');
  const shops = P.ownedShops(ctx.currentUser.id);
  const user = ctx.currentUser;
  const data = { team: [], newApplicants: 0, pro: null, admin: false, csrf: ctx.session?.csrf_token || '', user: { email: user.email, name: user.name, role: user.role }, scheduler: true };
  const full = { ...shop, ...(shops.find((s) => Number(s.id) === Number(shop.id)) || {}) };
  return BC.documentFor({ shop: full, shops, data, active: title === 'Calendar' ? 'calendar' : 'calendar-staff', title, content });
}

function pilotNote(testMode) {
  return testMode ? '<p class="sch-pilot" role="note"><strong>Preview.</strong> <span class="sch-pilot-long">Free pilot — every appointment here is a test appointment. Your current booking system and links are unchanged.</span><span class="sch-pilot-short">Test appointments only.</span></p>' : '';
}

function calendar({ shop, access, day, csrf, member }) {
  const manage = access.role === 'owner' || access.role === 'manager';
  const title = access.role === 'staff' ? 'My schedule' : 'Shop calendar';
  return `${CSS}
<section class="sch" data-scheduler data-shop="${Number(shop.id)}" data-csrf="${v(csrf)}" data-member="${v(member || '')}">
  <header class="sch-head">
    <div class="sch-title"><h1>${v(title)}</h1><p>${v(shop.name)} · ${v([shop.city, shop.state].filter(Boolean).join(', '))}<span class="sch-tz"> · times in ${v(day.tz.split('/').pop().replace(/_/g, ' '))} local time</span></p></div>
    <div class="sch-tools">
      <div class="sch-datenav" role="group" aria-label="Change day">
        <button type="button" class="sch-icon" data-day="-1" aria-label="Previous day">‹</button>
        <button type="button" class="btn secondary small" data-today>Today</button>
        <button type="button" class="sch-icon" data-day="1" aria-label="Next day">›</button>
        <label class="sch-date"><span class="sr-only">Date</span><input type="date" data-date value="${v(day.date)}"></label>
      </div>
      ${access.role === 'staff' ? '' : `<label class="sch-filter"><span class="sr-only">Show</span><select data-filter aria-label="Show barber"><option value="">All team</option></select></label>`}
      ${manage ? `<a class="btn secondary small sch-staff-link" href="/dashboard/schedule/staff?shop=${Number(shop.id)}">Staff hours</a>` : ''}
    </div>
  </header>
  ${pilotNote(day.test_mode)}
  <p class="sch-daylabel" data-daylabel>${v(longDate(day.date))}</p>
  <nav class="sch-people" data-people aria-label="Team members"></nav>
  <div class="sch-board" data-board aria-live="polite"></div>
  <p class="sch-status" role="status" aria-live="polite" data-status></p>
  ${manage ? `<p class="sch-foot"><a href="/dashboard/schedule/staff?shop=${Number(shop.id)}">Staff hours, lunch and services</a></p>` : ''}
</section>
<dialog class="sch-sheet" data-sheet aria-labelledby="sch-sheet-title"><form method="dialog" class="sch-sheet-body" data-sheet-body></form></dialog>
${dataTag('sch-day', day)}
<script src="/scheduler.js?v=1" defer></script>`;
}

function staff({ shop, access, members, services, weekly, offered, csrf, flash, open }) {
  const fl = flash ? `<div class="alert ${flash.type === 'error' ? 'error' : 'success'}" role="status">${v(flash.message)}</div>` : '';
  const rowsFor = (mid) => DAYS.map((name, w) => {
    const h = weekly.hours.find((x) => x.member_id === mid && x.weekday === w);
    const b = weekly.breaks.find((x) => x.member_id === mid && x.weekday === w);
    return `<tr><th scope="row">${name}</th>
      <td><label class="sch-check"><input type="checkbox" name="off_${w}" value="1"${h ? '' : ' checked'} data-off> Off</label></td>
      <td><input type="time" step="900" name="start_${w}" value="${h ? T.clock(h.start_min) : ''}" aria-label="${name} start"></td>
      <td><input type="time" step="900" name="end_${w}" value="${h ? T.clock(h.end_min) : ''}" aria-label="${name} end"></td>
      <td><input type="time" step="900" name="break_start_${w}" value="${b ? T.clock(b.start_min) : ''}" aria-label="${name} lunch start"></td>
      <td><input type="time" step="900" name="break_end_${w}" value="${b ? T.clock(b.end_min) : ''}" aria-label="${name} lunch end"></td></tr>`;
  }).join('');
  const cards = members.map((m) => {
    const mine = new Set(offered[m.id] || []);
    return `<details class="panel sch-staff" id="member-${m.id}"${String(open) === String(m.id) || members.length === 1 ? ' open' : ''}>
      <summary><strong>${v(m.name)}</strong><span>${m.schedule_role === 'manager' ? 'Manager' : 'Staff'} · ${(weekly.hours.filter((h) => h.member_id === m.id).length)} working days · ${mine.size} services</span></summary>
      <form method="POST" action="/dashboard/schedule/staff/${m.id}">
        <input type="hidden" name="_csrf" value="${v(csrf)}"><input type="hidden" name="shop" value="${Number(shop.id)}">
        <div class="sch-staff-grid">
          <fieldset><legend>Weekly hours and lunch</legend><div class="sch-table-wrap"><table class="sch-hours"><thead><tr><th>Day</th><th></th><th>Start</th><th>End</th><th>Lunch from</th><th>Lunch to</th></tr></thead><tbody>${rowsFor(m.id)}</tbody></table></div>
            <p class="helptext">One-off days off, vacations and appointments-only blocks go on the calendar as blocked time.</p></fieldset>
          <fieldset><legend>Services ${v(m.name)} performs</legend>${services.length ? services.map((s) => `<label class="sch-check"><input type="checkbox" name="service_${s.id}" value="1"${mine.has(s.id) ? ' checked' : ''}> ${v(s.name)} <span class="muted">${s.duration_minutes || 30} min${s.price_cents != null ? ' · ' + money(s.price_cents, s.price_type) : ''}</span></label>`).join('') : `<p class="muted">Add services under My Business Profile → Services & pricing first.</p>`}</fieldset>
          <fieldset><legend>Booking and access</legend>
            <label class="sch-check"><input type="checkbox" name="online_booking" value="1"${m.online_booking ? ' checked' : ''}> Customers can book ${v(m.name)} online</label>
            ${access.role === 'owner' ? `<label class="field"><span>Calendar access</span><select name="role"><option value="staff"${m.schedule_role !== 'manager' ? ' selected' : ''}>Staff — sees their own schedule</option><option value="manager"${m.schedule_role === 'manager' ? ' selected' : ''}>Manager — runs the shop calendar and staff hours</option></select></label>` : ''}
          </fieldset>
        </div>
        <button class="btn" type="submit">Save ${v(m.name)}</button>
      </form></details>`;
  }).join('');
  return `${CSS}<section class="sch sch-staff-page">
    <header class="sch-head"><div class="sch-title"><h1>Staff schedules</h1><p>${v(shop.name)} · hours, lunch, services and calendar access</p></div>
      <div class="sch-tools"><a class="btn secondary small" href="/dashboard/schedule?shop=${Number(shop.id)}">Back to calendar</a></div></header>
    ${fl}${members.length ? cards : '<div class="panel"><p>No one is on this location’s team yet. Invite your professionals from My Team first.</p></div>'}</section>`;
}

// ---- customer booking ------------------------------------------------------------------------------------------
function booking({ shop, tz, today, date, services, members, offered, csrf, query, testMode }) {
  const bookableMembers = members.filter((m) => m.online_booking && (offered[m.id] || []).length);
  const svc = services.filter((s) => bookableMembers.some((m) => (offered[m.id] || []).includes(s.id)));
  const err = query.error ? `<div class="alert error" role="alert">${v(String(query.error).slice(0, 200))}</div>` : '';
  if (!svc.length) return message('Online booking', `${shop.name} is not taking online bookings on Tovara yet.`);
  const boot = { shop: Number(shop.id), today, date, tz, max: T.addDays(today, 90),
    services: svc.map((s) => ({ id: s.id, name: s.name, duration: s.duration_minutes || 30, price: money(s.price_cents, s.price_type) })),
    members: bookableMembers.map((m) => ({ id: m.id, name: m.name, services: offered[m.id] || [] })),
    pick: { service: query.service || '', member: query.member || '', date: T.isDate(query.date) ? query.date : '' } };
  return `${CSS}<section class="section container sch-book" data-booking>
    <a class="sch-back" href="/shop/${Number(shop.id)}">‹ ${v(shop.name)}</a>
    <h1>Book an appointment</h1>
    <p class="muted">${v(shop.name)} · ${v([shop.street_address, shop.city, shop.state].filter(Boolean).join(', '))}. Times are shown in the shop’s local time.</p>
    ${testMode ? '<p class="sch-pilot" role="note"><strong>Preview.</strong> This is a test booking page. Appointments made here are test appointments.</p>' : ''}
    ${err}
    <form method="POST" action="/shop/${Number(shop.id)}/appointments" class="sch-book-form" data-book-form>
      <input type="hidden" name="_csrf" value="${v(csrf)}">
      <div class="sch-hp" aria-hidden="true"><label>Website <input name="website" tabindex="-1" autocomplete="off"></label></div>
      <fieldset class="sch-step"><legend><span>1</span> Service</legend><div class="sch-options" data-services></div></fieldset>
      <fieldset class="sch-step"><legend><span>2</span> Barber</legend><div class="sch-options" data-members></div></fieldset>
      <fieldset class="sch-step"><legend><span>3</span> Day and time</legend>
        <div class="sch-days" data-days role="group" aria-label="Day"></div>
        <div class="sch-times" data-times aria-live="polite"><p class="muted">Choose a service first.</p></div></fieldset>
      <fieldset class="sch-step" data-details hidden><legend><span>4</span> Your details</legend>
        <p class="sch-summary" data-summary></p>
        <label class="field"><span>Name</span><input name="customer_name" required maxlength="80" autocomplete="name"></label>
        <label class="field"><span>Mobile phone</span><input name="customer_phone" required maxlength="30" inputmode="tel" autocomplete="tel"></label>
        <label class="field"><span>Email (optional)</span><input name="customer_email" type="email" maxlength="254" autocomplete="email"></label>
        <label class="field"><span>Note for your barber (optional)</span><textarea name="notes" maxlength="500" rows="2"></textarea></label>
        <input type="hidden" name="service_id"><input type="hidden" name="choice"><input type="hidden" name="member_id"><input type="hidden" name="date"><input type="hidden" name="start">
        <button class="btn" type="submit">Book appointment</button>
      </fieldset>
    </form>
  </section>${dataTag('sch-book', boot)}<script src="/scheduler.js?v=1" defer></script>`;
}

function booked({ shop, tz, made, testMode }) {
  const start = new Date(made.starts_at).getTime(), end = new Date(made.ends_at).getTime();
  const p = T.localParts(start, tz);
  return `${CSS}<section class="section container sch-narrow"><div class="panel sch-done">
    <h1>You’re booked</h1>
    <p class="sch-summary"><strong>${v(made.service_name)}</strong> with ${v(made.member_name)}<br>${v(longDate(p.date))} at ${v(T.minutesLabel(p.minute))} – ${v(T.minutesLabel(T.localParts(end, tz).minute))}<br>${v(shop.name)}${shop.street_address ? ' · ' + v(shop.street_address) : ''}</p>
    ${testMode ? '<p class="sch-pilot"><strong>Preview.</strong> This was a test booking.</p>' : ''}
    <p class="muted">Need to change it? Call ${shop.phone ? `<a href="tel:${v(String(shop.phone).replace(/[^\d+]/g, ''))}">${v(shop.phone)}</a>` : 'the shop'}.</p>
    <a class="btn secondary" href="/shop/${Number(shop.id)}">Back to ${v(shop.name)}</a></div></section>`;
}

module.exports = { message, chooser, inConsole, calendar, staff, booking, booked, longDate };
