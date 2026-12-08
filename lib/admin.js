'use strict';

const db = require('../db');
const { redirect, send } = require('./http');

function hasAdminAccess(currentUser, session) {
  if (!currentUser || !session?.token) return false;
  // WITH deliberately bypasses both SELECT-only DB caches. Revoked grants and
  // sessions must take effect even on another running application instance.
  return Boolean(db.prepare(`WITH admin_access AS (
    SELECT a.user_id FROM public.admin_accounts a
    JOIN public.sessions s ON s.user_id = a.user_id
    WHERE a.user_id = ? AND s.token = ? AND s.expires_at > CURRENT_TIMESTAMP
  ) SELECT user_id FROM admin_access`).get(currentUser.id, session.token));
}

function requireAdmin(ctx) {
  if (!ctx.currentUser || !ctx.session?.token) {
    redirect(ctx.res, '/login');
    return false;
  }
  if (!hasAdminAccess(ctx.currentUser, ctx.session)) {
    send(ctx.res, '<h1>403 — administrator access required</h1>', 403);
    return false;
  }
  // Second step for administrators (lib/admin-mfa.js). Off unless ADMIN_MFA_REQUIRED=1.
  const env = (typeof process === 'object' && process && process.env) || {};
  if (env.ADMIN_MFA_REQUIRED !== '1') return true;
  const state = adminMfa().state(ctx.currentUser, ctx.session);
  if (state === 'ok') return true;
  if (state === 'unavailable') {
    send(ctx.res, '<h1>503 — administrator sign-in verification is required but not configured</h1>', 503);
    return false;
  }
  const next = encodeURIComponent(safeAdminNext(ctx.req && ctx.req.url));
  redirect(ctx.res, state === 'enroll' ? `/account/security?setup=1&next=${next}` : `/account/security/verify?next=${next}`);
  return false;
}

let mfa = null;
function adminMfa() { return mfa || (mfa = require('./admin-mfa').createAdminMfa()); }
// Only admin and account-security paths are valid return targets after verification.
function safeAdminNext(url) {
  const u = String(url || '');
  return /^\/(admin|account\/security)(\/|\?|$)/.test(u) && !u.startsWith('//') && !/[\\\r\n]/.test(u) ? u.slice(0, 500) : '/admin';
}

module.exports = { hasAdminAccess, requireAdmin, safeAdminNext };
