'use strict';
// Where a signed-in account lands, and which "return to" paths are safe to honor.
//
// - Owners of at least one Tovara-verified (claimed) business land on My Business (/dashboard/shop).
//   This includes owners who also have a professional profile; they switch to it from My Business.
// - Professionals land on their pro dashboard; everyone else on the customer dashboard.
// - Administrators are not redirected to the admin console automatically; they reach it from their
//   account menu. Their landing follows the same rules above.
//
// Shop ownership is checked against the database on every call (claim approved by an administrator,
// owner_user_id set), never from anything the browser sends.
const db = require('../db');

function ownsVerifiedBusiness(userId) {
  if (!userId) return false;
  try {
    return Boolean(db.prepare("SELECT 1 AS ok FROM shops WHERE owner_user_id = ? AND claim_status = 'claimed' LIMIT 1").get(userId));
  } catch (_) {
    return false; // Never block sign-in on this lookup; fall back to the role-based landing.
  }
}

function homeFor(user) {
  if (!user) return '/login';
  if (ownsVerifiedBusiness(user.id)) return '/dashboard/shop';
  return user.role === 'pro' ? '/dashboard/pro' : '/dashboard/customer';
}

// A same-site path we may send someone back to after sign-in. Rejects other sites (//host, /\host),
// control characters, and pages that would loop or undo the sign-in.
function safeNext(value) {
  const path = String(value || '').trim();
  if (!path || path.length > 1000) return '';
  if (!path.startsWith('/') || path.startsWith('//') || path.startsWith('/\\')) return '';
  if (/[\u0000-\u001f\u007f\\]/.test(path)) return '';
  try {
    const u = new URL(path, 'https://tovara.invalid');
    if (u.origin !== 'https://tovara.invalid') return '';
    if (/^\/(login|signup|logout|forgot-password|reset-password)(\/|$)/.test(u.pathname)) return '';
    return u.pathname + u.search + u.hash;
  } catch (_) {
    return '';
  }
}

module.exports = { homeFor, safeNext, ownsVerifiedBusiness };
