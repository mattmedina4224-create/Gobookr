'use strict';
// Marketplace-wide measurement: searches (no visitor identity, no free-text query) and the admin funnel.
// Every number comes from rows that exist; booking clicks are clicks, never completed appointments.
const db = require('../db');
const { isLikelyHuman } = require('./shop-analytics');

const FRESH = 'WITH fresh_read AS (SELECT 1) ';

function recordSearch({ req, category = '', place = '', hasQuery = false, resultCount = 0, page = 1 } = {}) {
  if (page > 1 || !isLikelyHuman(req)) return false;
  try {
    db.prepare('INSERT INTO search_events (category, place, has_query, result_count) VALUES (?, ?, ?, ?)')
      .run(String(category || '').slice(0, 40), String(place || '').slice(0, 100), Boolean(hasQuery), Math.max(0, Number(resultCount) || 0));
    return true;
  } catch (err) {
    console.error('[marketplace-events] search record failed', String(err && err.code || err && err.name || 'Error'));
    return false;
  }
}

// One round-trip: 7-day and 30-day counts for every funnel step.
function funnel() {
  const window = (days) => `CURRENT_TIMESTAMP - INTERVAL '${days} days'`;
  const parts = [];
  for (const d of [7, 30]) {
    parts.push(`(SELECT COUNT(*) FROM search_events WHERE created_at > ${window(d)})::int AS searches_${d}`);
    parts.push(`(SELECT COUNT(*) FROM search_events WHERE result_count > 0 AND created_at > ${window(d)})::int AS searches_with_results_${d}`);
    parts.push(`(SELECT COUNT(*) FROM pro_events WHERE event_type = 'profile_view' AND created_at > ${window(d)})::int AS pro_views_${d}`);
    parts.push(`(SELECT COUNT(*) FROM shop_events WHERE event_type = 'profile_view' AND created_at > ${window(d)})::int AS shop_views_${d}`);
    parts.push(`((SELECT COUNT(*) FROM pro_events WHERE event_type = 'booking_click' AND created_at > ${window(d)}) + (SELECT COUNT(*) FROM shop_events WHERE event_type = 'booking_click' AND created_at > ${window(d)}))::int AS booking_clicks_${d}`);
    parts.push(`(SELECT COUNT(*) FROM users WHERE role = 'pro' AND created_at > ${window(d)})::int AS pro_signups_${d}`);
    parts.push(`((SELECT COUNT(*) FROM shop_claims WHERE requested_at > ${window(d)}) + (SELECT COUNT(*) FROM profile_claims WHERE requested_at > ${window(d)}))::int AS claims_${d}`);
    parts.push(`(SELECT COUNT(*) FROM subscriptions WHERE stripe_subscription_id IS NOT NULL AND status = 'active' AND created_at > ${window(d)})::int AS paid_new_${d}`);
  }
  parts.push(`(SELECT COUNT(*) FROM subscriptions WHERE stripe_subscription_id IS NOT NULL AND status = 'active')::int AS paid_active`);
  parts.push(`(SELECT COUNT(*) FROM pro_profiles)::int AS pros_total`);
  parts.push(`(SELECT COUNT(*) FROM pro_profiles WHERE claim_status = 'claimed')::int AS pros_claimed`);
  parts.push(`(SELECT COUNT(*) FROM shops)::int AS shops_total`);
  parts.push(`(SELECT COUNT(*) FROM listing_reports WHERE status = 'open')::int AS reports_open`);
  parts.push(`(SELECT COUNT(*) FROM shop_claims WHERE status = 'pending')::int AS shop_claims_pending`);
  parts.push(`(SELECT COUNT(*) FROM profile_claims WHERE status = 'pending')::int AS profile_claims_pending`);
  parts.push(`(SELECT MIN(created_at) FROM search_events) AS search_tracking_started`);
  try { return db.prepare(FRESH + 'SELECT ' + parts.join(', ')).get() || {}; } catch (err) {
    console.error('[marketplace-events] funnel failed', String(err && err.message || err));
    return null;
  }
}

function topSearches(days = 30, limit = 10) {
  try {
    return db.prepare(FRESH + `SELECT category, place, COUNT(*)::int AS n, COUNT(*) FILTER (WHERE result_count = 0)::int AS empty
      FROM search_events WHERE created_at > CURRENT_TIMESTAMP - INTERVAL '${Number(days)} days' AND (category <> '' OR place <> '')
      GROUP BY 1, 2 ORDER BY n DESC LIMIT ${Number(limit)}`).all();
  } catch (_) { return []; }
}

// Tables the overview reads. A table missing in production (an unapplied migration) is reported by name
// instead of silently failing the whole overview.
const REQUIRED_TABLES = ['search_events', 'pro_events', 'shop_events', 'listing_reports', 'shop_claims', 'profile_claims', 'subscriptions', 'users', 'pro_profiles', 'shops'];
function missingTables() {
  try {
    const row = db.prepare(FRESH + 'SELECT ' + REQUIRED_TABLES.map((t, i) => `to_regclass('public.${t}') IS NULL AS m${i}`).join(', ')).get() || {};
    return REQUIRED_TABLES.filter((_, i) => row['m' + i] === true || row['m' + i] === 't' || row['m' + i] === 1);
  } catch (_) { return []; }
}

module.exports = { recordSearch, funnel, topSearches, missingTables, REQUIRED_TABLES };
