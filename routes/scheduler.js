'use strict';
// Shared appointment scheduler (preview pilot). Off for every location not listed in SCHEDULER_PILOT_SHOP_IDS.
//   /dashboard/schedule              shop calendar (owners and managers manage; staff see their own column)
//   /dashboard/schedule/staff        staff hours, breaks, services and roles (owners and managers)
//   /shop/:id/appointments           customer booking on the shop's Tovara page

const { send, redirect } = require('../lib/http');
const { layout } = require('../lib/layout');
const S = require('../lib/scheduler/store');
const T = require('../lib/scheduler/time');
const { roleFor, calendarsFor, can } = require('../lib/scheduler/access');
const V = require('../lib/scheduler/views');

const json = (res, status, body) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };
const fail = (res, err) => {
  if (err instanceof S.SchedulerError) return json(res, err.status, { error: err.message });
  console.error('scheduler', err);
  return json(res, 500, { error: 'Something went wrong. Nothing was changed.' });
};
const pickDate = (q, tz) => (T.isDate(q) ? q : T.today(tz));
const page = (ctx, title, body, status = 200) => send(ctx.res, layout({ title, robots: 'noindex,nofollow', currentUser: ctx.currentUser, session: ctx.session, body, app: 'account' }), status);

// Signed-in account's role at a pilot location, or an error page/JSON already sent.
function access(ctx, shopId, { asJson = false, need = 'view' } = {}) {
  const deny = (status, msg) => (asJson ? json(ctx.res, status, { error: msg }) : page(ctx, 'Schedule', V.message('Schedule', msg), status), null);
  if (!ctx.currentUser) {
    if (asJson) return deny(401, 'Sign in again.');
    redirect(ctx.res, '/login?next=' + encodeURIComponent(ctx.req.url)); return null;
  }
  const id = Number(shopId);
  if (!Number.isInteger(id) || !S.enabledFor(id)) return deny(404, 'The shared calendar is not turned on for this location.');
  const a = roleFor(ctx.currentUser, id);
  if (!a) return deny(403, 'You are not on this location’s team.');
  if (need === 'manage' && !can.manage(a)) return deny(403, 'Only owners and managers can change the shop calendar.');
  return a;
}

/** The calendar day as the browser needs it, in the location's local minutes. Staff only get their own column. */
function dayView(a, date) {
  const day = S.loadDay(a.shop, date);
  const local = (ms) => {
    const p = T.localParts(ms, day.tz);
    return p.date === date ? p.minute : p.date < date ? 0 : 1440;
  };
  const visible = a.role === 'staff' ? day.members.filter((m) => m.id === a.memberId) : day.members;
  const ids = new Set(visible.map((m) => m.id));
  const hours = (id) => day.hours.filter((h) => h.member_id === id).map((h) => [h.start_min, h.end_min]);
  const all = day.hours.filter((h) => ids.has(h.member_id));
  const open = all.length ? Math.min(...all.map((h) => h.start_min)) : 9 * 60;
  const close = all.length ? Math.max(...all.map((h) => h.end_min)) : 19 * 60;
  const entries = day.entries.filter((e) => ids.has(e.member_id));
  const startMin = Math.max(0, Math.min(open, ...entries.map((e) => local(e.starts_at))) - 0);
  const endMin = Math.min(1440, Math.max(close, ...entries.map((e) => local(e.ends_at))));
  const nowParts = T.localParts(Date.now(), day.tz);
  return {
    date, today: nowParts.date, now_min: nowParts.minute, tz: day.tz, weekday: day.weekday,
    grid: { start: Math.floor(startMin / 60) * 60, end: Math.min(1440, Math.ceil(endMin / 60) * 60) },
    role: a.role, me: a.memberId, can_manage: can.manage(a), test_mode: S.isTestMode(),
    services: day.services.map((s) => ({ id: s.id, name: s.name, duration: s.duration_minutes || 30, price_cents: s.price_cents, price_type: s.price_type })),
    members: visible.map((m) => ({ id: m.id, name: m.name, role: m.schedule_role === 'manager' ? 'manager' : 'staff', online_booking: Boolean(m.online_booking),
      hours: hours(m.id), breaks: day.breaks.filter((b) => b.member_id === m.id).map((b) => ({ start: b.start_min, end: b.end_min, label: b.label })),
      services: day.memberServices[m.id] || [] })),
    entries: entries.map((e) => ({ id: e.id, member_id: e.member_id, kind: e.kind, start: local(e.starts_at), end: local(e.ends_at), service_id: e.service_id, service_name: e.service_name,
      price_cents: e.price_cents, customer_name: e.customer_name, customer_phone: e.customer_phone, customer_email: e.customer_email, notes: e.notes, block_reason: e.block_reason,
      source: e.source, is_test: Boolean(e.is_test), version: e.version })),
  };
}

// Small per-address limiter for the public booking form (in-memory per instance; the database constraint is the real guard).
const hits = new Map();
function tooMany(req) {
  // On Vercel every request reaches the function from the platform's proxy, so the socket address is shared by all
  // customers; Vercel's edge sets x-real-ip / x-vercel-forwarded-for itself. Elsewhere, trust x-forwarded-for only when told to.
  const h = req.headers || {};
  const ip = process.env.VERCEL ? String(h['x-vercel-forwarded-for'] || h['x-real-ip'] || h['x-forwarded-for'] || '').split(',')[0].trim()
    : process.env.TRUST_PROXY === '1' ? String(h['x-forwarded-for'] || '').split(',')[0].trim() : String(req.socket?.remoteAddress || '');
  const now = Date.now(); const b = hits.get(ip) || { n: 0, at: now };
  if (now - b.at > 10 * 60000) { b.n = 0; b.at = now; }
  b.n += 1; hits.set(ip, b);
  if (hits.size > 5000) hits.clear();
  return b.n > 12;
}

module.exports = function (router) {
  // ---- shop calendar ---------------------------------------------------------------------------------------
  router.get('/dashboard/schedule', async (ctx) => {
    if (!ctx.currentUser) return redirect(ctx.res, '/login?next=' + encodeURIComponent(ctx.req.url));
    if (!ctx.query.shop) {
      const list = calendarsFor(ctx.currentUser);
      if (list.length === 1) return redirect(ctx.res, '/dashboard/schedule?shop=' + list[0].id);
      return page(ctx, 'Schedule', V.chooser(list));
    }
    const a = access(ctx, ctx.query.shop); if (!a) return;
    const date = pickDate(ctx.query.date, T.shopZone(a.shop));
    const content = V.calendar({ shop: a.shop, access: a, day: dayView(a, date), csrf: ctx.session?.csrf_token || '', member: ctx.query.member });
    if (a.role === 'owner') return send(ctx.res, V.inConsole({ ctx, shop: a.shop, title: 'Calendar', content }));
    return page(ctx, 'Schedule', content);
  });

  router.get('/dashboard/schedule/day', async (ctx) => {
    const a = access(ctx, ctx.query.shop, { asJson: true }); if (!a) return;
    try { json(ctx.res, 200, dayView(a, pickDate(ctx.query.date, T.shopZone(a.shop)))); } catch (err) { fail(ctx.res, err); }
  });

  router.post('/dashboard/schedule/entries', async (ctx) => {
    const a = access(ctx, ctx.body.shop, { asJson: true, need: 'manage' }); if (!a) return;
    try { json(ctx.res, 201, { entry: S.create(a.shop, ctx.body, { userId: ctx.currentUser.id }) }); } catch (err) { fail(ctx.res, err); }
  });

  router.post('/dashboard/schedule/entries/:id/cancel', async (ctx) => {
    const a = access(ctx, ctx.body.shop, { asJson: true, need: 'manage' }); if (!a) return;
    try { json(ctx.res, 200, S.cancel(a.shop, Number(ctx.params.id), { userId: ctx.currentUser.id })); } catch (err) { fail(ctx.res, err); }
  });

  router.post('/dashboard/schedule/entries/:id', async (ctx) => {
    const a = access(ctx, ctx.body.shop, { asJson: true, need: 'manage' }); if (!a) return;
    try { json(ctx.res, 200, { entry: S.update(a.shop, Number(ctx.params.id), ctx.body, { userId: ctx.currentUser.id }) }); } catch (err) { fail(ctx.res, err); }
  });

  // ---- staff hours, breaks, services, roles ------------------------------------------------------------------
  router.get('/dashboard/schedule/staff', async (ctx) => {
    const a = access(ctx, ctx.query.shop, { need: 'manage' }); if (!a) return;
    const content = V.staff({ shop: a.shop, access: a, members: S.members(a.shop.id), services: S.services(a.shop.id), weekly: S.weekly(a.shop.id), offered: S.memberServices(a.shop.id),
      csrf: ctx.session?.csrf_token || '', flash: ctx.query.saved ? { type: 'success', message: 'Saved.' } : ctx.query.error ? { type: 'error', message: String(ctx.query.error).slice(0, 200) } : null, open: ctx.query.member });
    if (a.role === 'owner') return send(ctx.res, V.inConsole({ ctx, shop: a.shop, title: 'Staff schedules', content }));
    return page(ctx, 'Staff schedules', content);
  });

  router.post('/dashboard/schedule/staff/:member', async (ctx) => {
    const a = access(ctx, ctx.body.shop, { need: 'manage' }); if (!a) return;
    const back = `/dashboard/schedule/staff?shop=${a.shop.id}&member=${Number(ctx.params.member)}`;
    const b = ctx.body;
    const days = [0, 1, 2, 3, 4, 5, 6].map((w) => ({ weekday: w, off: b[`off_${w}`] === '1' || !b[`start_${w}`], start: b[`start_${w}`], end: b[`end_${w}`], break_start: b[`break_start_${w}`], break_end: b[`break_end_${w}`] }));
    const services = Object.keys(b).filter((k) => /^service_\d+$/.test(k) && b[k] === '1').map((k) => Number(k.slice(8)));
    try {
      S.saveStaff(a.shop, ctx.params.member, { online_booking: b.online_booking === '1', role: b.role, days, services }, { canSetRole: can.setRoles(a) });
      redirect(ctx.res, back + '&saved=1#member-' + Number(ctx.params.member));
    } catch (err) {
      if (!(err instanceof S.SchedulerError)) console.error('scheduler staff', err);
      redirect(ctx.res, back + '&error=' + encodeURIComponent(err instanceof S.SchedulerError ? err.message : 'Could not save. Nothing was changed.') + '#member-' + Number(ctx.params.member));
    }
  });

  // ---- customer booking --------------------------------------------------------------------------------------
  const bookable = (ctx) => {
    const id = Number(ctx.params.id);
    if (!Number.isInteger(id) || !S.enabledFor(id)) return null;
    const shop = S.shop(id);
    return shop && shop.claim_status === 'claimed' ? shop : null;
  };

  router.get('/shop/:id/appointments', async (ctx) => {
    const shop = bookable(ctx);
    if (!shop) return page(ctx, 'Booking', V.message('Online booking', 'Online booking on Tovara is not available for this business yet.'), 404);
    const tz = T.shopZone(shop);
    const date = pickDate(ctx.query.date, tz);
    const services = S.services(shop.id), members = S.members(shop.id), offered = S.memberServices(shop.id);
    send(ctx.res, layout({ title: `Book · ${shop.name}`, robots: 'noindex,follow', currentUser: ctx.currentUser, session: ctx.session,
      body: V.booking({ shop, tz, today: T.today(tz), date, services, members, offered, csrf: ctx.session?.csrf_token || '', query: ctx.query, testMode: S.isTestMode() }) }));
  });

  router.get('/shop/:id/appointments/times', async (ctx) => {
    const shop = bookable(ctx); if (!shop) return json(ctx.res, 404, { error: 'Online booking is not available.' });
    const tz = T.shopZone(shop);
    const date = pickDate(ctx.query.date, tz);
    if (date < T.today(tz) || date > T.addDays(T.today(tz), 90)) return json(ctx.res, 200, { date, slots: [] });
    try {
      const r = S.openTimes(shop, date, ctx.query.service, ctx.query.member ? Number(ctx.query.member) : null);
      json(ctx.res, 200, { date, slots: r.slots.map((s) => ({ time: s.time, label: s.label, member_id: s.member_id })) });
    } catch (err) { fail(ctx.res, err); }
  });

  router.post('/shop/:id/appointments', async (ctx) => {
    const shop = bookable(ctx);
    if (!shop) return page(ctx, 'Booking', V.message('Online booking', 'Online booking on Tovara is not available for this business yet.'), 404);
    const b = ctx.body;
    const again = (msg) => redirect(ctx.res, `/shop/${shop.id}/appointments?service=${encodeURIComponent(b.service_id || '')}&member=${encodeURIComponent(b.choice || '')}&date=${encodeURIComponent(b.date || '')}&error=${encodeURIComponent(msg)}`);
    if (tooMany(ctx.req)) return again('Too many booking attempts. Please wait a few minutes.');
    if (String(b.website || '')) return again('Please try again.'); // honeypot
    try {
      const made = S.create(shop, { kind: 'appointment', member_id: b.member_id, date: b.date, start: b.start, service_id: b.service_id, customer_name: b.customer_name,
        customer_phone: b.customer_phone, customer_email: b.customer_email, notes: b.notes }, { online: true, customerUserId: ctx.currentUser ? ctx.currentUser.id : null });
      send(ctx.res, layout({ title: `Booked · ${shop.name}`, robots: 'noindex,nofollow', currentUser: ctx.currentUser, session: ctx.session, body: V.booked({ shop, tz: T.shopZone(shop), made, testMode: S.isTestMode() }) }));
    } catch (err) {
      if (!(err instanceof S.SchedulerError)) console.error('scheduler booking', err);
      again(err instanceof S.SchedulerError ? err.message : 'Something went wrong. Nothing was booked.');
    }
  });
};

module.exports.dayView = dayView;
