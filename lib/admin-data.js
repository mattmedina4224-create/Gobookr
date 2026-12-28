'use strict';
// Read-only data for the admin console. Rules: every query is bounded (aggregates or one page of rows),
// no page loads a whole table, and private user details are only read where an admin task needs them.
// `FRESH` bypasses the short read cache in db/index.js so admins always see current numbers.

const db = require('../db');

const FRESH = 'WITH fresh_read AS (SELECT 1) ';
const safe = (fn, fallback) => { try { return fn(); } catch (err) { console.error('[admin-data]', String(err && err.message || err).slice(0, 200)); return fallback; } };
const n = (v) => Number(v) || 0;
const has = (table) => safe(() => Boolean((db.prepare(FRESH + `SELECT to_regclass('public.${table}') IS NOT NULL AS ok`).get() || {}).ok), false);
// A Stripe subscription exists only when the id is a real value (rows store '' when there is none).
const PAID = "NULLIF(stripe_subscription_id, '') IS NOT NULL";

// Sidebar and notification counts: one round trip on every admin page.
function navCounts() {
  const row = safe(() => db.prepare(FRESH + `SELECT
    (SELECT COUNT(*) FROM profile_claims WHERE status = 'pending')::int AS profile_claims,
    (SELECT COUNT(*) FROM shop_claims WHERE status = 'pending')::int AS shop_claims,
    (SELECT COUNT(*) FROM listing_reports WHERE status = 'open')::int AS reports,
    (SELECT COUNT(*) FROM pro_profiles WHERE license_number IS NOT NULL AND trim(license_number) <> '' AND COALESCE(license_verified, 0) = 0)::int AS licenses`).get(), null) || {};
  const approvals = require('./shop-approval').supported() ? safe(() => n((db.prepare(FRESH + "SELECT COUNT(*)::int AS n FROM shops WHERE approval_status = 'pending'").get() || {}).n), 0) : 0;
  const c = { approvals, profileClaims: n(row.profile_claims), shopClaims: n(row.shop_claims), reports: n(row.reports), licenses: n(row.licenses) };
  c.claims = c.profileClaims + c.shopClaims + c.reports;
  return c;
}

// Overview KPIs with the previous 30 days for comparison. One round trip.
function overview() {
  const w = (from, to) => `created_at > CURRENT_TIMESTAMP - INTERVAL '${from} days'${to ? ` AND created_at <= CURRENT_TIMESTAMP - INTERVAL '${to} days'` : ''}`;
  const sql = FRESH + `SELECT
    (SELECT COUNT(*) FROM pro_profiles)::int AS pros,
    (SELECT COUNT(*) FROM pro_profiles WHERE claim_status = 'claimed')::int AS pros_claimed,
    (SELECT COUNT(*) FROM pro_profiles WHERE ${w(30)})::int AS pros_new_30,
    (SELECT COUNT(*) FROM pro_profiles WHERE ${w(60, 30)})::int AS pros_new_prev,
    (SELECT COUNT(*) FROM shops)::int AS shops,
    (SELECT COUNT(*) FROM shops WHERE claim_status = 'claimed')::int AS shops_claimed,
    (SELECT COUNT(*) FROM subscriptions WHERE ${PAID} AND status = 'active')::int AS paid_active,
    (SELECT COUNT(*) FROM subscriptions WHERE status = 'trialing' AND trial_ends_at > CURRENT_TIMESTAMP)::int AS trialing,
    (SELECT COUNT(*) FROM search_events WHERE ${w(30)})::int AS searches_30,
    (SELECT COUNT(*) FROM search_events WHERE ${w(60, 30)})::int AS searches_prev,
    (SELECT COUNT(*) FROM pro_events WHERE event_type = 'profile_view' AND ${w(30)})::int + (SELECT COUNT(*) FROM shop_events WHERE event_type = 'profile_view' AND ${w(30)})::int AS views_30,
    (SELECT COUNT(*) FROM pro_events WHERE event_type = 'profile_view' AND ${w(60, 30)})::int + (SELECT COUNT(*) FROM shop_events WHERE event_type = 'profile_view' AND ${w(60, 30)})::int AS views_prev,
    (SELECT COUNT(*) FROM pro_events WHERE event_type = 'booking_click' AND ${w(30)})::int + (SELECT COUNT(*) FROM shop_events WHERE event_type = 'booking_click' AND ${w(30)})::int AS clicks_30,
    (SELECT COUNT(*) FROM pro_events WHERE event_type = 'booking_click' AND ${w(60, 30)})::int + (SELECT COUNT(*) FROM shop_events WHERE event_type = 'booking_click' AND ${w(60, 30)})::int AS clicks_prev,
    (SELECT COUNT(*) FROM users WHERE role = 'pro' AND ${w(30)})::int AS signups_30,
    (SELECT COUNT(*) FROM users WHERE role = 'pro' AND ${w(60, 30)})::int AS signups_prev,
    (SELECT MIN(created_at) FROM search_events) AS search_since`;
  return safe(() => db.prepare(sql).get(), null);
}

// Last `weeks` Monday-start weeks: profile views, booking clicks, searches, new listings, pro signups.
function weekly(weeks = 12) {
  const k = Math.max(4, Math.min(26, Number(weeks) || 12));
  const per = (table, where = 'TRUE') => `(SELECT date_trunc('week', created_at) AS wk, COUNT(*)::int AS c FROM ${table} WHERE ${where} AND created_at >= (SELECT MIN(wk) FROM wk) GROUP BY 1)`;
  const sql = FRESH.replace('fresh_read AS (SELECT 1) ', `fresh_read AS (SELECT 1), wk AS (SELECT generate_series(date_trunc('week', CURRENT_TIMESTAMP) - INTERVAL '${k - 1} weeks', date_trunc('week', CURRENT_TIMESTAMP), INTERVAL '1 week') AS wk) `) + `
    SELECT wk.wk, COALESCE(v.c,0) + COALESCE(sv.c,0) AS views, COALESCE(b.c,0) + COALESCE(sb.c,0) AS clicks, COALESCE(s.c,0) AS searches, COALESCE(p.c,0) AS listings, COALESCE(u.c,0) AS signups
    FROM wk
    LEFT JOIN ${per('pro_events', "event_type = 'profile_view'")} v ON v.wk = wk.wk
    LEFT JOIN ${per('shop_events', "event_type = 'profile_view'")} sv ON sv.wk = wk.wk
    LEFT JOIN ${per('pro_events', "event_type = 'booking_click'")} b ON b.wk = wk.wk
    LEFT JOIN ${per('shop_events', "event_type = 'booking_click'")} sb ON sb.wk = wk.wk
    LEFT JOIN ${per('search_events')} s ON s.wk = wk.wk
    LEFT JOIN ${per('pro_profiles')} p ON p.wk = wk.wk
    LEFT JOIN ${per('users', "role = 'pro'")} u ON u.wk = wk.wk
    ORDER BY wk.wk`;
  return safe(() => db.prepare(sql).all(), []);
}

// Latest platform events. Names shown are public listing names; no emails.
function recentActivity(limit = 10) {
  const L = Math.max(1, Math.min(25, Number(limit) || 10));
  const sql = FRESH + `SELECT * FROM (
    (SELECT 'profile_claim' AS kind, pc.requested_at AS at, p.business_name AS name, pc.pro_id AS ref, pc.status AS status FROM profile_claims pc JOIN pro_profiles p ON p.id = pc.pro_id ORDER BY pc.requested_at DESC LIMIT ${L})
    UNION ALL (SELECT 'shop_claim', sc.requested_at, s.name, sc.shop_id, sc.status FROM shop_claims sc JOIN shops s ON s.id = sc.shop_id ORDER BY sc.requested_at DESC LIMIT ${L})
    UNION ALL (SELECT 'subscription', sub.created_at, p.business_name, sub.pro_id, CASE WHEN ${PAID} THEN sub.status ELSE 'trial' END FROM subscriptions sub JOIN pro_profiles p ON p.id = sub.pro_id ORDER BY sub.created_at DESC LIMIT ${L})
    UNION ALL (SELECT 'report', r.created_at, r.reason, r.listing_id, r.status FROM listing_reports r ORDER BY r.created_at DESC LIMIT ${L})
    UNION ALL (SELECT 'signup', u.created_at, '', u.id, u.role FROM users u WHERE u.role = 'pro' ORDER BY u.created_at DESC LIMIT ${L})
  ) a WHERE at IS NOT NULL ORDER BY at DESC LIMIT ${L}`;
  return safe(() => db.prepare(sql).all(), []);
}

// ---- professionals ----------------------------------------------------------------------------
const CLAIM_STATES = ['unclaimed', 'claim_pending', 'claimed'];
function likeOf(q) { return '%' + String(q).replace(/[\\%_]/g, '\\$&') + '%'; }

function professionals({ q = '', claim = '', state = '', category = '', license = '', booking = '', page = 1, perPage = 25 }) {
  const where = []; const args = [];
  if (q) {
    if (/^#?\d+$/.test(q)) { where.push('p.id = ?'); args.push(Number(q.replace('#', ''))); }
    else { where.push("(p.business_name ILIKE ? ESCAPE '\\' OR p.workplace_name ILIKE ? ESCAPE '\\' OR p.city ILIKE ? ESCAPE '\\')"); const l = likeOf(q); args.push(l, l, l); }
  }
  if (CLAIM_STATES.includes(claim)) { where.push('p.claim_status = ?'); args.push(claim); }
  if (/^[A-Z]{2}$/.test(state)) { where.push('UPPER(p.state) = ?'); args.push(state); }
  if (category) { where.push('EXISTS (SELECT 1 FROM pro_categories c WHERE c.pro_id = p.id AND c.category = ?)'); args.push(category); }
  if (license === 'submitted') where.push("p.license_number IS NOT NULL AND trim(p.license_number) <> '' AND COALESCE(p.license_verified, 0) = 0");
  if (license === 'verified') where.push('COALESCE(p.license_verified, 0) = 1');
  if (booking === 'has') where.push("COALESCE(p.booking_url, '') LIKE 'https://%'");
  if (booking === 'missing') where.push("COALESCE(p.booking_url, '') NOT LIKE 'https://%'");
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const total = safe(() => n((db.prepare(FRESH + `SELECT COUNT(*)::int AS n FROM pro_profiles p ${w}`).get(...args) || {}).n), 0);
  const per = Math.max(1, Math.min(100, perPage)); const off = (Math.max(1, page) - 1) * per;
  const rows = safe(() => db.prepare(FRESH + `SELECT p.id, p.business_name, p.workplace_name, p.city, p.state, p.claim_status, p.onboarding_completed, p.created_at,
      p.source_name, COALESCE(p.booking_url, '') LIKE 'https://%' AS has_booking, (p.license_number IS NOT NULL AND trim(p.license_number) <> '') AS has_license, COALESCE(p.license_verified, 0) AS license_verified
    FROM pro_profiles p ${w} ORDER BY p.created_at DESC NULLS LAST, p.id DESC LIMIT ${per} OFFSET ${off}`).all(...args), []);
  const ids = rows.map((r) => Number(r.id));
  const cats = ids.length ? safe(() => db.prepare(FRESH + `SELECT pro_id, category FROM pro_categories WHERE pro_id IN (${ids.map(() => '?').join(',')}) ORDER BY category`).all(...ids), []) : [];
  const byPro = new Map(); for (const c of cats) { const k = Number(c.pro_id); if (!byPro.has(k)) byPro.set(k, []); byPro.get(k).push(c.category); }
  for (const r of rows) r.categories = byPro.get(Number(r.id)) || [];
  return { total, rows };
}

function proSummary() {
  return safe(() => db.prepare(FRESH + `SELECT COUNT(*)::int AS total,
    COUNT(*) FILTER (WHERE claim_status = 'claimed')::int AS claimed,
    COUNT(*) FILTER (WHERE claim_status = 'claim_pending')::int AS pending,
    COUNT(*) FILTER (WHERE COALESCE(booking_url, '') LIKE 'https://%')::int AS with_booking,
    COUNT(*) FILTER (WHERE COALESCE(license_verified, 0) = 1)::int AS licensed
    FROM pro_profiles`).get(), {}) || {};
}

// ---- businesses -------------------------------------------------------------------------------
function businesses({ q = '', claim = '', state = '', team = '', page = 1, perPage = 25 }) {
  const where = []; const args = [];
  if (q) {
    if (/^#?\d+$/.test(q)) { where.push('s.id = ?'); args.push(Number(q.replace('#', ''))); }
    else { where.push("(s.name ILIKE ? ESCAPE '\\' OR s.city ILIKE ? ESCAPE '\\')"); const l = likeOf(q); args.push(l, l); }
  }
  if (CLAIM_STATES.includes(claim)) { where.push('s.claim_status = ?'); args.push(claim); }
  if (/^[A-Z]{2}$/.test(state)) { where.push('UPPER(s.state) = ?'); args.push(state); }
  if (team === 'has') where.push("EXISTS (SELECT 1 FROM shop_team_members t WHERE t.shop_id = s.id AND t.status = 'accepted')");
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const total = safe(() => n((db.prepare(FRESH + `SELECT COUNT(*)::int AS n FROM shops s ${w}`).get(...args) || {}).n), 0);
  const per = Math.max(1, Math.min(100, perPage)); const off = (Math.max(1, page) - 1) * per;
  const rows = safe(() => db.prepare(FRESH + `SELECT s.id, s.name, s.city, s.state, s.claim_status, (s.owner_user_id IS NOT NULL) AS has_owner, s.outreach_status, s.source_name, s.updated_at, s.created_at${require('./shop-approval').supported() ? ', s.approval_status' : ''}
    FROM shops s ${w} ORDER BY s.id DESC LIMIT ${per} OFFSET ${off}`).all(...args), []);
  const ids = rows.map((r) => Number(r.id));
  if (ids.length) {
    const ph = ids.map(() => '?').join(',');
    const team = safe(() => db.prepare(FRESH + `SELECT shop_id, COUNT(*)::int AS n FROM shop_team_members WHERE status = 'accepted' AND shop_id IN (${ph}) GROUP BY shop_id`).all(...ids), []);
    const claims = safe(() => db.prepare(FRESH + `SELECT shop_id, COUNT(*)::int AS n FROM shop_claims WHERE status = 'pending' AND shop_id IN (${ph}) GROUP BY shop_id`).all(...ids), []);
    const cats = safe(() => db.prepare(FRESH + `SELECT shop_id, COUNT(*)::int AS n FROM shop_categories WHERE shop_id IN (${ph}) GROUP BY shop_id`).all(...ids), []);
    const m = (list) => new Map(list.map((x) => [Number(x.shop_id), n(x.n)]));
    const tm = m(team); const cm = m(claims); const ca = m(cats);
    for (const r of rows) { r.staff = tm.get(Number(r.id)) || 0; r.pending_claims = cm.get(Number(r.id)) || 0; r.categories = ca.get(Number(r.id)) || 0; }
  }
  return { total, rows };
}

function shopSummary() {
  return safe(() => db.prepare(FRESH + `SELECT COUNT(*)::int AS total,
    COUNT(*) FILTER (WHERE claim_status = 'claimed')::int AS claimed,
    COUNT(*) FILTER (WHERE claim_status = 'claim_pending')::int AS pending,
    (SELECT COUNT(DISTINCT shop_id) FROM shop_team_members WHERE status = 'accepted')::int AS with_team,
    (SELECT COUNT(*) FROM shop_team_members WHERE status = 'accepted')::int AS staff
    FROM shops`).get(), {}) || {};
}

// ---- subscriptions ----------------------------------------------------------------------------
// One subscription state per row, computed the same way everywhere. `t` is an optional table alias.
function subState(t = '') {
  const c = (col) => (t ? `${t}.${col}` : col);
  const paid = `NULLIF(${c('stripe_subscription_id')}, '') IS NOT NULL`;
  return `CASE
    WHEN ${paid} AND ${c('status')} = 'active' THEN 'active'
    WHEN ${paid} AND ${c('status')} = 'past_due' THEN 'past_due'
    WHEN ${c('status')} IN ('canceled', 'cancelled') THEN 'canceled'
    WHEN ${c('status')} = 'trialing' AND ${c('trial_ends_at')} > CURRENT_TIMESTAMP THEN 'trialing'
    WHEN ${c('status')} = 'trialing' THEN 'trial_ended'
    ELSE ${c('status')} END`;
}
const SUB_STATES = ['active', 'trialing', 'trial_ended', 'past_due', 'canceled'];
function subscriptionSummary() {
  return safe(() => db.prepare(FRESH + `SELECT ${subState()} AS state, COUNT(*)::int AS n FROM subscriptions GROUP BY 1`).all(), [])
    .reduce((acc, r) => { acc[r.state] = n(r.n); return acc; }, {});
}
function subscriptions({ state = '', page = 1, perPage = 25 }) {
  const filter = SUB_STATES.includes(state);
  const args = filter ? [state] : [];
  const total = safe(() => n((db.prepare(FRESH + `SELECT COUNT(*)::int AS n FROM subscriptions s${filter ? ` WHERE (${subState('s')}) = ?` : ''}`).get(...args) || {}).n), 0);
  const per = Math.max(1, Math.min(100, perPage)); const off = (Math.max(1, page) - 1) * per;
  const rows = safe(() => db.prepare(FRESH + `SELECT s.pro_id, (${subState('s')}) AS state, s.trial_ends_at, s.current_period_end, s.cancel_at_period_end, s.created_at,
      NULLIF(s.stripe_subscription_id, '') IS NOT NULL AS stripe_linked, p.business_name, p.city, p.state AS region
    FROM subscriptions s LEFT JOIN pro_profiles p ON p.id = s.pro_id${filter ? ` WHERE (${subState('s')}) = ?` : ''}
    ORDER BY s.created_at DESC NULLS LAST, s.pro_id DESC LIMIT ${per} OFFSET ${off}`).all(...args), []);
  return { total, rows };
}
function trialsEndingSoon(days = 14) {
  const d = Math.max(1, Math.min(60, Number(days) || 14));
  return safe(() => db.prepare(FRESH + `SELECT s.pro_id, s.trial_ends_at, p.business_name, p.city, p.state FROM subscriptions s JOIN pro_profiles p ON p.id = s.pro_id
    WHERE s.status = 'trialing' AND NULLIF(s.stripe_subscription_id, '') IS NULL AND s.trial_ends_at > CURRENT_TIMESTAMP AND s.trial_ends_at <= CURRENT_TIMESTAMP + INTERVAL '${d} days'
    ORDER BY s.trial_ends_at LIMIT 25`).all(), []);
}

// ---- analytics --------------------------------------------------------------------------------
function prosByState(limit = 12) {
  return safe(() => db.prepare(FRESH + `SELECT UPPER(state) AS state, COUNT(*)::int AS total, COUNT(*) FILTER (WHERE claim_status = 'claimed')::int AS claimed,
    COUNT(*) FILTER (WHERE created_at > CURRENT_TIMESTAMP - INTERVAL '30 days')::int AS new_30
    FROM pro_profiles WHERE COALESCE(state, '') <> '' GROUP BY 1 ORDER BY total DESC LIMIT ${Math.max(1, Math.min(52, limit))}`).all(), []);
}
function shopsByState(limit = 12) {
  return safe(() => db.prepare(FRESH + `SELECT UPPER(state) AS state, COUNT(*)::int AS total, COUNT(*) FILTER (WHERE claim_status = 'claimed')::int AS claimed
    FROM shops WHERE COALESCE(state, '') <> '' GROUP BY 1 ORDER BY total DESC LIMIT ${Math.max(1, Math.min(52, limit))}`).all(), []);
}
function topProfiles(days = 30, limit = 10) {
  return safe(() => db.prepare(FRESH + `SELECT e.pro_id, p.business_name, p.city, p.state,
      COUNT(*) FILTER (WHERE e.event_type = 'profile_view')::int AS views, COUNT(*) FILTER (WHERE e.event_type = 'booking_click')::int AS clicks
    FROM pro_events e JOIN pro_profiles p ON p.id = e.pro_id WHERE e.created_at > CURRENT_TIMESTAMP - INTERVAL '${Math.max(1, Math.min(90, days))} days'
    GROUP BY 1, 2, 3, 4 ORDER BY views DESC, clicks DESC LIMIT ${Math.max(1, Math.min(25, limit))}`).all(), []);
}

// ---- AI ---------------------------------------------------------------------------------------
function aiUsage(days = 30) {
  if (!has('ai_usage')) return null;
  const d = Math.max(1, Math.min(90, Number(days) || 30));
  const rows = safe(() => db.prepare(FRESH + `SELECT feature, status, COUNT(*)::int AS requests, COALESCE(SUM(input_tokens),0)::bigint AS input_tokens, COALESCE(SUM(output_tokens),0)::bigint AS output_tokens, COALESCE(SUM(cost_microusd),0)::bigint AS cost_microusd, COALESCE(ROUND(AVG(latency_ms)),0)::int AS avg_latency_ms
    FROM ai_usage WHERE created_at > CURRENT_TIMESTAMP - INTERVAL '${d} days' GROUP BY 1, 2 ORDER BY 1, 2`).all(), []);
  const today = safe(() => db.prepare(FRESH + `SELECT COUNT(*)::int AS requests, COALESCE(SUM(cost_microusd),0)::bigint AS cost FROM ai_usage WHERE created_at >= date_trunc('day', CURRENT_TIMESTAMP)`).get(), {}) || {};
  return { rows, today };
}

// ---- imports ----------------------------------------------------------------------------------
function sources() {
  const pros = safe(() => db.prepare(FRESH + `SELECT COALESCE(NULLIF(source_name, ''), 'Self-created') AS source, COUNT(*)::int AS total,
      COUNT(*) FILTER (WHERE claim_status = 'claimed')::int AS claimed,
      COUNT(*) FILTER (WHERE COALESCE(booking_url, '') NOT LIKE 'https://%')::int AS no_booking,
      COUNT(*) FILTER (WHERE NULLIF(source_name, '') IS NOT NULL AND (source_checked_at IS NULL OR source_checked_at < CURRENT_TIMESTAMP - INTERVAL '30 days'))::int AS stale,
      MAX(source_checked_at) AS last_checked
    FROM pro_profiles GROUP BY 1 ORDER BY total DESC LIMIT 30`).all(), []);
  const shops = safe(() => db.prepare(FRESH + `SELECT COALESCE(NULLIF(source_name, ''), 'Self-created') AS source, COUNT(*)::int AS total,
      COUNT(*) FILTER (WHERE claim_status = 'claimed')::int AS claimed,
      COUNT(*) FILTER (WHERE NULLIF(source_name, '') IS NOT NULL AND (source_checked_at IS NULL OR source_checked_at < CURRENT_TIMESTAMP - INTERVAL '30 days'))::int AS stale,
      MAX(source_checked_at) AS last_checked
    FROM shops GROUP BY 1 ORDER BY total DESC LIMIT 30`).all(), []);
  return { pros, shops };
}
function discoveryRuns(limit = 10) {
  return safe(() => db.prepare(FRESH + `SELECT id, source_name, state, status, discovered_count, queued_count, duplicate_count, rejected_count, error_message, started_at, finished_at
    FROM inventory_discovery_runs ORDER BY started_at DESC NULLS LAST LIMIT ${Math.max(1, Math.min(50, limit))}`).all(), []);
}
// Likely duplicate professionals: same normalized name in the same city, or the same booking link.
function duplicateGroups(limit = 40) {
  const L = Math.max(1, Math.min(100, limit));
  const byName = safe(() => db.prepare(FRESH + `SELECT lower(trim(business_name)) AS key, MIN(business_name) AS name, MIN(city) AS city, MIN(state) AS state, COUNT(*)::int AS n, (array_agg(id ORDER BY id))[1:6] AS ids
    FROM pro_profiles WHERE COALESCE(trim(business_name), '') <> '' GROUP BY lower(trim(business_name)), lower(trim(COALESCE(city, ''))), UPPER(COALESCE(state, '')) HAVING COUNT(*) > 1 ORDER BY n DESC, name LIMIT ${L}`).all(), []);
  const byLink = safe(() => db.prepare(FRESH + `SELECT lower(rtrim(booking_url, '/')) AS key, COUNT(*)::int AS n, (array_agg(id ORDER BY id))[1:6] AS ids, (array_agg(business_name ORDER BY id))[1:3] AS names
    FROM pro_profiles WHERE COALESCE(booking_url, '') LIKE 'https://%' AND booking_url !~* '/(search|explore|s)/' GROUP BY 1 HAVING COUNT(*) > 1 ORDER BY n DESC LIMIT ${L}`).all(), []);
  return { byName, byLink };
}

// ---- settings ---------------------------------------------------------------------------------
function admins() {
  return safe(() => db.prepare(FRESH + `SELECT a.user_id, a.granted_at, u.name, u.email FROM admin_accounts a JOIN users u ON u.id = a.user_id ORDER BY a.granted_at`).all(), []);
}
function auditLog(limit = 25) {
  if (!has('admin_grant_audit')) return null;
  return safe(() => db.prepare(FRESH + `SELECT event, actor, email, created_at FROM admin_grant_audit ORDER BY created_at DESC, id DESC LIMIT ${Math.max(1, Math.min(100, limit))}`).all(), []);
}

// ---- global search ----------------------------------------------------------------------------
function search(q) {
  const term = String(q || '').trim().slice(0, 100);
  if (term.length < 2) return { pros: [], shops: [], users: [] };
  const id = /^#?\d+$/.test(term) ? Number(term.replace('#', '')) : null;
  const l = likeOf(term);
  const pros = safe(() => (id ? db.prepare(FRESH + 'SELECT id, business_name, city, state, claim_status FROM pro_profiles WHERE id = ?').all(id)
    : db.prepare(FRESH + `SELECT id, business_name, city, state, claim_status FROM pro_profiles WHERE business_name ILIKE ? ESCAPE '\\' OR workplace_name ILIKE ? ESCAPE '\\' ORDER BY (claim_status = 'claimed') DESC, business_name LIMIT 8`).all(l, l)), []);
  const shops = safe(() => (id ? db.prepare(FRESH + 'SELECT id, name, city, state, claim_status FROM shops WHERE id = ?').all(id)
    : db.prepare(FRESH + `SELECT id, name, city, state, claim_status FROM shops WHERE name ILIKE ? ESCAPE '\\' ORDER BY (claim_status = 'claimed') DESC, name LIMIT 8`).all(l)), []);
  // Accounts are private: only an exact email match is looked up, and only its role and dates are shown.
  const users = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(term)
    ? safe(() => db.prepare(FRESH + `SELECT u.id, u.role, u.created_at, (SELECT id FROM pro_profiles WHERE user_id = u.id LIMIT 1) AS pro_id, (SELECT id FROM shops WHERE owner_user_id = u.id LIMIT 1) AS shop_id FROM users u WHERE lower(u.email) = lower(?) LIMIT 1`).all(term), [])
    : [];
  return { pros, shops, users };
}

module.exports = { SUB_STATES, navCounts, overview, weekly, recentActivity, professionals, proSummary, businesses, shopSummary, subscriptionSummary, subscriptions, trialsEndingSoon, prosByState, shopsByState, topProfiles, aiUsage, sources, discoveryRuns, duplicateGroups, admins, auditLog, search, has, FRESH };
