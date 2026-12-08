'use strict';
// Administrator two-step sign-in: TOTP authenticator app (RFC 6238, via the maintained `otpauth` library) plus
// single-use recovery codes. Applies to administrator pages only; customers, professionals and business owners
// never see it.
//
// - Off unless ADMIN_MFA_REQUIRED=1. While off, admins can still set it up and test it at /account/security.
// - When on, every admin page needs (a) an enrolled authenticator and (b) this sign-in session verified within
//   ADMIN_MFA_MAX_AGE_HOURS (default 12). Missing key while required = admin pages refuse (fail closed).
// - The secret is encrypted with AES-256-GCM (ADMIN_MFA_KEY, 32 bytes, base64), bound to the user id.
// - A code works once (last accepted 30-second step is stored); 5 failures in 15 minutes pause verification.
// - Enrolling, resetting or regenerating codes signs the account out of every other session.
const crypto = require('node:crypto');
const db = require('../db');

const FRESH = 'WITH fresh_read AS (SELECT 1) ';
const ISSUER = 'Tovara';
const PERIOD = 30;
const MAX_FAILURES = 5;
const FAILURE_WINDOW_MINUTES = 15;
const RECOVERY_CODES = 10;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I

const required = (env = process.env) => env.ADMIN_MFA_REQUIRED === '1';
function key(env = process.env) {
  const k = Buffer.from(String(env.ADMIN_MFA_KEY || ''), 'base64');
  return k.length === 32 ? k : null;
}
const configured = (env = process.env) => Boolean(key(env));
function maxAgeMs(env = process.env) {
  const h = Number(env.ADMIN_MFA_MAX_AGE_HOURS || 12);
  return (Number.isFinite(h) && h > 0 && h <= 720 ? h : 12) * 3600 * 1000;
}

function encrypt(userId, plain, env) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(env), iv);
  c.setAAD(Buffer.from(`admin-mfa:${Number(userId)}`));
  const ct = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), ct.toString('base64')].join(':');
}
function decrypt(userId, stored, env) {
  const [v, iv, tag, ct] = String(stored || '').split(':');
  if (v !== 'v1') throw new Error('Unknown secret format');
  const d = crypto.createDecipheriv('aes-256-gcm', key(env), Buffer.from(iv, 'base64'));
  d.setAAD(Buffer.from(`admin-mfa:${Number(userId)}`));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(ct, 'base64')), d.final()]).toString('utf8');
}
const normalizeRecovery = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const recoveryHash = (userId, code, env) => crypto.createHmac('sha256', key(env)).update(`admin-mfa-recovery:${Number(userId)}:${normalizeRecovery(code)}`).digest('hex');
function newRecoveryCode() {
  let s = '';
  for (const b of crypto.randomBytes(10)) s += ALPHABET[b % ALPHABET.length];
  return `${s.slice(0, 5)}-${s.slice(5)}`;
}

function createAdminMfa({ env = process.env, now = () => Date.now(), otpauth = null } = {}) {
  const OTPAuth = otpauth || require('otpauth');
  const totp = (user, secret) => new OTPAuth.TOTP({ issuer: ISSUER, label: String(user.email || `admin-${user.id}`), algorithm: 'SHA1', digits: 6, period: PERIOD, secret: OTPAuth.Secret.fromBase32(secret) });

  const record = (userId) => db.prepare(FRESH + 'SELECT user_id, secret_enc, enrolled_at, last_used_step FROM public.admin_mfa WHERE user_id = ?').get(Number(userId)) || null;
  function sessionVerifiedAt(token) {
    const r = db.prepare(FRESH + 'SELECT mfa_verified_at FROM public.sessions WHERE token = ? AND expires_at > CURRENT_TIMESTAMP').get(String(token || ''));
    return r && r.mfa_verified_at ? new Date(r.mfa_verified_at) : null;
  }
  function audit(userId, event, detail = {}) {
    db.prepare('INSERT INTO public.admin_mfa_audit (user_id, event, detail) VALUES (?, ?, ?::jsonb)').run(Number(userId), event, JSON.stringify(detail));
  }
  const remainingCodes = (userId) => Number((db.prepare(FRESH + 'SELECT COUNT(*)::int AS n FROM public.admin_mfa_recovery_codes WHERE user_id = ? AND used_at IS NULL').get(Number(userId)) || {}).n) || 0;
  function locked(userId) {
    const r = db.prepare(FRESH + `SELECT COUNT(*)::int AS n FROM public.admin_mfa_audit WHERE user_id = ? AND event IN ('code_rejected', 'recovery_rejected')
      AND created_at > CURRENT_TIMESTAMP - make_interval(mins => ?)
      AND created_at > COALESCE((SELECT max(created_at) FROM public.admin_mfa_audit WHERE user_id = ? AND event IN ('verified', 'recovery_used', 'enrolled')), '-infinity'::timestamptz)`)
      .get(Number(userId), FAILURE_WINDOW_MINUTES, Number(userId));
    return (Number(r && r.n) || 0) >= MAX_FAILURES;
  }

  // 'ok' | 'enroll' | 'verify' | 'unavailable'. Only meaningful for accounts that already hold an admin grant.
  function state(user, session) {
    if (!required(env)) return 'ok';
    if (!configured(env)) return 'unavailable';
    const r = record(user.id);
    if (!r || !r.enrolled_at) return 'enroll';
    const at = sessionVerifiedAt(session && session.token);
    return at && now() - at.getTime() <= maxAgeMs(env) ? 'ok' : 'verify';
  }
  function summary(user, session) {
    const r = configured(env) ? record(user.id) : null;
    const at = sessionVerifiedAt(session && session.token);
    return { required: required(env), configured: configured(env), enrolled: Boolean(r && r.enrolled_at), pending: Boolean(r && !r.enrolled_at),
      enrolledAt: r && r.enrolled_at, remaining: r && r.enrolled_at ? remainingCodes(user.id) : 0,
      verifiedAt: at, verifiedRecently: Boolean(at && now() - at.getTime() <= maxAgeMs(env)) };
  }

  // A valid, not-yet-used TOTP code -> its step; otherwise null. Does not record anything.
  function matchStep(user, row, code) {
    const token = String(code || '').replace(/\D/g, '');
    if (!/^\d{6}$/.test(token)) return null;
    const t = totp(user, decrypt(user.id, row.secret_enc, env));
    const delta = t.validate({ token, timestamp: now(), window: 1 });
    if (delta === null) return null;
    const step = Math.floor(now() / 1000 / PERIOD) + delta;
    return row.last_used_step != null && step <= Number(row.last_used_step) ? null : step;
  }
  const markSession = (token) => db.prepare('UPDATE public.sessions SET mfa_verified_at = CURRENT_TIMESTAMP WHERE token = ?').run(String(token));
  function revokeOtherSessions(userId, keepToken, reason) {
    const gone = db.prepare('DELETE FROM public.sessions WHERE user_id = ? AND token <> ? RETURNING token').all(Number(userId), String(keepToken || ''));
    audit(userId, 'sessions_revoked', { count: gone.length, reason });
    return gone.length;
  }
  function issueRecoveryCodes(userId) {
    db.prepare('DELETE FROM public.admin_mfa_recovery_codes WHERE user_id = ?').run(Number(userId));
    const codes = Array.from({ length: RECOVERY_CODES }, newRecoveryCode);
    for (const c of codes) db.prepare('INSERT INTO public.admin_mfa_recovery_codes (user_id, code_hash) VALUES (?, ?)').run(Number(userId), recoveryHash(userId, c, env));
    return codes;
  }
  async function qrSvg(uri) {
    try { return await require('qrcode').toString(uri, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }); } catch (_) { return ''; }
  }

  // Setup: a new secret is kept pending until the first code is confirmed. An enrolled authenticator is never replaced here.
  async function startEnrollment(user) {
    if (!configured(env)) return { ok: false, reason: 'not_configured' };
    const existing = record(user.id);
    if (existing && existing.enrolled_at) return { ok: false, reason: 'already_enrolled' };
    const secret = new OTPAuth.Secret({ size: 20 }).base32;
    db.prepare(`INSERT INTO public.admin_mfa (user_id, secret_enc) VALUES (?, ?)
      ON CONFLICT (user_id) DO UPDATE SET secret_enc = EXCLUDED.secret_enc, last_used_step = NULL, updated_at = CURRENT_TIMESTAMP WHERE public.admin_mfa.enrolled_at IS NULL`).run(Number(user.id), encrypt(user.id, secret, env));
    audit(user.id, 'enrollment_started');
    return { ok: true };
  }
  async function pendingSetup(user) {
    if (!configured(env)) return null;
    const r = record(user.id);
    if (!r || r.enrolled_at) return null;
    const secret = decrypt(user.id, r.secret_enc, env);
    const uri = totp(user, secret).toString();
    return { secret: secret.replace(/(.{4})/g, '$1 ').trim(), uri, qr: await qrSvg(uri) };
  }
  function confirmEnrollment(user, session, code) {
    if (!configured(env)) return { ok: false, reason: 'not_configured' };
    const r = record(user.id);
    if (!r || r.enrolled_at) return { ok: false, reason: 'no_setup' };
    if (locked(user.id)) return { ok: false, reason: 'locked' };
    const step = matchStep(user, r, code);
    if (step === null) { audit(user.id, 'code_rejected', { during: 'setup' }); return { ok: false, reason: 'wrong_code' }; }
    const done = db.prepare('UPDATE public.admin_mfa SET enrolled_at = CURRENT_TIMESTAMP, last_used_step = ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ? AND enrolled_at IS NULL RETURNING user_id').get(step, Number(user.id));
    if (!done) return { ok: false, reason: 'no_setup' };
    const codes = issueRecoveryCodes(user.id);
    markSession(session.token);
    audit(user.id, 'enrolled');
    revokeOtherSessions(user.id, session.token, 'enrolled');
    return { ok: true, codes };
  }
  // Verify this session with an authenticator code or a recovery code.
  function verify(user, session, input) {
    if (!configured(env)) return { ok: false, reason: 'not_configured' };
    const r = record(user.id);
    if (!r || !r.enrolled_at) return { ok: false, reason: 'not_enrolled' };
    if (locked(user.id)) { audit(user.id, 'locked'); return { ok: false, reason: 'locked' }; }
    const raw = String(input || '').trim();
    if (/[A-Za-z]/.test(raw) || normalizeRecovery(raw).length === 10) {
      const used = db.prepare('UPDATE public.admin_mfa_recovery_codes SET used_at = CURRENT_TIMESTAMP WHERE user_id = ? AND code_hash = ? AND used_at IS NULL RETURNING id')
        .get(Number(user.id), recoveryHash(user.id, raw, env));
      if (!used) { audit(user.id, 'recovery_rejected'); return { ok: false, reason: 'wrong_code' }; }
      markSession(session.token);
      const remaining = remainingCodes(user.id);
      audit(user.id, 'recovery_used', { remaining });
      return { ok: true, method: 'recovery', remaining };
    }
    const step = matchStep(user, r, raw);
    // Atomic replay guard: two requests with the same code cannot both pass.
    const accepted = step !== null && db.prepare('UPDATE public.admin_mfa SET last_used_step = ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ? AND (last_used_step IS NULL OR last_used_step < ?) RETURNING user_id').get(step, Number(user.id), step);
    if (!accepted) { audit(user.id, 'code_rejected'); return { ok: false, reason: 'wrong_code' }; }
    markSession(session.token);
    audit(user.id, 'verified');
    return { ok: true, method: 'totp' };
  }
  // Regenerate recovery codes: needs a fresh authenticator code. Other sessions are signed out.
  function regenerateCodes(user, session, code) {
    const r = record(user.id);
    if (!configured(env) || !r || !r.enrolled_at) return { ok: false, reason: 'not_enrolled' };
    if (locked(user.id)) return { ok: false, reason: 'locked' };
    const v = verify(user, session, String(code || '').replace(/\D/g, '').slice(0, 6));
    if (!v.ok) return v;
    const codes = issueRecoveryCodes(user.id);
    audit(user.id, 'recovery_regenerated');
    revokeOtherSessions(user.id, session.token, 'recovery_regenerated');
    return { ok: true, codes };
  }
  // Remove the authenticator (lost phone after signing in with a recovery code, or switching apps). Needs a current
  // authenticator or recovery code; signs the account out everywhere, including this session.
  function reset(user, session, code) {
    const r = record(user.id);
    if (!configured(env) || !r || !r.enrolled_at) return { ok: false, reason: 'not_enrolled' };
    const v = verify(user, session, code);
    if (!v.ok) return v;
    db.prepare('DELETE FROM public.admin_mfa WHERE user_id = ?').run(Number(user.id));
    audit(user.id, 'reset');
    db.prepare('DELETE FROM public.sessions WHERE user_id = ?').run(Number(user.id));
    return { ok: true };
  }

  return { state, summary, startEnrollment, pendingSetup, confirmEnrollment, verify, regenerateCodes, reset, revokeOtherSessions, remainingCodes };
}

module.exports = { createAdminMfa, required, configured, maxAgeMs, encrypt, decrypt, recoveryHash, normalizeRecovery, newRecoveryCode, MAX_FAILURES };
