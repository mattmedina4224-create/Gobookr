'use strict';
// Visitor reports about professional and business listings. Reports go to an admin queue; nothing changes
// on the listing automatically, and nothing about the reporter is stored beyond an optional reply address.
const db = require('../db');

const REASONS = [
  ['wrong_info', 'Wrong name, address or contact details'],
  ['closed', 'Closed or no longer works here'],
  ['booking_link', 'Booking link is broken or goes somewhere else'],
  ['not_their_work', 'Photos are not their own work'],
  ['duplicate', 'Duplicate listing'],
  ['impersonation', 'Someone is pretending to be this pro or business'],
  ['inappropriate', 'Inappropriate content'],
  ['other', 'Something else'],
];
const REASON_LABELS = Object.fromEntries(REASONS);
const STATUSES = new Set(['open', 'resolved', 'dismissed']);
const FRESH = 'WITH fresh_read AS (SELECT 1) ';

function findListing(type, id) {
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) return null;
  if (type === 'pro') {
    const row = db.prepare(FRESH + 'SELECT id, business_name AS name, city, state FROM pro_profiles WHERE id = ?').get(n);
    return row ? { type, id: n, name: row.name, place: [row.city, row.state].filter(Boolean).join(', '), href: `/pro/${n}` } : null;
  }
  if (type === 'shop') {
    const row = db.prepare(FRESH + `SELECT id, name, city, state FROM shops WHERE id = ? AND ${require('./shop-approval').publicSql('shops')}`).get(n);
    return row ? { type, id: n, name: row.name, place: [row.city, row.state].filter(Boolean).join(', '), href: `/shop/${n}` } : null;
  }
  return null;
}

function validEmail(value) {
  const v = String(value || '').trim();
  return !v || (v.length <= 200 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v));
}

function createReport({ type, id, reason, details = '', email = '', userId = null }) {
  const listing = findListing(type, id);
  if (!listing) return { ok: false, error: 'That listing could not be found.' };
  if (!REASON_LABELS[reason]) return { ok: false, error: 'Choose what is wrong with this listing.' };
  const text = String(details || '').trim().slice(0, 1000);
  if (reason === 'other' && text.length < 5) return { ok: false, error: 'Tell us what is wrong so we can check it.' };
  if (!validEmail(email)) return { ok: false, error: 'Enter a valid email address, or leave it blank.' };
  db.prepare('INSERT INTO listing_reports (listing_type, listing_id, reason, details, reporter_user_id, reporter_email) VALUES (?, ?, ?, ?, ?, ?)')
    .run(listing.type, listing.id, reason, text, userId || null, String(email || '').trim().toLowerCase());
  return { ok: true, listing };
}

function listReports(status = 'open', limit = 200) {
  const s = STATUSES.has(status) ? status : 'open';
  return db.prepare(FRESH + `SELECT r.*, COALESCE(p.business_name, s.name) AS listing_name, COALESCE(p.city, s.city) AS city, COALESCE(p.state, s.state) AS state,
      (SELECT COUNT(*) FROM listing_reports r2 WHERE r2.listing_type = r.listing_type AND r2.listing_id = r.listing_id)::int AS listing_report_count
    FROM listing_reports r
    LEFT JOIN pro_profiles p ON r.listing_type = 'pro' AND p.id = r.listing_id
    LEFT JOIN shops s ON r.listing_type = 'shop' AND s.id = r.listing_id
    WHERE r.status = ? ORDER BY r.created_at DESC LIMIT ${Number(limit)}`).all(s);
}

function setStatus(id, status, adminId, note = '') {
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0 || !STATUSES.has(status)) return false;
  db.prepare(`UPDATE listing_reports SET status = ?, admin_note = ?, reviewed_by = ?, reviewed_at = CASE WHEN ? = 'open' THEN NULL ELSE CURRENT_TIMESTAMP END WHERE id = ?`)
    .run(status, String(note || '').trim().slice(0, 1000), adminId || null, status, n);
  return true;
}

module.exports = { REASONS, REASON_LABELS, findListing, createReport, listReports, setStatus };
