'use strict';
// Scheduler data access. Every read is fresh (never the 30 s read cache) because availability must be current
// across Vercel instances; a day costs six bounded queries regardless of team size.

const db = require('../../db');
const T = require('./time');
const A = require('./availability');

const FRESH = 'WITH fresh_read AS (SELECT 1) ';
const MAX_DURATION = 8 * 60;

class SchedulerError extends Error { constructor(message, status = 422) { super(message); this.status = status; } }

// ---- pilot gate -------------------------------------------------------------------------------------------------
// Off everywhere unless the location is listed in SCHEDULER_PILOT_SHOP_IDS (comma-separated shop ids).
function pilotIds() { return String(process.env.SCHEDULER_PILOT_SHOP_IDS || '').split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0); }
function enabledFor(shopId) { return pilotIds().includes(Number(shopId)); }
// Every entry is a test appointment during the pilot (SCHEDULER_LIVE=1 would turn that off; not set anywhere).
const isTestMode = () => process.env.SCHEDULER_LIVE !== '1';

// ---- reads --------------------------------------------------------------------------------------------------------
function shop(shopId) {
  return db.prepare(FRESH + "SELECT id, name, city, state, timezone, owner_user_id, claim_status, street_address, phone FROM shops WHERE id = ?").get(shopId) || null;
}

function members(shopId) {
  return db.prepare(FRESH + `SELECT m.id, m.pro_id, m.schedule_role, m.sort_order, COALESCE(NULLIF(p.business_name, ''), 'Team member') AS name,
      p.profile_photo_url AS photo, p.user_id, COALESCE(s.online_booking, TRUE) AS online_booking
    FROM shop_team_members m LEFT JOIN pro_profiles p ON p.id = m.pro_id LEFT JOIN schedule_staff s ON s.member_id = m.id
    WHERE m.shop_id = ? AND m.status = 'accepted' ORDER BY m.sort_order, m.id LIMIT 60`).all(shopId)
    .map((r) => ({ ...r, id: Number(r.id), pro_id: r.pro_id == null ? null : Number(r.pro_id), user_id: r.user_id == null ? null : Number(r.user_id) }));
}

function services(shopId) {
  return db.prepare(FRESH + 'SELECT id, name, category, price_cents, price_type, duration_minutes FROM shop_services WHERE shop_id = ? ORDER BY sort_order, id LIMIT 200').all(shopId)
    .map((s) => ({ ...s, id: Number(s.id), duration_minutes: s.duration_minutes == null ? null : Number(s.duration_minutes) }));
}

function memberServices(shopId) {
  const map = {};
  for (const r of db.prepare(FRESH + 'SELECT member_id, service_id FROM schedule_member_services WHERE shop_id = ?').all(shopId)) (map[Number(r.member_id)] = map[Number(r.member_id)] || []).push(Number(r.service_id));
  return map;
}

function weekly(shopId) {
  const num = (r) => ({ ...r, member_id: Number(r.member_id), weekday: Number(r.weekday), start_min: Number(r.start_min), end_min: Number(r.end_min) });
  return {
    hours: db.prepare(FRESH + 'SELECT member_id, weekday, start_min, end_min FROM schedule_hours WHERE shop_id = ? ORDER BY member_id, weekday, start_min').all(shopId).map(num),
    breaks: db.prepare(FRESH + 'SELECT member_id, weekday, start_min, end_min, label FROM schedule_breaks WHERE shop_id = ? ORDER BY member_id, weekday, start_min').all(shopId).map(num),
  };
}

function entriesBetween(shopId, fromMs, toMs, { includeCancelled = false } = {}) {
  return db.prepare(FRESH + `SELECT id, member_id, kind, status, starts_at, ends_at, service_id, service_name, price_cents, customer_name, customer_phone, customer_email,
      notes, block_reason, source, is_test, version, created_at, cancelled_at
    FROM schedule_entries WHERE shop_id = ? AND starts_at < ? AND ends_at > ? ${includeCancelled ? '' : "AND status = 'booked'"} ORDER BY starts_at, id LIMIT 2000`)
    .all(shopId, new Date(toMs).toISOString(), new Date(fromMs).toISOString())
    .map((e) => ({ ...e, id: Number(e.id), member_id: Number(e.member_id), service_id: e.service_id == null ? null : Number(e.service_id), version: Number(e.version),
      starts_at: new Date(e.starts_at).getTime(), ends_at: new Date(e.ends_at).getTime() }));
}

/** Everything the calendar (and availability) needs for one local day. */
function loadDay(shopRow, date, { includeCancelled = false } = {}) {
  const tz = T.shopZone(shopRow);
  const weekday = T.weekdayOf(date);
  const [from, to] = T.dayBounds(date, tz);
  const w = weekly(shopRow.id);
  const hours = w.hours.filter((h) => h.weekday === weekday);
  const breaks = w.breaks.filter((h) => h.weekday === weekday);
  const entries = entriesBetween(shopRow.id, from, to, { includeCancelled });
  return { date, tz, weekday, from, to, weekly: w, hours, breaks, entries, members: members(shopRow.id), services: services(shopRow.id), memberServices: memberServices(shopRow.id) };
}

// ---- validation ------------------------------------------------------------------------------------------------
const clean = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
function cleanPhone(v) { const s = clean(v, 30); return /^[+()\-.\s\d]{0,30}$/.test(s) ? s : null; }
function cleanEmail(v) { const s = clean(v, 254).toLowerCase(); return !s || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? s : null; }

/**
 * Normalizes a create/update request into a concrete entry, applying the shared availability rules.
 * input: { kind, member_id, date, start ('HH:MM' local), service_id, duration_minutes (blocks / override),
 *          customer_name, customer_phone, customer_email, notes, block_reason }
 */
function prepare(shopRow, day, input, { excludeId = null, now = Date.now(), online = false } = {}) {
  const kind = ['appointment', 'walk_in', 'block'].includes(input.kind) ? input.kind : null;
  if (!kind) throw new SchedulerError('Choose an appointment, a walk-in or blocked time.');
  const member = day.members.find((m) => m.id === Number(input.member_id));
  if (!member) throw new SchedulerError('Choose a team member at this location.');
  if (online && !member.online_booking) throw new SchedulerError('That team member is not taking online bookings.');
  const start = T.parseClock(input.start);
  if (start == null || start >= 1440) throw new SchedulerError('Choose a start time.');
  let service = null, duration;
  if (kind === 'block') {
    duration = Number(input.duration_minutes);
    if (!Number.isInteger(duration) || duration < 5 || duration > 24 * 60) throw new SchedulerError('Choose how long to block.');
  } else {
    service = day.services.find((s) => s.id === Number(input.service_id));
    if (!service) throw new SchedulerError('Choose a service.');
    const offered = day.memberServices[member.id];
    if (!offered || !offered.includes(service.id)) throw new SchedulerError(`${member.name} does not offer ${service.name}.`);
    duration = service.duration_minutes || 30;
    // Staff may stretch or shorten a service for one visit; online customers always get the listed length.
    if (!online && input.duration_minutes != null && input.duration_minutes !== '') {
      const d = Number(input.duration_minutes);
      if (!Number.isInteger(d) || d < 5 || d > MAX_DURATION) throw new SchedulerError('Choose a length between 5 minutes and 8 hours.');
      duration = d;
    }
  }
  const startsAt = T.localToUtc(day.date, start, day.tz);
  if (startsAt == null) throw new SchedulerError('That time does not exist on this date (the clocks change).');
  const endsAt = startsAt + duration * 60000;
  const ctx = A.build(day);
  // Online bookings need a little notice; staff can book anything still ahead; a walk-in is now-ish.
  const notBefore = online ? now + 15 * 60000 : kind === 'block' ? null : now - 15 * 60000;
  const verdict = A.canPlace(ctx, member.id, startsAt, endsAt, { kind, excludeId, notBefore });
  if (!verdict.ok) throw new SchedulerError(verdict.reason, 409);
  const name = clean(input.customer_name, 80), phone = cleanPhone(input.customer_phone), email = cleanEmail(input.customer_email);
  if (phone === null) throw new SchedulerError('Check the phone number.');
  if (email === null) throw new SchedulerError('Check the email address.');
  if (kind === 'appointment' && online && (!name || !phone)) throw new SchedulerError('Add your name and phone number.');
  if (kind === 'appointment' && !online && !name) throw new SchedulerError('Add the customer’s name.');
  return {
    kind, member, service, startsAt, endsAt,
    row: {
      member_id: member.id, kind, starts_at: new Date(startsAt).toISOString(), ends_at: new Date(endsAt).toISOString(),
      service_id: service ? service.id : null, service_name: service ? service.name.slice(0, 120) : '', price_cents: service ? service.price_cents : null,
      customer_name: kind === 'block' ? '' : (name || (kind === 'walk_in' ? 'Walk-in' : '')), customer_phone: kind === 'block' ? '' : phone, customer_email: kind === 'block' ? '' : email,
      notes: clean(input.notes, 500), block_reason: kind === 'block' ? (clean(input.block_reason, 40) || 'Blocked') : '',
      source: online ? 'online' : kind === 'walk_in' ? 'walk_in' : 'staff',
    },
  };
}

const CONFLICT = '23P01';
function conflictError(err) {
  if (err && (err.code === CONFLICT || /schedule_entries_no_overlap/.test(err.message || ''))) return new SchedulerError('Someone just booked that time. Pick another time.', 409);
  return err;
}

// ---- writes -----------------------------------------------------------------------------------------------------
function create(shopRow, input, { userId = null, customerUserId = null, online = false, now = Date.now() } = {}) {
  const date = T.isDate(input.date) ? input.date : null;
  if (!date) throw new SchedulerError('Choose a date.');
  const day = loadDay(shopRow, date);
  const p = prepare(shopRow, day, input, { online, now });
  const r = p.row;
  try {
    const row = db.prepare(`INSERT INTO schedule_entries (shop_id, member_id, kind, starts_at, ends_at, service_id, service_name, price_cents, customer_name, customer_phone,
        customer_email, customer_user_id, notes, block_reason, source, is_test, created_by_user_id, updated_by_user_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`)
      .get(shopRow.id, r.member_id, r.kind, r.starts_at, r.ends_at, r.service_id, r.service_name, r.price_cents, r.customer_name, r.customer_phone,
        r.customer_email, customerUserId, r.notes, r.block_reason, r.source, isTestMode(), userId, userId);
    return { id: Number(row.id), ...r, member_name: p.member.name };
  } catch (err) { throw conflictError(err); }
}

function entry(shopId, id) {
  const e = db.prepare(FRESH + 'SELECT * FROM schedule_entries WHERE id = ? AND shop_id = ?').get(id, shopId);
  return e ? { ...e, id: Number(e.id), member_id: Number(e.member_id), version: Number(e.version) } : null;
}

/** Edit or reschedule (new date, time, member, service). Optimistic: version must match what the editor saw. */
function update(shopRow, id, input, { userId = null, now = Date.now() } = {}) {
  const cur = entry(shopRow.id, id);
  if (!cur || cur.status !== 'booked') throw new SchedulerError('That appointment is no longer on the calendar.', 404);
  if (input.version != null && Number(input.version) !== cur.version) throw new SchedulerError('Someone else just changed this appointment. Reload to see the latest.', 409);
  const tz = T.shopZone(shopRow);
  const curLocal = T.localParts(new Date(cur.starts_at).getTime(), tz);
  const merged = {
    kind: cur.kind, member_id: input.member_id ?? cur.member_id, date: input.date || curLocal.date, start: input.start || T.clock(curLocal.minute),
    service_id: input.service_id ?? cur.service_id,
    duration_minutes: input.duration_minutes ?? Math.round((new Date(cur.ends_at) - new Date(cur.starts_at)) / 60000),
    customer_name: input.customer_name ?? cur.customer_name, customer_phone: input.customer_phone ?? cur.customer_phone, customer_email: input.customer_email ?? cur.customer_email,
    notes: input.notes ?? cur.notes, block_reason: input.block_reason ?? cur.block_reason,
  };
  if (!T.isDate(merged.date)) throw new SchedulerError('Choose a date.');
  const day = loadDay(shopRow, merged.date);
  // Keep a past appointment editable (notes) without tripping the "already passed" rule.
  const p = prepare(shopRow, day, merged, { excludeId: cur.id, now: Math.min(now, new Date(cur.starts_at).getTime()) });
  const r = p.row;
  try {
    const res = db.prepare(`UPDATE schedule_entries SET member_id = ?, starts_at = ?, ends_at = ?, service_id = ?, service_name = ?, price_cents = ?, customer_name = ?,
        customer_phone = ?, customer_email = ?, notes = ?, block_reason = ?, updated_at = CURRENT_TIMESTAMP, updated_by_user_id = ?, version = version + 1
      WHERE id = ? AND shop_id = ? AND status = 'booked' AND version = ?`)
      .run(r.member_id, r.starts_at, r.ends_at, r.service_id, r.service_name, r.price_cents, r.customer_name, r.customer_phone, r.customer_email, r.notes, r.block_reason,
        userId, cur.id, shopRow.id, cur.version);
    if (!res.changes) throw new SchedulerError('Someone else just changed this appointment. Reload to see the latest.', 409);
    return { id: cur.id, ...r, member_name: p.member.name };
  } catch (err) { throw conflictError(err); }
}

function cancel(shopRow, id, { userId = null } = {}) {
  const res = db.prepare(`UPDATE schedule_entries SET status = 'cancelled', cancelled_at = CURRENT_TIMESTAMP, cancelled_by_user_id = ?, updated_at = CURRENT_TIMESTAMP,
      updated_by_user_id = ?, version = version + 1 WHERE id = ? AND shop_id = ? AND status = 'booked'`).run(userId, userId, id, shopRow.id);
  if (!res.changes) throw new SchedulerError('That appointment is no longer on the calendar.', 404);
  return { id: Number(id), status: 'cancelled' };
}

// ---- staff settings (owners and managers) ---------------------------------------------------------------------
/**
 * settings = { online_booking, role ('staff'|'manager', owners only), days: [{weekday, off, start, end, break_start, break_end}], services: [ids] }
 */
function saveStaff(shopRow, memberId, settings, { canSetRole = false } = {}) {
  const member = members(shopRow.id).find((m) => m.id === Number(memberId));
  if (!member) throw new SchedulerError('That team member is not at this location.', 404);
  const days = [];
  for (const d of Array.isArray(settings.days) ? settings.days.slice(0, 7) : []) {
    const weekday = Number(d.weekday);
    if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6 || d.off) continue;
    const s = T.parseClock(d.start), e = T.parseClock(d.end);
    if (s == null || e == null || e <= s) throw new SchedulerError(`Check the hours for ${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][weekday]}.`);
    let brk = null;
    if (d.break_start || d.break_end) {
      const bs = T.parseClock(d.break_start), be = T.parseClock(d.break_end);
      if (bs == null || be == null || be <= bs || bs < s || be > e) throw new SchedulerError(`The break on ${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][weekday]} must sit inside working hours.`);
      brk = [bs, be];
    }
    days.push({ weekday, s, e, brk });
  }
  const offered = new Set(services(shopRow.id).map((s) => s.id));
  const svc = [...new Set((Array.isArray(settings.services) ? settings.services : []).map(Number))].filter((id) => offered.has(id));
  const list = (rows) => rows.join(',');
  // One statement, so a save either lands whole or not at all. Each CTE touches different rows (stale rows are
  // deleted, current rows upserted), which keeps data-modifying CTEs on the same table from colliding.
  const br = days.filter((d) => d.brk);
  const role = canSetRole && ['staff', 'manager'].includes(settings.role) ? settings.role : null;
  db.prepare(`WITH
    p AS (SELECT ?::bigint AS m, ?::bigint AS shop),
    h AS (SELECT w, s, e FROM unnest(string_to_array(?::text, ',')::int[], string_to_array(?::text, ',')::int[], string_to_array(?::text, ',')::int[]) AS x(w, s, e)),
    b AS (SELECT w, s, e FROM unnest(string_to_array(?::text, ',')::int[], string_to_array(?::text, ',')::int[], string_to_array(?::text, ',')::int[]) AS x(w, s, e)),
    v AS (SELECT x::bigint AS id FROM unnest(string_to_array(?::text, ',')) AS x),
    st AS (INSERT INTO schedule_staff (member_id, shop_id, online_booking) SELECT m, shop, ?::boolean FROM p
           ON CONFLICT (member_id) DO UPDATE SET online_booking = EXCLUDED.online_booking, updated_at = CURRENT_TIMESTAMP RETURNING 1),
    hd AS (DELETE FROM schedule_hours t USING p WHERE t.member_id = p.m AND NOT EXISTS (SELECT 1 FROM h WHERE h.w = t.weekday AND h.s = t.start_min) RETURNING 1),
    hi AS (INSERT INTO schedule_hours (member_id, shop_id, weekday, start_min, end_min) SELECT p.m, p.shop, h.w, h.s, h.e FROM p, h
           ON CONFLICT (member_id, weekday, start_min) DO UPDATE SET end_min = EXCLUDED.end_min RETURNING 1),
    bd AS (DELETE FROM schedule_breaks t USING p WHERE t.member_id = p.m AND NOT EXISTS (SELECT 1 FROM b WHERE b.w = t.weekday AND b.s = t.start_min) RETURNING 1),
    bi AS (INSERT INTO schedule_breaks (member_id, shop_id, weekday, start_min, end_min, label) SELECT p.m, p.shop, b.w, b.s, b.e, 'Lunch' FROM p, b
           ON CONFLICT (member_id, weekday, start_min) DO UPDATE SET end_min = EXCLUDED.end_min RETURNING 1),
    vd AS (DELETE FROM schedule_member_services t USING p WHERE t.member_id = p.m AND t.service_id NOT IN (SELECT id FROM v) RETURNING 1),
    vi AS (INSERT INTO schedule_member_services (member_id, service_id, shop_id) SELECT p.m, v.id, p.shop FROM p, v ON CONFLICT DO NOTHING RETURNING 1),
    r AS (UPDATE shop_team_members t SET schedule_role = ?::text FROM p WHERE ?::text IS NOT NULL AND t.id = p.m AND t.shop_id = p.shop RETURNING 1)
    SELECT (SELECT count(*) FROM st) + (SELECT count(*) FROM hd) + (SELECT count(*) FROM hi) + (SELECT count(*) FROM bd) + (SELECT count(*) FROM bi)
         + (SELECT count(*) FROM vd) + (SELECT count(*) FROM vi) + (SELECT count(*) FROM r) AS changed`)
    .get(member.id, shopRow.id,
      list(days.map((d) => d.weekday)), list(days.map((d) => d.s)), list(days.map((d) => d.e)),
      list(br.map((d) => d.weekday)), list(br.map((d) => d.brk[0])), list(br.map((d) => d.brk[1])),
      list(svc), settings.online_booking !== false, role, role);
  return { member_id: member.id, days: days.length, services: svc.length };
}

// ---- public booking -------------------------------------------------------------------------------------------
/** Open times for a service, for one member or "first available" (memberId = null). */
function openTimes(shopRow, date, serviceId, memberId, { now = Date.now() } = {}) {
  const day = loadDay(shopRow, date);
  const service = day.services.find((s) => s.id === Number(serviceId));
  if (!service) throw new SchedulerError('Choose a service.');
  const able = day.members.filter((m) => m.online_booking && (day.memberServices[m.id] || []).includes(service.id));
  const pool = memberId ? able.filter((m) => m.id === Number(memberId)) : able;
  const ctx = A.build(day);
  const notBefore = now + 15 * 60000;
  const dur = service.duration_minutes || 30;
  const slots = memberId
    ? A.slotsFor(ctx, Number(memberId), dur, { notBefore }).map((t) => ({ start: t, member_id: Number(memberId) }))
    : A.firstAvailable(ctx, pool.map((m) => m.id), dur, { notBefore });
  return { day, service, able, slots: slots.map((s) => ({ ...s, time: T.clock(T.localParts(s.start, day.tz).minute), label: T.minutesLabel(T.localParts(s.start, day.tz).minute) })) };
}

module.exports = { SchedulerError, FRESH, enabledFor, pilotIds, isTestMode, shop, members, services, memberServices, weekly, entriesBetween, loadDay, prepare, create, entry, update, cancel, saveStaff, openTimes, cleanPhone, cleanEmail };
