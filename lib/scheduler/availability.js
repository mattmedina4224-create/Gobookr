'use strict';
// One set of availability rules for every way time gets used: customer bookings, staff bookings, walk-ins
// and blocked time. Pure functions over one local day; the database adds the final guarantee (an exclusion
// constraint, so two live entries for the same member can never overlap even when requests race).

const T = require('./time');

const STEP_MIN = 15;

/**
 * day = { date, tz, hours: [{member_id, start_min, end_min}], breaks: [{member_id, start_min, end_min, label}],
 *         entries: [{id, member_id, starts_at, ends_at, status}] }  (times in ms or anything Date parses)
 */
function build(day) {
  const ms = (v) => (typeof v === 'number' ? v : new Date(v).getTime());
  const toRange = (r) => {
    const a = T.localToUtc(day.date, r.start_min, day.tz) ?? T.localToUtc(day.date, r.start_min + 60, day.tz);
    const b = T.localToUtc(day.date, r.end_min, day.tz) ?? T.localToUtc(day.date, r.end_min + 60, day.tz);
    return a != null && b != null && b > a ? [a, b] : null;
  };
  const by = (rows, map) => rows.reduce((acc, r) => { const k = String(r.member_id); const v = map(r); if (v) (acc[k] = acc[k] || []).push(v); return acc; }, {});
  const work = by(day.hours || [], toRange);
  const breaks = by(day.breaks || [], (r) => { const g = toRange(r); return g && { range: g, label: r.label || 'Break' }; });
  const busy = by((day.entries || []).filter((e) => e.status === 'booked'), (e) => ({ id: String(e.id), range: [ms(e.starts_at), ms(e.ends_at)], kind: e.kind }));
  for (const k of Object.keys(work)) work[k].sort((a, b) => a[0] - b[0]);
  return { ...day, work, breaks, busy };
}

const overlaps = (a, b) => a[0] < b[1] && b[0] < a[1];

/** Working time minus breaks: the windows a customer service may sit in. */
function openWindows(ctx, memberId) {
  let windows = (ctx.work[String(memberId)] || []).map((r) => [...r]);
  for (const { range: br } of ctx.breaks[String(memberId)] || []) {
    windows = windows.flatMap(([a, b]) => (overlaps([a, b], br) ? [[a, Math.min(b, br[0])], [Math.max(a, br[1]), b]].filter(([x, y]) => y > x) : [[a, b]]));
  }
  return windows;
}

/**
 * Can [start, end) go on this member's calendar? kind 'block' may sit outside working hours (time off, an early
 * close) but never over a booked appointment; appointments and walk-ins must sit inside working hours, outside
 * breaks, and clear of every other booked entry, blocks included.
 */
function canPlace(ctx, memberId, start, end, { kind = 'appointment', excludeId = null, notBefore = null } = {}) {
  if (!(end > start)) return { ok: false, reason: 'The end time must be after the start time.' };
  if (notBefore != null && start < notBefore) return { ok: false, reason: 'That time has already passed.' };
  const clash = (ctx.busy[String(memberId)] || []).find((b) => b.id !== String(excludeId) && overlaps(b.range, [start, end]));
  if (clash) return { ok: false, reason: clash.kind === 'block' ? 'That time is blocked off.' : 'That time overlaps another appointment.', conflict: clash.id };
  if (kind === 'block') return { ok: true };
  const fits = openWindows(ctx, memberId).some(([a, b]) => start >= a && end <= b);
  if (!fits) {
    const inBreak = (ctx.breaks[String(memberId)] || []).some(({ range }) => overlaps(range, [start, end]));
    return { ok: false, reason: inBreak ? 'That time is during a break.' : 'That time is outside working hours.' };
  }
  return { ok: true };
}

/** Bookable start times (ms) for one member and duration, on a STEP_MIN grid inside each open window. */
function slotsFor(ctx, memberId, durationMin, { notBefore = null, step = STEP_MIN } = {}) {
  const out = [];
  const dur = durationMin * 60000;
  for (const [a, b] of openWindows(ctx, memberId)) {
    // Align to the local quarter hour so 9:00, 9:15… are offered even if hours start at 9:05.
    const localStart = T.localParts(a, ctx.tz).minute;
    let t = a + ((step - (localStart % step)) % step) * 60000;
    for (; t + dur <= b; t += step * 60000) if (canPlace(ctx, memberId, t, t + dur, { notBefore }).ok) out.push(t);
  }
  return out;
}

/**
 * "First available": every start time any of the members can take, each assigned to the member with the
 * fewest bookings that day (ties: roster order), so first-available bookings spread across the team.
 */
function firstAvailable(ctx, memberIds, durationMin, opts = {}) {
  const load = (id) => (ctx.busy[String(id)] || []).filter((b) => b.kind !== 'block').length;
  const byStart = new Map();
  for (const id of memberIds) for (const t of slotsFor(ctx, id, durationMin, opts)) {
    if (!byStart.has(t)) byStart.set(t, []);
    byStart.get(t).push(id);
  }
  return [...byStart.entries()].sort((a, b) => a[0] - b[0]).map(([t, ids]) => ({ start: t, member_id: ids.slice().sort((x, y) => load(x) - load(y) || memberIds.indexOf(x) - memberIds.indexOf(y))[0] }));
}

module.exports = { STEP_MIN, build, openWindows, canPlace, slotsFor, firstAvailable, overlaps };
