'use strict';
// Owner dashboard, guided setup and media/services/team management for claimed business pages, plus the
// professional side of free team invitations. Every write is scoped to "this user owns this claimed shop" in
// the SQL itself, not only in a pre-check. Business pages are free: nothing here touches billing.
const db = require('../db');
const { layout } = require('../lib/layout');
const { send, redirect, flashFromQuery } = require('../lib/http');
const { escapeHtml: e } = require('../lib/util');
const { SHOP_CATEGORY_LABELS } = require('../lib/shop-categories');
const P = require('../lib/shop-profile');
const View = require('../lib/shop-dashboard-view');
const WorkplacesView = require('../lib/workplaces-view');
const ShopAnalytics = require('../lib/shop-analytics');

const sponsorshipEnabled = () => process.env.BUSINESS_TEAMS_ENABLED === '1';
// Optional paid sponsorship (lib/business-team.js) only exists when its flag is on; loaded lazily so the free
// affiliation never depends on billing code.
function sponsorshipFor(pro) {
  if (!pro || !sponsorshipEnabled()) return null;
  try { return require('../lib/business-team').membership(pro.id) || null; } catch (_) { return null; }
}
const OWNER_SCOPE = "id = ? AND owner_user_id = ? AND claim_status = 'claimed'";

const approval = require('../lib/shop-approval');
function sendJson(res, status, body) { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); res.end(JSON.stringify(body)); }
function owner(ctx, { json = false } = {}) {
  if (!ctx.currentUser) {
    if (json) sendJson(ctx.res, 401, { ok: false, error: 'Sign in again to continue.' });
    else redirect(ctx.res, '/login?next=' + encodeURIComponent(ctx.req?.url || '/dashboard/shop'));
    return null;
  }
  const { shop, shops } = P.ownedShop(ctx.currentUser.id, ctx.body?.shop ?? ctx.query?.shop);
  if (!shop) {
    if (json) sendJson(ctx.res, 403, { ok: false, error: 'You do not manage this business.' });
    else send(ctx.res, layout({ title: 'Business dashboard', currentUser: ctx.currentUser, session: ctx.session, body: '<section class="section container" style="max-width:720px"><div class="panel"><h1>Business dashboard</h1><p>No claimed business is connected to this account yet. Find your business and claim its free page.</p><a class="btn" href="/search?type=businesses">Find your business</a></div></section>' }), 403);
    return null;
  }
  // A submitted shop id that this user does not own is refused outright, never silently swapped.
  const asked = ctx.body?.shop ?? ctx.query?.shop;
  if (asked != null && asked !== '' && Number(asked) !== Number(shop.id)) {
    if (json) sendJson(ctx.res, 403, { ok: false, error: 'You do not manage this business.' });
    else send(ctx.res, layout({ title: 'Not allowed', currentUser: ctx.currentUser, session: ctx.session, body: '<section class="section container"><div class="panel"><h1>Not allowed</h1><p>You do not manage this business.</p><a class="btn" href="/dashboard/shop">Back to My Business</a></div></section>' }), 403);
    return null;
  }
  return { shop: normalize(shop), shops };
}
// Invitations and job posts put the business's name in front of other people, so they wait for approval too.
function approvedOwner(ctx, tab) {
  const o = owner(ctx); if (!o) return null;
  if (approval.isApproved(o.shop)) return o;
  back(ctx, o.shop, 'tab=' + tab, 'You can do this once Tovara approves your business page.', 'error');
  return null;
}
function normalize(shop) {
  const j = (v, d) => { if (v == null) return d; if (typeof v === 'string') { try { return JSON.parse(v); } catch { return d; } } return v; };
  return { ...shop, hours: j(shop.hours, {}), social_links: j(shop.social_links, {}), specialties: j(shop.specialties, []), amenities: j(shop.amenities, []) };
}
const back = (ctx, shop, where, message, type = 'success') =>
  redirect(ctx.res, `/dashboard/shop?shop=${Number(shop.id)}&${where}&${type}=${encodeURIComponent(message)}`);
const where = (ctx, fallback) => (/^\/dashboard\/shop\?shop=\d+&(step=[1-6]|tab=[a-z]+)$/.test(String(ctx.body?.next || '')) ? String(ctx.body.next).split('&').slice(1).join('&') : fallback);
const origin = () => require('../lib/site-url').appOrigin();

function dashboardData(ctx, shop, extra = {}) {
  const profile = P.loadProfile(shop.id, { fresh: true, includeHidden: true });
  const team = P.teamForOwner(shop.id);
  const pendingInvites = team.filter((m) => m.status === 'pending').length;
  const shownTeam = profile.team.filter((m) => m.show_on_page !== false).length;
  const completion = P.completion(shop, { services: profile.services.length, pricedServices: profile.services.filter((s) => s.price_cents != null).length,
    photos: profile.photos.length, team: shownTeam, pendingInvites });
  const suggestedStep = (completion.next[0] && completion.next[0].step) || 6;
  const user = ctx.currentUser || {};
  // The owner's own professional profile, for the business ↔ personal workspace switch (never its analytics).
  let pro = null;
  try { pro = db.prepare('SELECT id, business_name, profile_photo_url FROM pro_profiles WHERE user_id = ? ORDER BY id LIMIT 1').get(user.id) || null; } catch (_) { pro = null; }
  return { csrf: ctx.session?.csrf_token || '', profile, team, pendingInvites, completion, suggestedStep, sponsorship: sponsorshipEnabled(), inviteLinks: [],
    user: { email: user.email, name: user.name, role: user.role }, pro,
    analytics: ShopAnalytics.summary(shop.id), saves: P.shopSaveCount(shop.id), activity: activityFor(shop, profile, team),
    // Hiring (Business Pro) and Merch Studio are not released yet; their sections say so instead of linking nowhere.
    flags: { hiring: false, merch: false }, ...extra };
}

// Real, dated events only: claim approval, publishing, edits, photos, services and team changes.
function activityFor(shop, profile, team) {
  const out = [];
  const push = (at, iconName, text) => { if (at && Number.isFinite(new Date(at).getTime())) out.push({ at, icon: iconName, text }); };
  try {
    const claim = db.prepare("SELECT reviewed_at FROM shop_claims WHERE shop_id = ? AND status = 'approved' ORDER BY reviewed_at DESC NULLS LAST LIMIT 1").get(shop.id);
    push(claim && claim.reviewed_at, 'verified', 'Ownership verified by Tovara');
  } catch (_) { /* claims table unavailable: skip */ }
  push(shop.profile_published_at, 'eye', 'Page published');
  push(shop.profile_updated_at, 'pencil', 'Business details updated');
  const recent = (list) => list.slice().sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  const photos = recent(profile.photos || []);
  if (photos.length) push(photos[0].created_at, 'image', photos.length === 1 ? '1 photo in your gallery' : `Photo added · ${photos.length} in your gallery`);
  for (const s of recent(profile.services || []).slice(0, 3)) push(s.created_at, 'scissors', `Service added: ${s.name}`);
  for (const m of team) {
    const who = m.business_name || m.email;
    if (m.status === 'accepted') push(m.accepted_at, 'users', `${who} joined your team`);
    else if (m.status === 'pending') push(m.last_sent_at || m.invited_at, 'mail', `Invitation sent to ${m.email}`);
    else if (m.status === 'requested') push(m.invited_at, 'users', `${who} asked to join your team`);
    else if (m.status === 'left') push(m.ended_at, 'users', `${who} left your team`);
    else if (m.status === 'removed') push(m.ended_at, 'users', `${who} was removed from your page`);
  }
  return out.sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, 12);
}
// Reviews of the professionals on this business's team (Tovara has no business-page reviews). Two bounded
// queries; customers are shown by first name only.
function teamReviews(team) {
  const ids = team.filter((m) => m.status === 'accepted').map((m) => Number(m.pro_id)).filter(Number.isInteger);
  if (!ids.length) return { ok: true, rows: [], summary: [] };
  try {
    const list = ids.join(',');
    const rows = db.prepare(P.FRESH + `SELECT r.rating, r.comment, r.created_at, p.business_name AS pro_name, split_part(trim(COALESCE(u.name, '')), ' ', 1) AS first_name
      FROM reviews r JOIN pro_profiles p ON p.id = r.pro_id LEFT JOIN users u ON u.id = r.customer_id
      WHERE r.pro_id = ANY(string_to_array(?, ',')::bigint[]) ORDER BY r.created_at DESC LIMIT 20`).all(list);
    const summary = db.prepare(P.FRESH + `SELECT pro_id, COUNT(*)::int AS n, AVG(rating)::float AS avg FROM reviews WHERE pro_id = ANY(string_to_array(?, ',')::bigint[]) GROUP BY pro_id`).all(list);
    return { ok: true, rows, summary };
  } catch (err) {
    console.error('[my-business] reviews unavailable', String(err && err.code || err && err.name || 'Error'));
    return { ok: false, rows: [], summary: [] };
  }
}

// Recruiting section data for one business (already owner-checked). Every query is scoped to shop.id.
function recruitingData(shop, q) {
  const R = require('../lib/recruiting');
  try {
    if (q.new) return { view: 'new' };
    if (q.edit) { const post = R.postForShop(shop.id, q.edit); return post ? { view: 'edit', post } : { view: 'list', ...recruitingList(R, shop, {}) }; }
    if (q.app) {
      const app = R.applicationForShop(shop.id, q.app);
      if (app) { if (app.owner_unread) R.markRead(app.id, 'shop'); return { view: 'app', app, messages: R.messagesFor(app.id) }; }
    }
    return { view: 'list', ...recruitingList(R, shop, q) };
  } catch (err) {
    console.error('[my-business] recruiting unavailable', String(err && err.code || err && err.name || 'Error'));
    return { unavailable: true };
  }
}
function recruitingList(R, shop, q) {
  const filterPost = Number(q.post) || null;
  const filterStatus = R.STATUSES.includes(q.status) ? q.status : '';
  return { posts: R.postsForShop(shop.id), counts: R.statusCounts(shop.id), apps: R.applicationsForShop(shop.id, { postId: filterPost, status: filterStatus }), filterPost, filterStatus };
}

// Same check as lib/admin.js hasAdminAccess (live grant + live session), used only to show the Admin console
// link in the account menu. Failure hides the link; it never grants anything.
function isAdmin(ctx) {
  if (!ctx.currentUser || !ctx.session?.token) return false;
  try {
    return Boolean(db.prepare(`WITH admin_access AS (SELECT a.user_id FROM public.admin_accounts a JOIN public.sessions s ON s.user_id = a.user_id
      WHERE a.user_id = ? AND s.token = ? AND s.expires_at > CURRENT_TIMESTAMP) SELECT user_id FROM admin_access`).get(ctx.currentUser.id, ctx.session.token));
  } catch (_) { return false; }
}

function render(ctx, shop, shops, { tab, step, flash, status = 200, extra } = {}) {
  const t = View.TABS.some(([id]) => id === tab) ? tab : 'overview';
  const s = Number(step) >= 1 && Number(step) <= 6 ? Number(step) : null;
  const data = dashboardData(ctx, shop, extra);
  if (t === 'reviews' && !s) data.reviews = teamReviews(data.team);
  if (t === 'recruiting' && !s) data.recruiting = recruitingData(shop, ctx.query || {});
  try { data.newApplicants = Number((db.prepare(P.FRESH + "SELECT COUNT(*)::int AS n FROM job_applications WHERE shop_id = ? AND owner_unread AND withdrawn_at IS NULL").get(shop.id) || {}).n) || 0; } catch (_) { data.newApplicants = 0; }
  if (t === 'analytics' && !s) {
    const ids = data.team.filter((m) => m.status === 'accepted').map((m) => m.pro_id);
    data.businessAnalytics = require('../lib/business-analytics').report(shop.id, ids, Number(ctx.query?.range) || 30);
    data.memberProfiles = P.memberProfiles(ids);
  }
  if (t === 'team' && !s) {
    const ids = data.team.filter((m) => m.status === 'accepted').map((m) => m.pro_id);
    data.memberProfiles = P.memberProfiles(ids);
    data.listed = P.listedAtBusiness(shop, data.team.map((m) => m.pro_id).filter(Boolean));
  }
  if (t === 'ai' && !s) {
    const AIB = require('../lib/business-ai');
    data.ai = { mode: AIB.mode(), drafts: [], allowance: null }; data.query = { draft: ctx.query?.draft };
    try { data.ai.drafts = AIB.drafts(shop.id); if (data.ai.mode !== 'off') data.ai.allowance = AIB.allowance(shop.id); } catch (_) { data.ai.unavailable = true; }
  }
  data.admin = isAdmin(ctx);
  const html = View.page({ shop, shops, tab: t, step: s, data, flash: flash || flashFromQuery(ctx.query) });
  send(ctx.res, html, status);
}

// ---- profile fields --------------------------------------------------------------------------------------------
const SECTIONS = {
  setup1: ['name', 'tagline', 'categories', 'location', 'hours'],
  about: ['about'],
  profile: ['name', 'tagline', 'categories', 'about'],
  settings: ['location', 'hours', 'social'],
};
function readProfile(body, parts) {
  const set = {}; let categories = null;
  if (parts.includes('name')) {
    set.name = P.clean(body.name, 160);
    if (set.name.length < 2) throw new P.InputError('Enter your business name.');
  }
  if (parts.includes('tagline')) set.tagline = P.clean(body.tagline, 120);
  if (parts.includes('categories')) {
    categories = Object.keys(SHOP_CATEGORY_LABELS).filter((c) => body['category_' + c] === '1' || body['category_' + c] === 'on');
    if (!categories.length) throw new P.InputError('Choose at least one service you offer.');
  }
  if (parts.includes('about')) {
    set.description = P.cleanBlock(body.description, 3000);
    set.specialties = JSON.stringify(P.parseSpecialties(body.specialties));
    set.amenities = JSON.stringify(P.AMENITIES.filter((a, i) => body['amenity_' + i] === '1' || body['amenity_' + i] === 'on'));
  }
  if (parts.includes('location')) {
    set.street_address = P.clean(body.street_address, 200);
    set.suite = P.clean(body.suite, 80);
    set.neighborhood = P.clean(body.neighborhood, 80);
    set.city = P.clean(body.city, 100).toLowerCase().replace(/\b\w/g, (x) => x.toUpperCase());
    set.state = P.clean(body.state, 2).toUpperCase();
    set.zip_code = P.clean(body.zip_code, 10);
    set.phone = P.clean(body.phone, 40);
    if (!set.city) throw new P.InputError('Enter your city.');
    if (!/^[A-Z]{2}$/.test(set.state)) throw new P.InputError('Enter your two-letter state, like CO.');
    if (set.zip_code && !/^\d{5}(-\d{4})?$/.test(set.zip_code)) throw new P.InputError('Enter a 5-digit ZIP code.');
    if (set.phone && set.phone.replace(/\D/g, '').length < 10) throw new P.InputError('Enter a phone number with area code.');
    const website = P.safeUrl(body.website_url), booking = P.safeUrl(body.booking_url);
    if (website === null) throw new P.InputError('Enter a valid website address, like yourbusiness.com.');
    if (booking === null) throw new P.InputError('Enter a valid booking link starting with https://.');
    set.website_url = website; set.booking_url = booking;
  }
  if (parts.includes('hours')) set.hours = JSON.stringify(P.parseHours(body));
  if (parts.includes('social')) set.social_links = JSON.stringify(P.parseSocial(body));
  return { set, categories };
}
function saveProfile(shop, userId, { set, categories }) {
  const cols = Object.keys(set);
  const jsonCols = new Set(['hours', 'social_links', 'specialties', 'amenities']);
  const sql = `UPDATE shops SET ${cols.map((c) => `${c} = ?${jsonCols.has(c) ? '::jsonb' : ''}`).join(', ')}, profile_updated_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE ${OWNER_SCOPE} RETURNING id`;
  const row = db.prepare(sql).get(...cols.map((c) => set[c]), shop.id, userId);
  if (!row) throw new P.InputError('You do not manage this business.');
  if (categories) {
    // The database layer serializes array parameters, so lists travel as comma-separated strings.
    const list = categories.join(',');
    db.prepare("DELETE FROM shop_categories WHERE shop_id = ? AND category <> ALL(string_to_array(?, ',')) AND EXISTS (SELECT 1 FROM shops WHERE " + OWNER_SCOPE + ')').run(shop.id, list, shop.id, userId);
    db.prepare("INSERT INTO shop_categories (shop_id, category, source) SELECT ?, c, 'owner' FROM unnest(string_to_array(?, ',')) AS c WHERE EXISTS (SELECT 1 FROM shops WHERE " + OWNER_SCOPE + ') ON CONFLICT DO NOTHING').run(shop.id, list, shop.id, userId);
  }
}

// Reorders one row up or down by rewriting a bounded list's sort_order in a single statement.
function move(table, shopId, id, dir) {
  const rows = db.prepare(P.FRESH + `SELECT id FROM ${table} WHERE shop_id = ? ORDER BY sort_order, id`).all(shopId).map((r) => Number(r.id));
  const i = rows.indexOf(Number(id)), j = dir === 'up' ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= rows.length) return;
  [rows[i], rows[j]] = [rows[j], rows[i]];
  db.prepare(`UPDATE ${table} t SET sort_order = x.ord - 1 FROM unnest(string_to_array(?, ',')::bigint[]) WITH ORDINALITY AS x(id, ord) WHERE t.id = x.id AND t.shop_id = ?`).run(rows.join(','), shopId);
}

module.exports = function (router) {
  router.get('/dashboard/shop', async (ctx) => {
    if (sponsorshipEnabled() && ['basics', 'profile'].includes(ctx.query?.setup)) {
      const o = owner(ctx); if (!o) return;
      const { setupView } = require('../lib/business-setup-view');
      return send(ctx.res, layout({ title: 'Business setup', currentUser: ctx.currentUser, session: ctx.session, flash: flashFromQuery(ctx.query), body: setupView(o.shop, ctx, ctx.query.setup) }));
    }
    const o = owner(ctx); if (!o) return;
    render(ctx, o.shop, o.shops, { tab: ctx.query?.tab, step: ctx.query?.step });
  });

  // ---- AI Business Assistant: drafts only; nothing changes until the owner applies it ----
  router.post('/dashboard/shop/ai/run', async (ctx) => {
    const o = owner(ctx); if (!o) return;
    const AIB = require('../lib/business-ai');
    const kind = String(ctx.body.kind || '');
    try {
      const context = dashboardData(ctx, o.shop);
      const r = await AIB.run({ shop: o.shop, userId: ctx.currentUser.id, kind, input: { topic: ctx.body.topic }, context });
      return back(ctx, o.shop, `tab=ai&draft=${Number(r.id)}`, r.flagged.length ? 'Draft ready. Some numbers in it aren’t in your records, so check them before using it.' : 'Draft ready. Review it below; nothing has changed on your page.');
    } catch (err) {
      if (err instanceof AIB.InputError) return back(ctx, o.shop, 'tab=ai', err.message, 'error');
      console.error('[business-ai] run failed', String(err && err.code || err && err.name || 'Error'));
      return back(ctx, o.shop, 'tab=ai', 'The assistant couldn’t answer just now. Nothing was changed.', 'error');
    }
  });
  router.post('/dashboard/shop/ai/drafts/:id/apply', async (ctx) => {
    const o = owner(ctx); if (!o) return;
    const AIB = require('../lib/business-ai');
    try { AIB.applyDescription(o.shop, ctx.currentUser.id, ctx.params.id, ctx.body.description); return back(ctx, o.shop, 'tab=ai', 'Description updated on your business page.'); }
    catch (err) { if (err instanceof AIB.InputError) return back(ctx, o.shop, 'tab=ai', err.message, 'error'); throw err; }
  });
  router.post('/dashboard/shop/ai/drafts/:id/dismiss', async (ctx) => {
    const o = owner(ctx); if (!o) return;
    const ok = require('../lib/business-ai').dismiss(o.shop.id, ctx.params.id);
    return back(ctx, o.shop, 'tab=ai', ok ? 'Draft dismissed.' : 'That draft was already used or dismissed.', ok ? 'success' : 'error');
  });

  router.post('/dashboard/shop/profile', async (ctx) => {
    const o = owner(ctx); if (!o) return;
    const parts = SECTIONS[ctx.body.section];
    if (!parts) return back(ctx, o.shop, 'tab=overview', 'Unknown form.', 'error');
    try {
      saveProfile(o.shop, ctx.currentUser.id, readProfile(ctx.body, parts));
      return back(ctx, o.shop, where(ctx, ctx.body.section === 'settings' ? 'tab=settings' : ctx.body.section === 'about' ? 'step=3' : ctx.body.section === 'setup1' ? 'step=2' : 'tab=profile'), 'Saved.');
    } catch (err) {
      if (!(err instanceof P.InputError)) throw err;
      // Re-render with what the owner typed so nothing is lost.
      const typed = { ...o.shop, ...Object.fromEntries(Object.entries(ctx.body).filter(([k]) => !k.startsWith('_') && k !== 'shop')) };
      try { typed.hours = P.parseHours(ctx.body); } catch { typed.hours = o.shop.hours; }
      typed.specialties = P.parseSpecialties(ctx.body.specialties ?? (o.shop.specialties || []).join(','));
      const stepMatch = /step=(\d)/.exec(String(ctx.body.next || ''));
      const step = ctx.body.section === 'setup1' ? 1 : ctx.body.section === 'about' && stepMatch ? 2 : null;
      return render(ctx, typed, o.shops, { tab: ctx.body.section === 'settings' ? 'settings' : 'profile', step, flash: { type: 'error', message: err.message }, status: 422 });
    }
  });

  router.post('/dashboard/shop/media', async (ctx) => {
    const o = owner(ctx, { json: true }); if (!o) return;
    const reply = (status, body) => sendJson(ctx.res, status, body);
    const purpose = ['logo', 'cover', 'photo'].includes(ctx.body.purpose) ? ctx.body.purpose : null;
    if (!purpose) return reply(400, { ok: false, error: 'Unknown upload.' });
    let image;
    try { image = P.decodeImage(ctx.body.image_data); } catch (err) { return reply(422, { ok: false, error: err.message }); }
    if (purpose === 'photo') {
      const n = Number(db.prepare(P.FRESH + 'SELECT count(*) AS n FROM shop_photos WHERE shop_id = ?').get(o.shop.id).n);
      if (n >= P.MAX_PHOTOS) return reply(422, { ok: false, error: `You can show up to ${P.MAX_PHOTOS} photos. Remove one to add another.` });
    }
    let url;
    try { url = await P.uploadShopImage(o.shop.id, purpose, image); } catch (err) { return reply(err instanceof P.InputError ? 503 : 502, { ok: false, error: err instanceof P.InputError ? err.message : 'Upload failed. Please try again.' }); }
    const dim = (x) => (Number.isInteger(Number(x)) && Number(x) > 0 && Number(x) < 20000 ? Number(x) : null);
    if (purpose === 'photo') {
      const kind = P.PHOTO_KINDS[ctx.body.kind] ? ctx.body.kind : 'other';
      const row = db.prepare(`INSERT INTO shop_photos (shop_id, image_url, caption, kind, width, height, sort_order, uploaded_by)
        SELECT s.id, ?, ?, ?, ?, ?, COALESCE((SELECT max(sort_order) + 1 FROM shop_photos WHERE shop_id = s.id), 0), ? FROM shops s WHERE ${OWNER_SCOPE.replace(/(\w+) =/g, 's.$1 =')} RETURNING id`)
        .get(url, P.clean(ctx.body.caption, 140), kind, dim(ctx.body.width), dim(ctx.body.height), ctx.currentUser.id, o.shop.id, ctx.currentUser.id);
      if (!row) { await P.deleteShopImage(o.shop.id, url); return reply(403, { ok: false, error: 'You do not manage this business.' }); }
      return reply(200, { ok: true, id: row.id, url });
    }
    const column = purpose === 'logo' ? 'logo_url' : 'cover_url';
    const row = db.prepare(`UPDATE shops SET ${column} = ?, ${purpose === 'cover' ? 'cover_position = 50, ' : ''}profile_updated_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE ${OWNER_SCOPE} RETURNING id`).get(url, o.shop.id, ctx.currentUser.id);
    if (!row) { await P.deleteShopImage(o.shop.id, url); return reply(403, { ok: false, error: 'You do not manage this business.' }); }
    await P.deleteShopImage(o.shop.id, o.shop[column]);
    return reply(200, { ok: true, url });
  });

  router.post('/dashboard/shop/media/remove', async (ctx) => {
    const o = owner(ctx); if (!o) return;
    const column = ctx.body.purpose === 'logo' ? 'logo_url' : ctx.body.purpose === 'cover' ? 'cover_url' : null;
    if (!column) return back(ctx, o.shop, 'tab=profile', 'Unknown image.', 'error');
    db.prepare(`UPDATE shops SET ${column} = '', profile_updated_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE ${OWNER_SCOPE}`).run(o.shop.id, ctx.currentUser.id);
    await P.deleteShopImage(o.shop.id, o.shop[column]);
    back(ctx, o.shop, where(ctx, 'tab=profile'), column === 'logo_url' ? 'Logo removed.' : 'Cover photo removed.');
  });

  router.post('/dashboard/shop/cover-position', async (ctx) => {
    const o = owner(ctx); if (!o) return;
    const pos = Math.max(0, Math.min(100, Math.round(Number(ctx.body.cover_position))));
    if (!Number.isFinite(pos)) return back(ctx, o.shop, 'tab=profile', 'Choose a position.', 'error');
    db.prepare(`UPDATE shops SET cover_position = ?, profile_updated_at = CURRENT_TIMESTAMP WHERE ${OWNER_SCOPE}`).run(pos, o.shop.id, ctx.currentUser.id);
    back(ctx, o.shop, where(ctx, 'tab=profile'), 'Cover position saved.');
  });

  // Photos: caption/type, delete, reorder. All scoped by shop_id of a shop this user owns.
  // Drag-and-drop order (JSON from the photo manager; a plain form post also works). Registered before /photos/:id.
  router.post('/dashboard/shop/photos/order', async (ctx) => {
    const o = owner(ctx, { json: /application\/json/.test(String(ctx.req?.headers?.accept || '')) }); if (!o) return;
    const json = /application\/json/.test(String(ctx.req?.headers?.accept || ''));
    try {
      const ids = Array.isArray(ctx.body.ids) ? ctx.body.ids : String(ctx.body.ids || '').split(',').filter(Boolean);
      P.setPhotoOrder(o.shop.id, ids);
      if (json) return sendJson(ctx.res, 200, { ok: true });
      back(ctx, o.shop, 'tab=photos', 'Order updated.');
    } catch (err) {
      if (!(err instanceof P.InputError)) throw err;
      if (json) return sendJson(ctx.res, 409, { ok: false, error: err.message });
      back(ctx, o.shop, 'tab=photos', err.message, 'error');
    }
  });
  router.post('/dashboard/shop/photos/:id/cover', async (ctx) => {
    const o = owner(ctx); if (!o) return;
    const row = P.setCoverFromPhoto(o.shop.id, ctx.currentUser.id, ctx.params.id);
    back(ctx, o.shop, where(ctx, 'tab=photos'), row ? 'Cover photo updated.' : 'Photo not found.', row ? 'success' : 'error');
  });
  router.post('/dashboard/shop/photos/:id', async (ctx) => {
    const o = owner(ctx); if (!o) return;
    const kind = P.PHOTO_KINDS[ctx.body.kind] ? ctx.body.kind : 'other';
    const row = db.prepare('UPDATE shop_photos SET caption = ?, kind = ? WHERE id = ? AND shop_id = ? RETURNING id').get(P.clean(ctx.body.caption, 140), kind, Number(ctx.params.id), o.shop.id);
    back(ctx, o.shop, 'tab=photos', row ? 'Photo updated.' : 'Photo not found.', row ? 'success' : 'error');
  });
  router.post('/dashboard/shop/photos/:id/delete', async (ctx) => {
    const o = owner(ctx); if (!o) return;
    const row = db.prepare('DELETE FROM shop_photos WHERE id = ? AND shop_id = ? RETURNING image_url').get(Number(ctx.params.id), o.shop.id);
    if (row) await P.deleteShopImage(o.shop.id, row.image_url);
    back(ctx, o.shop, 'tab=photos', row ? 'Photo deleted.' : 'Photo not found.', row ? 'success' : 'error');
  });
  router.post('/dashboard/shop/photos/:id/move', async (ctx) => {
    const o = owner(ctx); if (!o) return;
    move('shop_photos', o.shop.id, ctx.params.id, ctx.query?.dir === 'up' ? 'up' : 'down');
    back(ctx, o.shop, 'tab=photos', 'Order updated.');
  });

  // Services.
  router.post('/dashboard/shop/services', async (ctx) => {
    const o = owner(ctx); if (!o) return;
    try {
      const s = P.parseService(ctx.body);
      const n = Number(db.prepare(P.FRESH + 'SELECT count(*) AS n FROM shop_services WHERE shop_id = ?').get(o.shop.id).n);
      if (n >= P.MAX_SERVICES) throw new P.InputError(`You can list up to ${P.MAX_SERVICES} services.`);
      db.prepare(`INSERT INTO shop_services (shop_id, category, name, description, price_cents, price_type, duration_minutes, sort_order)
        SELECT id, ?, ?, ?, ?, ?, ?, ? FROM shops WHERE ${OWNER_SCOPE}`).run(s.category, s.name, s.description, s.price_cents, s.price_type, s.duration_minutes, n, o.shop.id, ctx.currentUser.id);
      back(ctx, o.shop, ctx.query?.step || /step=3/.test(String(ctx.req?.headers?.referer || '')) ? 'step=3' : 'tab=services', `Added ${s.name}.`);
    } catch (err) {
      if (!(err instanceof P.InputError)) throw err;
      back(ctx, o.shop, /step=3/.test(String(ctx.req?.headers?.referer || '')) ? 'step=3' : 'tab=services', err.message, 'error');
    }
  });
  router.post('/dashboard/shop/services/:id', async (ctx) => {
    const o = owner(ctx); if (!o) return;
    try {
      const s = P.parseService(ctx.body);
      const row = db.prepare(`UPDATE shop_services SET category = ?, name = ?, description = ?, price_cents = ?, price_type = ?, duration_minutes = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND shop_id = ? RETURNING id`).get(s.category, s.name, s.description, s.price_cents, s.price_type, s.duration_minutes, Number(ctx.params.id), o.shop.id);
      back(ctx, o.shop, 'tab=services', row ? 'Service updated.' : 'Service not found.', row ? 'success' : 'error');
    } catch (err) {
      if (!(err instanceof P.InputError)) throw err;
      back(ctx, o.shop, 'tab=services', err.message, 'error');
    }
  });
  router.post('/dashboard/shop/services/:id/delete', async (ctx) => {
    const o = owner(ctx); if (!o) return;
    const row = db.prepare('DELETE FROM shop_services WHERE id = ? AND shop_id = ? RETURNING name').get(Number(ctx.params.id), o.shop.id);
    back(ctx, o.shop, 'tab=services', row ? `Deleted ${row.name}.` : 'Service not found.', row ? 'success' : 'error');
  });
  router.post('/dashboard/shop/services/:id/move', async (ctx) => {
    const o = owner(ctx); if (!o) return;
    move('shop_services', o.shop.id, ctx.params.id, ctx.query?.dir === 'up' ? 'up' : 'down');
    back(ctx, o.shop, 'tab=services', 'Order updated.');
  });

  // ---- Recruiting (owner side). owner(ctx) checks the business first; every query is scoped to it. ----
  const recBack = (ctx, shop, extra, message, type = 'success') => back(ctx, shop, 'tab=recruiting' + extra, message, type);
  router.post('/dashboard/shop/jobs', async (ctx) => {
    const o = approvedOwner(ctx, 'recruiting'); if (!o) return;
    const R = require('../lib/recruiting');
    try { const row = R.createPost(o.shop.id, ctx.currentUser.id, ctx.body); recBack(ctx, o.shop, `&post=${Number(row.id)}`, ctx.body.status === 'draft' ? 'Draft saved.' : 'Opening posted. It’s now on the Tovara job board.'); }
    catch (err) { if (!(err instanceof R.InputError)) throw err; recBack(ctx, o.shop, '&new=1', err.message, 'error'); }
  });
  router.post('/dashboard/shop/jobs/:id', async (ctx) => {
    const o = approvedOwner(ctx, 'recruiting'); if (!o) return;
    const R = require('../lib/recruiting');
    try { const row = R.updatePost(o.shop.id, Number(ctx.params.id), ctx.body); recBack(ctx, o.shop, '', row ? 'Opening updated.' : 'Opening not found.', row ? 'success' : 'error'); }
    catch (err) { if (!(err instanceof R.InputError)) throw err; recBack(ctx, o.shop, `&edit=${Number(ctx.params.id)}`, err.message, 'error'); }
  });
  router.post('/dashboard/shop/jobs/:id/status', async (ctx) => {
    const o = approvedOwner(ctx, 'recruiting'); if (!o) return;
    const R = require('../lib/recruiting');
    try { const row = R.setPostStatus(o.shop.id, Number(ctx.params.id), String(ctx.body.status || '')); recBack(ctx, o.shop, '', row ? (ctx.body.status === 'closed' ? `Closed “${row.title}”. It no longer accepts applications.` : `“${row.title}” is open again.`) : 'Opening not found.', row ? 'success' : 'error'); }
    catch (err) { if (!(err instanceof R.InputError)) throw err; recBack(ctx, o.shop, '', err.message, 'error'); }
  });
  router.post('/dashboard/shop/applications/:id/status', async (ctx) => {
    const o = owner(ctx); if (!o) return;
    const R = require('../lib/recruiting');
    try { const row = R.setApplicationStatus(o.shop.id, Number(ctx.params.id), String(ctx.body.status || '')); recBack(ctx, o.shop, `&app=${Number(ctx.params.id)}`, row ? 'Status updated.' : 'Application not found.', row ? 'success' : 'error'); }
    catch (err) { if (!(err instanceof R.InputError)) throw err; recBack(ctx, o.shop, `&app=${Number(ctx.params.id)}`, err.message, 'error'); }
  });
  router.post('/dashboard/shop/applications/:id/messages', async (ctx) => {
    const o = owner(ctx); if (!o) return;
    const R = require('../lib/recruiting');
    const app = R.applicationForShop(o.shop.id, Number(ctx.params.id));
    if (!app) return recBack(ctx, o.shop, '', 'Application not found.', 'error');
    try {
      R.sendMessage({ application: app, userId: ctx.currentUser.id, role: 'shop', body: ctx.body.body });
      const owned = db.prepare(P.FRESH + 'SELECT applicant_user_id FROM job_applications WHERE id = ? AND shop_id = ?').get(app.id, o.shop.id);
      if (owned) await R.notify({ toUserId: owned.applicant_user_id, subject: `New message from ${o.shop.name}`, lines: [`${o.shop.name} sent you a message about “${app.post_title}”.`], link: `${origin(ctx)}/dashboard/pro/applications/${app.id}` });
      recBack(ctx, o.shop, `&app=${app.id}`, 'Message sent.');
    } catch (err) { if (!(err instanceof R.InputError)) throw err; recBack(ctx, o.shop, `&app=${app.id}`, err.message, 'error'); }
  });

  // Free team invitations.
  router.post('/dashboard/shop/invites', async (ctx) => {
    const o = approvedOwner(ctx, 'team'); if (!o) return;
    const step = /step=5/.test(String(ctx.req?.headers?.referer || '')) ? 5 : null;
    try {
      const { valid, invalid } = P.parseEmails(ctx.body.emails);
      if (!valid.length) throw new P.InputError(invalid.length ? `Check these addresses: ${invalid.slice(0, 3).join(', ')}` : 'Enter at least one email address.');
      const results = P.createInvites(o.shop.id, valid, ctx.currentUser.id);
      const links = [];
      for (const r of results.filter((x) => x.token)) {
        const link = `${origin(ctx)}/team/invite/${r.token}`;
        const delivery = await P.sendInviteEmail({ to: r.email, shopName: o.shop.name, link });
        links.push({ email: r.email, link, emailed: delivery === 'sent' });
      }
      const why = { already_member: 'already on your team', already_invited: 'already invited', request_approved: 'they had asked to join, so they are now on your team', declines_invitations: 'they have chosen not to receive invitations from your business', team_full: 'team is full' };
      const skipped = results.filter((x) => !x.token).map((x) => `${x.email} (${why[x.status] || x.status})`);
      const message = [links.length ? `${links.length} invitation${links.length === 1 ? '' : 's'} created.` : '', skipped.length ? `Skipped ${skipped.join(', ')}.` : '', invalid.length ? `Not valid: ${invalid.join(', ')}.` : ''].filter(Boolean).join(' ');
      render(ctx, o.shop, o.shops, { tab: 'team', step, flash: { type: links.length ? 'success' : 'error', message }, extra: { inviteLinks: links } });
    } catch (err) {
      if (!(err instanceof P.InputError)) throw err;
      render(ctx, o.shop, o.shops, { tab: 'team', step, flash: { type: 'error', message: err.message }, status: 422 });
    }
  });
  router.post('/dashboard/shop/invites/:id/resend', async (ctx) => {
    const o = approvedOwner(ctx, 'team'); if (!o) return;
    try {
      const { email, token, name } = P.refreshInvite(o.shop.id, Number(ctx.params.id));
      const link = `${origin(ctx)}/team/invite/${token}`;
      const delivery = await P.sendInviteEmail({ to: email, shopName: o.shop.name, link });
      // Invitations sent to an existing profile name the professional, never their private email.
      const who = name || email;
      render(ctx, o.shop, o.shops, { tab: 'team', flash: { type: 'success', message: `New invitation sent to ${who}. The previous link no longer works.` }, extra: { inviteLinks: [{ email: who, link, emailed: delivery === 'sent' }] } });
    } catch (err) {
      if (!(err instanceof P.InputError)) throw err;
      back(ctx, o.shop, 'tab=team', err.message, 'error');
    }
  });
  // Find an existing Tovara professional to invite (public profile fields only).
  router.get('/dashboard/shop/team/find', async (ctx) => {
    const o = owner(ctx); if (!o) return;
    const q = String(ctx.query?.q || '').trim().slice(0, 80);
    let rows = [];
    try { rows = q.length >= 2 ? P.findInvitablePros(o.shop.id, q) : []; } catch (err) { console.error('[my-business] pro search failed', String(err && err.code || err && err.name || 'Error')); }
    render(ctx, o.shop, o.shops, { tab: 'team', extra: { proSearch: { q, rows } } });
  });
  router.post('/dashboard/shop/team/invite-pro', async (ctx) => {
    const o = approvedOwner(ctx, 'team'); if (!o) return;
    try {
      const r = P.inviteExistingPro(o.shop.id, Number(ctx.body.pro_id), ctx.currentUser.id);
      const why = { already_member: 'is already on your team', already_invited: 'already has an invitation from you', request_approved: 'had asked to join, so they are now on your team', declines_invitations: 'has chosen not to receive invitations from your business', team_full: 'can’t be added: your team is full' };
      if (!r.token) return back(ctx, o.shop, 'tab=team', `${r.name} ${why[r.status] || 'could not be invited'}.`, r.status === 'request_approved' ? 'success' : 'error');
      const link = `${origin(ctx)}/team/invite/${r.token}`;
      const delivery = await P.sendInviteEmail({ to: r.email, shopName: o.shop.name, link });
      render(ctx, o.shop, o.shops, { tab: 'team', flash: { type: 'success', message: `Invitation sent to ${r.name}. They join your page only if they accept.` }, extra: { inviteLinks: [{ email: r.name, link, emailed: delivery === 'sent' }] } });
    } catch (err) {
      if (!(err instanceof P.InputError)) throw err;
      back(ctx, o.shop, 'tab=team', err.message, 'error');
    }
  });
  router.post('/dashboard/shop/members/:id/title', async (ctx) => {
    const o = owner(ctx); if (!o) return;
    const row = P.setMemberTitle(o.shop.id, Number(ctx.params.id), ctx.body.title);
    back(ctx, o.shop, 'tab=team', row ? 'Title saved. It shows next to their name on your page.' : 'Team member not found.', row ? 'success' : 'error');
  });
  router.post('/dashboard/shop/members/:id/move', async (ctx) => {
    const o = owner(ctx); if (!o) return;
    P.moveMember(o.shop.id, Number(ctx.params.id), ctx.body.dir === 'up' ? 'up' : 'down');
    back(ctx, o.shop, 'tab=team', 'Team order updated.');
  });
  router.post('/dashboard/shop/members/:id/visibility', async (ctx) => {
    const o = owner(ctx); if (!o) return;
    try {
      const show = ctx.body.show === '1';
      const row = P.setMemberVisibility(o.shop.id, Number(ctx.params.id), show);
      back(ctx, o.shop, 'tab=team', row ? (show ? 'Shown on your public page.' : 'Hidden from your public page. They stay on your team.') : 'Team member not found.', row ? 'success' : 'error');
    } catch (err) {
      if (!(err instanceof P.InputError)) throw err;
      back(ctx, o.shop, 'tab=team', err.message, 'error');
    }
  });
  router.post('/dashboard/shop/invites/:id/cancel', async (ctx) => {
    const o = owner(ctx); if (!o) return;
    const row = P.cancelInvite(o.shop.id, Number(ctx.params.id));
    back(ctx, o.shop, 'tab=team', row ? 'Invitation canceled.' : 'Invitation not found.', row ? 'success' : 'error');
  });
  router.post('/dashboard/shop/members/:id/remove', async (ctx) => {
    const o = owner(ctx); if (!o) return;
    const row = P.removeMember(o.shop.id, Number(ctx.params.id));
    back(ctx, o.shop, 'tab=team', row ? 'Removed from your page.' : 'Team member not found.', row ? 'success' : 'error');
  });

  router.post('/dashboard/shop/publish', async (ctx) => {
    const o = owner(ctx); if (!o) return;
    db.prepare(`UPDATE shops SET profile_published_at = COALESCE(profile_published_at, CURRENT_TIMESTAMP), profile_updated_at = CURRENT_TIMESTAMP WHERE ${OWNER_SCOPE}`).run(o.shop.id, ctx.currentUser.id);
    if (!approval.isApproved(o.shop)) return back(ctx, o.shop, 'tab=settings', 'Your page is ready. It goes live when Tovara approves it.');
    redirect(ctx.res, `/shop/${Number(o.shop.id)}?success=${encodeURIComponent('Your page is published.')}`);
  });
  // The owner sends new details after a page was not approved (or adds proof while it waits).
  router.post('/dashboard/shop/approval', async (ctx) => {
    const o = owner(ctx); if (!o) return;
    if (approval.isApproved(o.shop)) return back(ctx, o.shop, 'tab=overview', 'Your business is already approved.');
    const proof = approval.readProof(ctx.body);
    if (!proof) return back(ctx, o.shop, 'tab=overview', 'Choose how we can verify you and add the details.', 'error');
    const row = approval.resubmit(o.shop.id, ctx.currentUser.id, proof);
    back(ctx, o.shop, 'tab=overview', row ? 'Sent for review. We’ll email you when it’s decided.' : 'That could not be sent. Refresh and try again.', row ? 'success' : 'error');
  });
  router.post('/dashboard/shop/unpublish', async (ctx) => {
    const o = owner(ctx); if (!o) return;
    db.prepare(`UPDATE shops SET profile_published_at = NULL WHERE ${OWNER_SCOPE}`).run(o.shop.id, ctx.currentUser.id);
    back(ctx, o.shop, 'tab=settings', 'Your page is unpublished. Customers now see your basic listing.');
  });

  router.post('/dashboard/shop/requests/:id/approve', async (ctx) => {
    const o = owner(ctx); if (!o) return;
    const row = P.approveRequest(o.shop.id, Number(ctx.params.id));
    back(ctx, o.shop, 'tab=team', row ? 'Request approved. They now appear on your page.' : 'That request is no longer waiting, or they have reached their workplace limit.', row ? 'success' : 'error');
  });
  router.post('/dashboard/shop/requests/:id/decline', async (ctx) => {
    const o = owner(ctx); if (!o) return;
    const row = P.rejectRequest(o.shop.id, Number(ctx.params.id));
    back(ctx, o.shop, 'tab=team', row ? 'Request declined.' : 'That request is no longer waiting.', row ? 'success' : 'error');
  });

  // ---- professional side ---------------------------------------------------------------------------------------
  function invitePage(ctx, invite, { status = 200, flash } = {}) {
    const token = String(ctx.params.token);
    const next = encodeURIComponent('/team/invite/' + token);
    const user = ctx.currentUser;
    const valid = invite && invite.status === 'pending' && new Date(invite.expires_at) > new Date() && invite.claim_status === 'claimed';
    let action;
    if (!valid) action = '<p>This invitation has expired or is no longer available. Ask the business to send you a new one.</p>';
    else if (!user) action = `<p>Sign in with <strong>${e(invite.email)}</strong> to accept.</p><div class="sd-actions"><a class="btn" href="/login?next=${next}">Sign in</a><a class="btn secondary" href="/signup?role=pro&next=${next}">Create a professional account</a></div><p class="sd-help">Already listed on Tovara? <a href="/search?type=professionals">Find and claim your profile</a>, then return to this link.</p>`;
    else if (String(user.email || '').toLowerCase() !== String(invite.email).toLowerCase()) action = `<p>This invitation was sent to <strong>${e(invite.email)}</strong>, but you are signed in as ${e(user.email)}. Sign in with the invited email to accept.</p>`;
    else action = `<form method="POST" action="/team/invite/${e(token)}/accept"><input type="hidden" name="_csrf" value="${e(ctx.session?.csrf_token || '')}"><button class="btn" type="submit">Join ${e(invite.shop_name)}</button></form>
      <form method="POST" action="/team/invite/${e(token)}/decline" class="sd-inline-form"><input type="hidden" name="_csrf" value="${e(ctx.session?.csrf_token || '')}"><button class="sd-textbtn" type="submit">Decline</button></form>
      ${user.role !== 'pro' ? '<p class="sd-help">You need a Tovara professional profile to join. <a href="/signup?role=pro">Set one up</a> or <a href="/search?type=professionals">claim yours</a>.</p>' : ''}`;
    send(ctx.res, layout({ title: invite ? `Join ${invite.shop_name} on Tovara` : 'Team invitation', currentUser: user, session: ctx.session, robots: 'noindex,nofollow', flash,
      body: `<link rel="stylesheet" href="/shop-dashboard.css?v=1"><section class="section container sd sd-narrow"><div class="sd-card sd-invite-card"><p class="sd-crumb">Team invitation</p>
        <h1>${invite ? `Join ${e(invite.shop_name)}` : 'Team invitation'}</h1>${invite ? `<p class="sd-sub"><span>${e(invite.shop_city)}, ${e(invite.shop_state)}</span></p>` : ''}
        <p>Joining adds you to the business’s Tovara page, linking to your own profile and booking. It is free and does not change your Tovara plan or billing.</p>${action}</div></section>` }), status);
  }
  router.get('/team/invite/:token', async (ctx) => invitePage(ctx, P.findInvite(ctx.params.token), { status: P.findInvite(ctx.params.token) ? 200 : 404 }));
  router.post('/team/invite/:token/accept', async (ctx) => {
    if (!ctx.currentUser) return redirect(ctx.res, '/login?next=' + encodeURIComponent('/team/invite/' + ctx.params.token));
    try {
      const shopId = P.acceptInvite(ctx.currentUser, ctx.params.token);
      redirect(ctx.res, `/dashboard/pro/businesses?success=${encodeURIComponent('You joined the team. You now appear on their business page.')}&shop=${Number(shopId)}`);
    } catch (err) {
      if (!(err instanceof P.InputError)) throw err;
      invitePage(ctx, P.findInvite(ctx.params.token), { status: 422, flash: { type: 'error', message: err.message } });
    }
  });
  router.post('/team/invite/:token/decline', async (ctx) => {
    if (!ctx.currentUser) return redirect(ctx.res, '/login?next=' + encodeURIComponent('/team/invite/' + ctx.params.token));
    try { P.declineInvite(ctx.currentUser, ctx.params.token); } catch (err) { if (!(err instanceof P.InputError)) throw err; }
    redirect(ctx.res, '/?success=' + encodeURIComponent('Invitation declined.'));
  });
  router.get('/dashboard/pro/businesses', async (ctx) => {
    if (!ctx.currentUser || ctx.currentUser.role !== 'pro') return redirect(ctx.res, '/login?next=' + encodeURIComponent('/dashboard/pro/businesses'));
    const pro = db.prepare(P.FRESH + 'SELECT id FROM pro_profiles WHERE user_id = ?').get(ctx.currentUser.id);
    const rows = pro ? P.proWorkplaces(pro.id, ctx.currentUser.email) : [];
    const sponsored = sponsorshipFor(pro);
    let nav = '';
    try { const { dashboardNav, PRO_NAV_ITEMS } = require('../lib/pro-dashboard-view'); nav = dashboardNav('workplaces', PRO_NAV_ITEMS); } catch (_) { nav = ''; }
    const notice = ctx.query?.sponsorship_ended ? `<div class="sd-card wp-sponsor-note" role="status"><h2>Your sponsored membership ended</h2><p class="sd-help">The business you left was paying for your Tovara membership. Your account, profile and portfolio are unchanged and nothing has been charged. To keep Pro features after the current period, choose individual billing.</p><a class="btn small" href="/dashboard/pro/billing">Choose individual billing</a></div>` : '';
    send(ctx.res, layout({ title: 'My workplaces', currentUser: ctx.currentUser, session: ctx.session, flash: flashFromQuery(ctx.query), robots: 'noindex,nofollow',
      body: WorkplacesView.page({ rows, csrf: ctx.session?.csrf_token || '', nav, sponsoredShopId: sponsored ? Number(sponsored.shop_id) : null, departedId: Number(ctx.query?.left) || null, notice }) }));
  });

  // Leave: authenticated POST (CSRF is enforced globally), only for the professional's own accepted connection.
  // No owner approval. Ends the affiliation only; the owner is notified afterwards.
  router.post('/dashboard/pro/businesses/:id/leave', async (ctx) => {
    if (!ctx.currentUser || ctx.currentUser.role !== 'pro') return redirect(ctx.res, '/login?next=' + encodeURIComponent('/dashboard/pro/businesses'));
    const pro = db.prepare(P.FRESH + 'SELECT id, business_name FROM pro_profiles WHERE user_id = ?').get(ctx.currentUser.id);
    const row = pro ? P.leaveShop(pro.id, Number(ctx.params.id), { blockInvites: ctx.body.block_invites === '1' }) : null;
    if (!row) return redirect(ctx.res, '/dashboard/pro/businesses?error=' + encodeURIComponent('That connection was not found or has already ended.'));
    // Optional paid sponsorship (flag-gated) ends with the affiliation; the professional's own billing is never started.
    let sponsorshipEnded = false;
    const sponsored = sponsorshipFor(pro);
    if (sponsored && Number(sponsored.shop_id) === Number(row.shop_id)) {
      try { await require('../lib/business-team').remove(row.shop_id, sponsored.id); sponsorshipEnded = true; }
      catch (err) { console.error('sponsorship end after leave failed', row.shop_id, err.message); sponsorshipEnded = true; }
    }
    await P.notifyOwnerOfDeparture({ memberId: row.id, shopId: row.shop_id, shopName: row.shop_name, ownerUserId: row.owner_user_id, proName: pro.business_name, origin: origin(ctx) });
    redirect(ctx.res, `/dashboard/pro/businesses?left=${Number(row.id)}${sponsorshipEnded ? '&sponsorship_ended=1' : ''}#workplace-${Number(row.id)}`);
  });
  router.post('/dashboard/pro/businesses/:id/allow-invites', async (ctx) => {
    if (!ctx.currentUser || ctx.currentUser.role !== 'pro') return redirect(ctx.res, '/login');
    const pro = db.prepare(P.FRESH + 'SELECT id FROM pro_profiles WHERE user_id = ?').get(ctx.currentUser.id);
    const row = pro ? P.allowInvitesAgain(pro.id, Number(ctx.params.id)) : null;
    redirect(ctx.res, '/dashboard/pro/businesses?' + (row ? 'success=' + encodeURIComponent('That business can invite you again.') : 'error=' + encodeURIComponent('Not found.')));
  });
  router.post('/dashboard/pro/businesses/invites/:id/accept', async (ctx) => {
    if (!ctx.currentUser) return redirect(ctx.res, '/login?next=' + encodeURIComponent('/dashboard/pro/businesses'));
    try { P.acceptInviteById(ctx.currentUser, Number(ctx.params.id)); redirect(ctx.res, '/dashboard/pro/businesses?success=' + encodeURIComponent('You joined the team. You now appear on their business page.')); }
    catch (err) { if (!(err instanceof P.InputError)) throw err; redirect(ctx.res, '/dashboard/pro/businesses?error=' + encodeURIComponent(err.message)); }
  });
  router.post('/dashboard/pro/businesses/invites/:id/decline', async (ctx) => {
    if (!ctx.currentUser) return redirect(ctx.res, '/login?next=' + encodeURIComponent('/dashboard/pro/businesses'));
    try { P.declineInviteById(ctx.currentUser, Number(ctx.params.id), { block: ctx.body.block_invites === '1' }); redirect(ctx.res, '/dashboard/pro/businesses?success=' + encodeURIComponent(ctx.body.block_invites === '1' ? 'Invitation declined. That business can’t invite you again unless you allow it.' : 'Invitation declined.')); }
    catch (err) { if (!(err instanceof P.InputError)) throw err; redirect(ctx.res, '/dashboard/pro/businesses?error=' + encodeURIComponent(err.message)); }
  });
  router.post('/dashboard/pro/businesses/requests/:id/cancel', async (ctx) => {
    if (!ctx.currentUser || ctx.currentUser.role !== 'pro') return redirect(ctx.res, '/login');
    const pro = db.prepare(P.FRESH + 'SELECT id FROM pro_profiles WHERE user_id = ?').get(ctx.currentUser.id);
    const row = pro ? P.cancelRequest(pro.id, Number(ctx.params.id)) : null;
    redirect(ctx.res, '/dashboard/pro/businesses?' + (row ? 'success=' + encodeURIComponent('Request canceled.') : 'error=' + encodeURIComponent('That request was not found.')));
  });
  // Ask to join a claimed business (from its public page). The owner approves from their Team tab.
  router.post('/shop/:id/join', async (ctx) => {
    const id = Number(ctx.params.id);
    if (!ctx.currentUser) return redirect(ctx.res, '/login?next=' + encodeURIComponent('/shop/' + id));
    try {
      const r = P.requestToJoin(ctx.currentUser, id);
      redirect(ctx.res, `/shop/${id}?success=` + encodeURIComponent(r.status === 'joined' ? `You joined ${r.shop.name}. You now appear on their page.` : `Request sent. ${r.shop.name} will see it on their dashboard.`));
    } catch (err) {
      if (!(err instanceof P.InputError)) throw err;
      redirect(ctx.res, `/shop/${id}?error=` + encodeURIComponent(err.message));
    }
  });
};
