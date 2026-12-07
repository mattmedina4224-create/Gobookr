'use strict';
// Business analytics for My Business. Real recorded events only:
// - shop_events: views of the public business page and clicks on its Book button.
// - pro_events with source "shop-<id>": visits to a team member's profile that started on this business's page,
//   and booking clicks made during those visits. Recorded only from links on the business page, so these are
//   counted from the day that tagging shipped; earlier visits can't be attributed and are not estimated.
// Three aggregate queries per report, each bounded by date and by this business (and its team's ids).
// Nothing about appointments, bookings or revenue is claimed: Tovara only sees the outbound click.

const db = require('../db');
const FRESH = 'WITH fresh_read AS (SELECT 1) ';
const RANGES = [7, 30, 90];
const TZ = 'America/Denver';

function days(n) {
  const out = []; const now = Date.now();
  for (let i = n - 1; i >= 0; i -= 1) out.push(new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(now - i * 86400000)));
  return out;
}
const dayKey = (d) => (typeof d === 'string' ? d.slice(0, 10) : new Date(d).toISOString().slice(0, 10));

function report(shopId, teamProIds = [], rangeDays = 30) {
  const range = RANGES.includes(Number(rangeDays)) ? Number(rangeDays) : 30;
  const source = `shop-${Number(shopId)}`;
  const ids = [...new Set(teamProIds.map(Number).filter(Number.isInteger))].slice(0, 200).join(',');
  try {
    // Business page: daily counts for this period and the one before it (for the comparison).
    const shopRows = db.prepare(FRESH + `SELECT event_type, (created_at AT TIME ZONE '${TZ}')::date AS day, COUNT(*)::int AS n
      FROM shop_events WHERE shop_id = ? AND created_at > CURRENT_TIMESTAMP - make_interval(days => ?) GROUP BY 1, 2`).all(Number(shopId), range * 2);
    // Team profiles reached from this business page, per professional and per day.
    const teamRows = ids ? db.prepare(FRESH + `SELECT pro_id, event_type, (created_at AT TIME ZONE '${TZ}')::date AS day, COUNT(*)::int AS n
      FROM pro_events WHERE pro_id = ANY(string_to_array(?, ',')::bigint[]) AND source = ? AND created_at > CURRENT_TIMESTAMP - make_interval(days => ?)
      GROUP BY 1, 2, 3`).all(ids, source, range * 2) : [];
    const first = db.prepare(FRESH + `SELECT (SELECT MIN(created_at) FROM shop_events WHERE shop_id = ?) AS shop_first,
      ${ids ? `(SELECT MIN(created_at) FROM pro_events WHERE pro_id = ANY(string_to_array(?, ',')::bigint[]) AND source = ?)` : 'NULL'} AS team_first`).get(...(ids ? [Number(shopId), ids, source] : [Number(shopId)]));

    const current = days(range); const previous = new Set(days(range * 2).slice(0, range));
    const inCurrent = new Set(current);
    const byDay = Object.fromEntries(current.map((d) => [d, { views: 0, clicks: 0, teamViews: 0, teamClicks: 0 }]));
    const totals = { views: 0, clicks: 0, prevViews: 0, prevClicks: 0, teamViews: 0, teamClicks: 0, prevTeamViews: 0 };
    for (const r of shopRows) {
      const k = dayKey(r.day); const view = r.event_type === 'profile_view';
      if (inCurrent.has(k)) { byDay[k][view ? 'views' : 'clicks'] += Number(r.n); totals[view ? 'views' : 'clicks'] += Number(r.n); }
      else if (previous.has(k)) totals[view ? 'prevViews' : 'prevClicks'] += Number(r.n);
    }
    const members = {};
    for (const r of teamRows) {
      const k = dayKey(r.day); const view = r.event_type === 'profile_view';
      if (inCurrent.has(k)) {
        byDay[k][view ? 'teamViews' : 'teamClicks'] += Number(r.n);
        totals[view ? 'teamViews' : 'teamClicks'] += Number(r.n);
        const m = members[Number(r.pro_id)] || (members[Number(r.pro_id)] = { pro_id: Number(r.pro_id), views: 0, clicks: 0 });
        m[view ? 'views' : 'clicks'] += Number(r.n);
      } else if (previous.has(k) && view) totals.prevTeamViews += Number(r.n);
    }
    return {
      ok: true, range, totals,
      series: current.map((d) => ({ day: d, ...byDay[d] })),
      members: Object.values(members).sort((a, b) => b.views - a.views || b.clicks - a.clicks),
      shopFirst: first && first.shop_first ? new Date(first.shop_first) : null,
      teamFirst: first && first.team_first ? new Date(first.team_first) : null,
    };
  } catch (err) {
    console.error('[business-analytics] report failed', String(err && err.code || err && err.name || 'Error'));
    return { ok: false, range, totals: {}, series: [], members: [] };
  }
}

module.exports = { report, RANGES };
