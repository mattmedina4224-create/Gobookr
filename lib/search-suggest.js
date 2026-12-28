'use strict';
// Suggestions for the What box. Trades and services come from in-memory vocabulary (no database). Names need the
// database: at most two small queries (4 professionals, 3 businesses), only for 2+ characters, and the endpoint
// is cached at the edge, so typing does not translate into a query per keystroke.
const db = require('../db');
const catalog = require('./service-catalog');
const { suggest: suggestServices } = require('../public/specialty-suggestions');
const searchQuery = require('./search-query');
const { visibleProsSql } = require('./search-engine');
const { PROFESSIONAL_CATEGORIES } = require('./pro-categories');
const { resolveSearchCenter } = require('./geo-search');

const PLURAL = { barber: 'Barbers', stylist: 'Hairstylists', colorist: 'Colorists', nail_technician: 'Nail technicians', eyelash_technician: 'Lash technicians', eyebrow_technician: 'Brow specialists', waxing_specialist: 'Waxing specialists', tattoo_artist: 'Tattoo artists', massage_therapist: 'Massage therapists', makeup_artist: 'Makeup artists', wedding_services: 'Wedding beauty pros', esthetician: 'Estheticians', permanent_makeup_artist: 'Permanent makeup artists', threading_specialist: 'Threading specialists', spray_tan_specialist: 'Spray tan specialists' };
const CATEGORY_LABEL = new Map(PROFESSIONAL_CATEGORIES.map((c) => [c.value, c.label]));

function escapeLikePrefix(text) { return String(text).replace(/[\\%_]/g, (c) => '\\' + c); }

function professions(q) {
  const norm = searchQuery.normalize(q);
  if (norm.length < 2) return [];
  const out = [];
  for (const [value, phrases] of Object.entries(searchQuery.PROFESSION_PHRASES)) {
    if (!CATEGORY_LABEL.has(value)) continue;
    const label = PLURAL[value] || CATEGORY_LABEL.get(value);
    const names = [label, CATEGORY_LABEL.get(value), ...phrases].map((p) => searchQuery.normalize(p));
    let score = 0;
    for (const name of names) {
      if (name === norm) score = Math.max(score, 100);
      else if (name.startsWith(norm)) score = Math.max(score, 80 - Math.min(20, name.length - norm.length));
      else if (name.split(' ').some((w) => w.startsWith(norm))) score = Math.max(score, 40);
    }
    if (score) out.push({ value, label, score });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 3).map(({ value, label }) => ({ value, label }));
}

function services(q) {
  let labels = suggestServices(catalog.entries, q, 6);
  let corrected = '';
  if (!labels.length) {
    const fix = searchQuery.correct(q);
    if (fix) { labels = suggestServices(catalog.entries, fix, 6); if (labels.length) corrected = fix; }
  }
  const byLabel = new Map(catalog.entries.map((e) => [e.label, e.category]));
  return { corrected, items: labels.map((label) => ({ label, trade: PLURAL[byLabel.get(label)] || '' })) };
}

function stateBias(near) {
  if (!near) return '';
  try { const center = resolveSearchCenter(near); return center ? center.state : ''; } catch (_) { return ''; }
}

function names(q, near) {
  const clean = String(q || '').trim().replace(/^@+/, '');
  if (clean.length < 2 || /^\d+$/.test(clean)) return { pros: [], businesses: [] };
  const prefix = escapeLikePrefix(clean) + '%'; const wordPrefix = '% ' + escapeLikePrefix(clean) + '%';
  const state = stateBias(near);
  let pros = []; let businesses = [];
  try {
    pros = db.prepare(`SELECT pro_profiles.id, pro_profiles.business_name AS name, pro_profiles.city, pro_profiles.state, pro_profiles.workplace_name FROM pro_profiles LEFT JOIN subscriptions search_sub ON search_sub.pro_id = pro_profiles.id WHERE ${visibleProsSql()} AND (pro_profiles.business_name LIKE ? ESCAPE '\\' OR pro_profiles.business_name LIKE ? ESCAPE '\\' OR pro_profiles.professional_handle LIKE ? ESCAPE '\\') ORDER BY (UPPER(pro_profiles.state) = ?) DESC, (pro_profiles.business_name LIKE ? ESCAPE '\\') DESC, LENGTH(pro_profiles.business_name), pro_profiles.id DESC LIMIT 4`)
      .all(prefix, wordPrefix, prefix, state, prefix);
  } catch (err) { console.error('Name suggestions unavailable', err && err.message); }
  try {
    // Name prefixes use the lower(name) index as a range scan; word-inside matches ("... Steadyhand") are
    // limited to the customer's state (indexed), so this never reads all 70k businesses.
    const lower = clean.toLowerCase(); const upperBound = lower.slice(0, -1) + String.fromCharCode(lower.charCodeAt(lower.length - 1) + 1);
    businesses = db.prepare(`SELECT id, name, city, state FROM shops WHERE COALESCE(operational_status, 'uncertain') <> 'closed' AND ${require('./shop-approval').publicSql('shops')} AND ((LOWER(name) >= ? AND LOWER(name) < ? AND name LIKE ? ESCAPE '\\')${state ? " OR (UPPER(state) = ? AND name LIKE ? ESCAPE '\\')" : ''}) ORDER BY (UPPER(state) = ?) DESC, (name LIKE ? ESCAPE '\\') DESC, LENGTH(name), id DESC LIMIT 3`)
      .all(...[lower, upperBound, prefix, ...(state ? [state, wordPrefix] : []), state, prefix]);
  } catch (err) { console.error('Business suggestions unavailable', err && err.message); }
  const place = (row) => [row.city, row.state].filter(Boolean).join(', ');
  return {
    pros: pros.map((row) => ({ label: row.name, detail: [row.workplace_name && row.workplace_name !== row.name ? row.workplace_name : '', place(row)].filter(Boolean).join(' · '), href: '/pro/' + Number(row.id) })),
    businesses: businesses.map((row) => ({ label: row.name, detail: place(row), href: '/shop/' + Number(row.id) })),
  };
}

function suggest(q, { near = '' } = {}) {
  const query = String(q || '').trim().slice(0, 60);
  if (query.length < 2) return { q: query, professions: [], services: [], pros: [], businesses: [] };
  const svc = services(query);
  const who = names(query, near);
  return { q: query, corrected: svc.corrected, professions: professions(query), services: svc.items, pros: who.pros, businesses: who.businesses };
}

module.exports = { suggest, professions, services };
