'use strict';
// Local-time arithmetic for a location's IANA time zone, using only Intl (no dependencies).
// Calendars are drawn in the shop's local time; everything is stored as UTC instants.
// Daylight saving: a local time that does not exist (spring forward, 2:00–2:59) has no instant and is skipped;
// a local time that happens twice (fall back, 1:00–1:59) means its first occurrence.

const STATE_TZ = {
  AL: 'America/Chicago', AK: 'America/Anchorage', AZ: 'America/Phoenix', AR: 'America/Chicago', CA: 'America/Los_Angeles',
  CO: 'America/Denver', CT: 'America/New_York', DE: 'America/New_York', DC: 'America/New_York', FL: 'America/New_York',
  GA: 'America/New_York', HI: 'Pacific/Honolulu', ID: 'America/Boise', IL: 'America/Chicago', IN: 'America/Indiana/Indianapolis',
  IA: 'America/Chicago', KS: 'America/Chicago', KY: 'America/New_York', LA: 'America/Chicago', ME: 'America/New_York',
  MD: 'America/New_York', MA: 'America/New_York', MI: 'America/Detroit', MN: 'America/Chicago', MS: 'America/Chicago',
  MO: 'America/Chicago', MT: 'America/Denver', NE: 'America/Chicago', NV: 'America/Los_Angeles', NH: 'America/New_York',
  NJ: 'America/New_York', NM: 'America/Denver', NY: 'America/New_York', NC: 'America/New_York', ND: 'America/Chicago',
  OH: 'America/New_York', OK: 'America/Chicago', OR: 'America/Los_Angeles', PA: 'America/New_York', RI: 'America/New_York',
  SC: 'America/New_York', SD: 'America/Chicago', TN: 'America/Chicago', TX: 'America/Chicago', UT: 'America/Denver',
  VT: 'America/New_York', VA: 'America/New_York', WA: 'America/Los_Angeles', WV: 'America/New_York', WI: 'America/Chicago',
  WY: 'America/Denver',
};

function validZone(tz) {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch (_) { return false; }
}
function shopZone(shop) {
  const tz = shop && shop.timezone;
  if (tz && validZone(tz)) return tz;
  return STATE_TZ[String((shop && shop.state) || '').toUpperCase()] || 'America/Denver';
}

const fmtCache = new Map();
function partsFmt(tz) {
  if (!fmtCache.has(tz)) fmtCache.set(tz, new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short' }));
  return fmtCache.get(tz);
}
const WEEKDAYS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** Local wall-clock parts of a UTC instant (ms) in tz. */
function localParts(ms, tz) {
  const p = {};
  for (const { type, value } of partsFmt(tz).formatToParts(new Date(ms))) p[type] = value;
  const date = `${p.year}-${p.month}-${p.day}`;
  return { date, minute: Number(p.hour) * 60 + Number(p.minute), weekday: WEEKDAYS[p.weekday], second: Number(p.second) };
}
/** UTC offset of tz at instant ms, in minutes (Denver winter = -420). */
function offsetAt(ms, tz) {
  const p = localParts(ms, tz);
  const [y, m, d] = p.date.split('-').map(Number);
  const asUtc = Date.UTC(y, m - 1, d, 0, p.minute, p.second);
  return Math.round((asUtc - Math.floor(ms / 1000) * 1000) / 60000);
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
function isDate(s) {
  const m = DATE_RE.exec(String(s || ''));
  if (!m) return false;
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  return new Date(t).toISOString().slice(0, 10) === s;
}
function addDays(date, n) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
function weekdayOf(date) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/**
 * UTC instant (ms) of local date + minutes-from-midnight in tz, or null when that local time does not exist.
 * Minutes may reach 1440 (the next midnight).
 */
function localToUtc(date, minute, tz) {
  const [y, m, d] = date.split('-').map(Number);
  const wall = Date.UTC(y, m - 1, d, 0, minute);
  // Try both offsets around the moment; the earliest that reproduces the wall time wins (first occurrence).
  const candidates = new Set([offsetAt(wall - 864e5 / 2, tz), offsetAt(wall, tz), offsetAt(wall + 864e5 / 2, tz)]);
  const hits = [];
  for (const off of candidates) {
    const ms = wall - off * 60000;
    const p = localParts(ms, tz);
    const target = minute >= 1440 ? { date: addDays(date, 1), minute: minute - 1440 } : { date, minute };
    if (p.date === target.date && p.minute === target.minute) hits.push(ms);
  }
  return hits.length ? Math.min(...hits) : null;
}

/** Today's local date in tz. */
function today(tz, now = Date.now()) { return localParts(now, tz).date; }

/** [startMs, endMs) of a local calendar day (handles 23- and 25-hour days). */
function dayBounds(date, tz) {
  return [localToUtc(date, 0, tz) ?? localToUtc(date, 60, tz) - 3600000, localToUtc(addDays(date, 1), 0, tz) ?? localToUtc(addDays(date, 1), 60, tz) - 3600000];
}

function minutesLabel(min) {
  const h = Math.floor(min / 60) % 24, m = min % 60;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}${m ? ':' + String(m).padStart(2, '0') : ''}${h < 12 ? 'am' : 'pm'}`;
}
function parseClock(s) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '').trim());
  if (!m) return null;
  const v = Number(m[1]) * 60 + Number(m[2]);
  return Number(m[1]) <= 24 && Number(m[2]) < 60 && v <= 1440 ? v : null;
}
function clock(min) { return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`; }

module.exports = { STATE_TZ, shopZone, validZone, localParts, offsetAt, localToUtc, isDate, addDays, weekdayOf, today, dayBounds, minutesLabel, parseClock, clock };
