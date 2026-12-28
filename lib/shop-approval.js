'use strict';
// A business created at sign-up stays private until an administrator approves it. Imported listings are always
// 'approved' here and change hands through shop_claims instead.
//
// Every public query that reads `shops` must add publicSql(alias).

const db = require('../db');
const { escapeHtml } = require('./util');

const FRESH = 'WITH fresh_read AS (SELECT 1) ';
const MAX_PENDING_CLAIMS = 3;
const METHODS = { business_contact: 'Business email or phone', booking_profile: 'Business website or booking page', social_account: 'Business social account', license: 'Business license', other: 'Other proof' };

// Before the migration there is no approval column and every page is an existing one. Only "yes" is remembered for
// good, so a running instance notices the migration within a minute.
let ready = false; let checkedAt = 0;
function supported() {
  if (ready || Date.now() - checkedAt < 60000) return ready;
  checkedAt = Date.now();
  try { ready = Boolean((db.prepare(FRESH + "SELECT 1 AS approval_ready FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'shops' AND column_name = 'approval_status'").get() || {}).approval_ready); } catch (_) { ready = false; }
  return ready;
}
const publicSql = (alias = 'shops') => (supported() ? `${alias}.approval_status = 'approved'` : 'TRUE');
const isApproved = (shop) => !shop || shop.approval_status == null || shop.approval_status === 'approved';

// ---- proof ---------------------------------------------------------------------------------------------------------
function readProof(body) {
  const method = String(body && body.verification_method || '').trim();
  const evidence = String(body && body.verification_evidence || '').trim().slice(0, 1000);
  return Object.hasOwn(METHODS, method) && evidence.length >= 3 ? `${METHODS[method]}: ${evidence}` : '';
}
const proofFields = (values = {}) => `<div class="field"><label for="verification_method">How can we verify you?</label><select id="verification_method" name="verification_method" required><option value="">Choose one</option>${Object.entries(METHODS).map(([value, label]) => `<option value="${value}"${values.verification_method === value ? ' selected' : ''}>${label}</option>`).join('')}</select></div><div class="field"><label for="verification_evidence">Verification details</label><textarea id="verification_evidence" name="verification_evidence" rows="4" maxlength="1000" required placeholder="Paste a public link or explain how Tovara can verify that you own or manage this business.">${escapeHtml(String(values.verification_evidence || ''))}</textarea></div>`;

// ---- duplicates ----------------------------------------------------------------------------------------------------
const plain = (value) => String(value || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const squash = (value) => plain(value).replace(/[^a-z0-9]/g, '');
function nameKey(value) {
  const words = plain(value).replace(/['’]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter((w) => !/^(the|llc|inc|corp|ltd|co|company|pllc)$/.test(w));
  return words.join('') || squash(value);
}
const zip5 = (value) => (String(value || '').match(/^\d{5}/) || [''])[0];
const phoneKey = (value) => String(value || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
// "1109 South Pearl St." and "1109 S Pearl Street, Unit B" are the same door: number plus the first real street word.
function streetKey(value) {
  const words = plain(value).replace(/[^a-z0-9]+/g, ' ').trim().split(' ');
  if (!/^\d/.test(words[0] || '')) return '';
  const street = words.slice(1).find((w) => !/^(n|s|e|w|ne|nw|se|sw|north|south|east|west)$/.test(w));
  return street ? words[0] + '|' + street : '';
}
function compare(a, b) {
  const nameA = nameKey(a.name); const nameB = nameKey(b.name);
  const sameName = Boolean(nameA) && nameA === nameB;
  const similarName = sameName || (Math.min(nameA.length, nameB.length) >= 5 && (nameA.includes(nameB) || nameB.includes(nameA)));
  const doorA = streetKey(a.street_address); const doorB = streetKey(b.street_address);
  const sameZip = zip5(a.zip_code) !== '' && zip5(a.zip_code) === zip5(b.zip_code);
  const sameDoor = doorA !== '' && doorA === doorB && (sameZip || squash(a.city) === squash(b.city));
  const samePhone = phoneKey(a.phone).length === 10 && phoneKey(a.phone) === phoneKey(b.phone);
  const reasons = [sameName ? 'Same name' : similarName ? 'Similar name' : '', sameDoor ? 'Same address' : '', samePhone ? 'Same phone' : '', sameName && sameZip && !sameDoor ? 'Same ZIP code' : ''].filter(Boolean);
  // Strong = almost certainly the same shop. Two known, different addresses mean two locations, not a duplicate.
  const strong = (similarName && (sameDoor || samePhone)) || (sameName && sameZip && (!doorA || !doorB));
  return { reasons, strong, related: strong || sameName || sameDoor || samePhone };
}
// Bounded lookup: same state, and the same city or ZIP, with a matching name, street number or phone.
function findMatches(shop, excludeId = 0) {
  const key = nameKey(shop.name).slice(0, 10); const phone = phoneKey(shop.phone);
  const number = (streetKey(shop.street_address).split('|')[0] || '').replace(/[^a-z0-9]/g, '');
  if (!key || !shop.state) return [];
  const rows = db.prepare(FRESH + `SELECT s.id, s.name, s.city, s.state, s.zip_code, s.street_address, s.phone, s.claim_status, s.owner_user_id${supported() ? ', s.approval_status' : ''}
    FROM shops s WHERE UPPER(s.state) = ? AND s.id <> ? AND COALESCE(s.operational_status, 'uncertain') <> 'closed'
      AND (LOWER(s.city) = LOWER(?) OR (? <> '' AND s.zip_code LIKE ? || '%'))
      AND (REGEXP_REPLACE(REGEXP_REPLACE(REPLACE(LOWER(s.name), '&', 'and'), '^the ', ''), '[^a-z0-9]', '', 'g') LIKE '%' || ? || '%'
        OR (? <> '' AND s.street_address LIKE ? || ' %')
        OR (? <> '' AND RIGHT(REGEXP_REPLACE(COALESCE(s.phone, ''), '[^0-9]', '', 'g'), 10) = ?))
    ORDER BY s.id LIMIT 100`).all(String(shop.state).toUpperCase(), Number(excludeId) || 0, shop.city || '', zip5(shop.zip_code), zip5(shop.zip_code), key, number, number, phone.length === 10 ? phone : '', phone);
  return rows.map((row) => ({ ...row, ...compare(shop, row) })).filter((row) => row.related)
    .sort((a, b) => Number(b.strong) - Number(a.strong) || b.reasons.length - a.reasons.length || Number(a.id) - Number(b.id)).slice(0, 5);
}

// ---- review queue --------------------------------------------------------------------------------------------------
const REVIEW = `SELECT s.id, s.name, s.city, s.state, s.zip_code, s.street_address, s.suite, s.phone, s.website_url, s.approval_status, s.approval_evidence, s.approval_requested_at, s.approval_reviewed_at, s.approval_note,
      u.id AS owner_id, u.name AS owner_name, u.email AS owner_email, u.created_at AS owner_since
    FROM shops s LEFT JOIN users u ON u.id = s.owner_user_id WHERE s.approval_status`;
const queue = (status = 'pending', limit = 20) => (supported() ? db.prepare(FRESH + REVIEW + ' = ? ORDER BY s.approval_requested_at ASC NULLS FIRST, s.id LIMIT ?').all(status === 'rejected' ? 'rejected' : 'pending', limit) : []);
const reviewItem = (id) => (supported() && db.prepare(FRESH + REVIEW + " <> 'approved' AND s.id = ?").get(id)) || null;
// Only the reviewer's own click changes a page, and only while it is still waiting, so two reviewers cannot disagree silently.
const approve = (shopId, adminId) => db.prepare(`UPDATE shops SET approval_status = 'approved', approval_reviewed_at = CURRENT_TIMESTAMP, approval_reviewed_by = ?, approval_note = NULL, updated_at = CURRENT_TIMESTAMP
  WHERE id = ? AND approval_status IN ('pending', 'rejected') AND owner_user_id IS NOT NULL RETURNING id, name, owner_user_id`).get(adminId, shopId) || null;
const reject = (shopId, adminId, note) => db.prepare(`UPDATE shops SET approval_status = 'rejected', approval_reviewed_at = CURRENT_TIMESTAMP, approval_reviewed_by = ?, approval_note = ?, updated_at = CURRENT_TIMESTAMP
  WHERE id = ? AND approval_status = 'pending' RETURNING id, name, owner_user_id`).get(adminId, note, shopId) || null;
const resubmit = (shopId, ownerId, evidence) => db.prepare(`UPDATE shops SET approval_status = 'pending', approval_evidence = ?, approval_requested_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
  WHERE id = ? AND owner_user_id = ? AND approval_status IN ('pending', 'rejected') RETURNING id`).get(evidence, shopId, ownerId) || null;

// ---- ownership claims ----------------------------------------------------------------------------------------------
// Why this account may not ask for this page, or '' when it may.
function claimProblem(userId, shopId) {
  const row = db.prepare(FRESH + `SELECT (SELECT COUNT(*) FROM shops WHERE owner_user_id = ? AND claim_status = 'claimed')::int AS owned,
    (SELECT COUNT(*) FROM shop_claims WHERE claimant_user_id = ? AND status = 'pending' AND shop_id <> ?)::int AS waiting`).get(userId, userId, shopId) || {};
  if (Number(row.owned) > 0) return 'This account already manages a business. Contact Tovara to add another location.';
  if (Number(row.waiting) >= MAX_PENDING_CLAIMS) return `You already have ${MAX_PENDING_CLAIMS} claims waiting. We’ll review those first.`;
  return '';
}

module.exports = { METHODS, MAX_PENDING_CLAIMS, supported, publicSql, isApproved, readProof, proofFields, compare, findMatches, queue, reviewItem, approve, reject, resubmit, claimProblem };
