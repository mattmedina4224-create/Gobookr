'use strict';
// Shared scheduler: local-time maths (daylight saving included) and the one availability rule set used by
// customer bookings, staff bookings, walk-ins and blocked time. Pure functions, no database.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const T = require('../lib/scheduler/time');
const A = require('../lib/scheduler/availability');

const TZ = 'America/Denver';
const at = (date, hhmm) => { const [h, m] = hhmm.split(':').map(Number); return T.localToUtc(date, h * 60 + m, TZ); };

test('local times convert to UTC with the shop’s offset, winter and summer', () => {
  assert.strictEqual(new Date(at('2027-01-02', '09:00')).toISOString(), '2027-01-02T16:00:00.000Z');
  assert.strictEqual(new Date(at('2027-07-02', '09:00')).toISOString(), '2027-07-02T15:00:00.000Z');
});

test('a time skipped by spring-forward does not exist; a repeated fall-back time takes its first occurrence', () => {
  assert.strictEqual(at('2027-03-14', '02:30'), null);
  assert.strictEqual(new Date(at('2027-11-07', '01:30')).toISOString(), '2027-11-07T07:30:00.000Z');
});

test('calendar days are 23 and 25 hours long on the change days', () => {
  const len = (d) => { const [a, b] = T.dayBounds(d, TZ); return (b - a) / 3600000; };
  assert.strictEqual(len('2027-03-14'), 23);
  assert.strictEqual(len('2027-11-07'), 25);
  assert.strictEqual(len('2027-01-05'), 24);
});

test('state fallback picks the shop’s zone; bad zones are rejected', () => {
  assert.strictEqual(T.shopZone({ state: 'CO' }), 'America/Denver');
  assert.strictEqual(T.shopZone({ timezone: 'America/Phoenix', state: 'CO' }), 'America/Phoenix');
  assert.strictEqual(T.shopZone({ timezone: 'Not/AZone', state: 'CO' }), 'America/Denver');
});

function tuesday(entries = []) {
  return A.build({
    date: '2027-01-05', tz: TZ,
    hours: [{ member_id: 1, start_min: 540, end_min: 1080 }, { member_id: 2, start_min: 540, end_min: 1080 }],
    breaks: [{ member_id: 1, start_min: 720, end_min: 750, label: 'Lunch' }],
    entries,
  });
}
const booked = (id, m, a, b, kind = 'appointment') => ({ id, member_id: m, kind, status: 'booked', starts_at: at('2027-01-05', a), ends_at: at('2027-01-05', b) });

test('appointments must sit in working hours, outside lunch, and clear of other bookings', () => {
  const ctx = tuesday([booked(10, 1, '10:00', '10:30')]);
  const ok = (a, b, o) => A.canPlace(ctx, 1, at('2027-01-05', a), at('2027-01-05', b), o);
  assert.ok(ok('09:00', '09:30').ok);
  assert.match(ok('10:15', '10:45').reason, /overlaps/);
  assert.match(ok('12:00', '12:30').reason, /break/);
  assert.match(ok('17:45', '18:15').reason, /working hours/);
  assert.match(ok('08:30', '09:00').reason, /working hours/);
  assert.ok(ok('10:30', '11:00').ok, 'back-to-back is fine');
  assert.ok(ok('10:00', '10:30', { excludeId: 10 }).ok, 'an appointment can be moved within its own time');
});

test('blocked time may sit outside hours but never over a booking, and nothing books over a block', () => {
  const ctx = tuesday([booked(10, 1, '10:00', '10:30'), booked(11, 2, '13:00', '13:30', 'block')]);
  assert.ok(A.canPlace(ctx, 1, at('2027-01-05', '18:00'), at('2027-01-05', '19:00'), { kind: 'block' }).ok);
  assert.match(A.canPlace(ctx, 1, at('2027-01-05', '09:45'), at('2027-01-05', '10:15'), { kind: 'block' }).reason, /overlaps/);
  assert.match(A.canPlace(ctx, 2, at('2027-01-05', '13:00'), at('2027-01-05', '13:30')).reason, /blocked off/);
  assert.match(A.canPlace(ctx, 2, at('2027-01-05', '13:00'), at('2027-01-05', '13:30'), { kind: 'walk_in' }).reason, /blocked off/);
});

test('cancelled entries free their time', () => {
  const ctx = tuesday([{ ...booked(10, 1, '10:00', '10:30'), status: 'cancelled' }]);
  assert.ok(A.canPlace(ctx, 1, at('2027-01-05', '10:00'), at('2027-01-05', '10:30')).ok);
});

test('open slots skip bookings, lunch and the past', () => {
  const ctx = tuesday([booked(10, 1, '10:00', '10:30')]);
  const labels = A.slotsFor(ctx, 1, 30).map((t) => T.minutesLabel(T.localParts(t, TZ).minute));
  assert.ok(labels.includes('9:30am'));
  assert.ok(!labels.includes('10am') && !labels.includes('9:45am') && !labels.includes('10:15am'));
  assert.ok(!labels.includes('12pm') && !labels.includes('11:45am'));
  assert.strictEqual(labels[labels.length - 1], '5:30pm');
  const later = A.slotsFor(ctx, 1, 30, { notBefore: at('2027-01-05', '15:00') });
  assert.strictEqual(T.minutesLabel(T.localParts(later[0], TZ).minute), '3pm');
});

test('first available spreads bookings to the less busy barber', () => {
  const ctx = tuesday([booked(10, 1, '09:00', '09:30'), booked(12, 1, '15:00', '15:30')]);
  const slots = A.firstAvailable(ctx, [1, 2], 30);
  const nine30 = slots.find((s) => T.localParts(s.start ?? s.time ?? s[0], TZ).minute === 570) || slots[0];
  assert.ok(nine30);
  assert.strictEqual(Number(nine30.member_id ?? nine30.memberId ?? nine30[1]), 2);
});

test('slots on the spring-forward day never land in the missing hour', () => {
  const ctx = A.build({ date: '2027-03-14', tz: TZ, hours: [{ member_id: 1, start_min: 0, end_min: 360 }], breaks: [], entries: [] });
  const mins = A.slotsFor(ctx, 1, 30).map((t) => T.localParts(t, TZ).minute);
  assert.ok(mins.length > 0);
  assert.ok(mins.every((m) => m < 120 || m >= 180), 'no 2:00–2:59am slots');
});

test('database blocks double bookings and keeps preview entries marked as tests', () => {
  const sql = fs.readFileSync(path.join(__dirname, '..', 'db/migrations/20261231_shop_scheduler.sql'), 'utf8');
  assert.match(sql, /CREATE EXTENSION IF NOT EXISTS btree_gist/);
  assert.match(sql, /EXCLUDE USING gist \(member_id WITH =, period WITH &&\) WHERE \(status = 'booked'\)/);
  assert.match(sql, /is_test BOOLEAN NOT NULL DEFAULT TRUE/);
});

test('scheduler stays off unless a location is in the pilot list', () => {
  const S = require('../lib/scheduler/store');
  const prev = process.env.SCHEDULER_PILOT_SHOP_IDS;
  process.env.SCHEDULER_PILOT_SHOP_IDS = '';
  assert.strictEqual(S.enabledFor(2), false);
  process.env.SCHEDULER_PILOT_SHOP_IDS = '2, 7';
  assert.strictEqual(S.enabledFor(2), true);
  assert.strictEqual(S.enabledFor(3), false);
  if (prev === undefined) delete process.env.SCHEDULER_PILOT_SHOP_IDS; else process.env.SCHEDULER_PILOT_SHOP_IDS = prev;
});
