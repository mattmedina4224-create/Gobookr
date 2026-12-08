'use strict';
// Administrator two-step sign-in (lib/admin-mfa.js) and the admin-function search_path migration, on PGlite (CI) or
// a real Postgres (TEST_PG_URL). Uses the real `otpauth` library to generate codes the way an authenticator app does.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { createRequire } = require('node:module');
const { Worker, MessageChannel, receiveMessageOnPort } = require('node:worker_threads');

function database() {
  const worker = process.env.TEST_PG_URL
    ? new Worker(path.join(__dirname, 'helpers/pg-url-worker.js'), { workerData: { url: process.env.TEST_PG_URL } })
    : new Worker(path.join(__dirname, 'helpers/claim-postgres-worker.js'));
  function call(op, sql, args = []) {
    const signalBuffer = new SharedArrayBuffer(4), { port1, port2 } = new MessageChannel();
    worker.postMessage({ op, sql, args, signalBuffer, responsePort: port2 }, [port2]);
    if (Atomics.wait(new Int32Array(signalBuffer), 0, 0, 60000) === 'timed-out') throw new Error('database timeout');
    const msg = receiveMessageOnPort(port1).message; port1.close();
    if (msg.error) { const err = new Error(msg.error); if (msg.code) err.code = msg.code; throw err; }
    return msg.value;
  }
  return { exec: (sql) => call('exec', sql), prepare: (sql) => ({ get: (...a) => call('get', sql, a), all: (...a) => call('all', sql, a), run: (...a) => call('run', sql, a) }),
    close: async () => { try { call('close', ''); } catch (_) {} await worker.terminate(); } };
}
const root = path.join(__dirname, '..');
const migration = (f) => fs.readFileSync(path.join(root, 'db/migrations', f), 'utf8');
const BASE = `
DO $$ BEGIN CREATE ROLE anon; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE authenticated; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE TABLE users (id BIGSERIAL PRIMARY KEY, email TEXT NOT NULL UNIQUE, role TEXT NOT NULL DEFAULT 'customer', name TEXT, password_hash TEXT);
CREATE TABLE sessions (token TEXT PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE, csrf_token TEXT NOT NULL DEFAULT 'x',
  expires_at TIMESTAMPTZ NOT NULL DEFAULT now() + interval '30 days', created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE admin_accounts (user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, granted_at TIMESTAMPTZ NOT NULL DEFAULT now());
INSERT INTO users (id, email) VALUES (1, 'admin@example.test'), (2, 'other@example.test');
INSERT INTO admin_accounts (user_id) VALUES (1);
INSERT INTO sessions (token, user_id) VALUES ('s-main', 1), ('s-laptop', 1), ('s-phone', 1), ('s-other', 2);`;

function loadMfa(db, env, clock) {
  const filename = path.join(root, 'lib/admin-mfa.js'), module = { exports: {} }, local = createRequire(filename);
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    module, exports: module.exports, Buffer, Date, JSON, Math, Number, String,
    process: { env },
    require: (n) => (n === '../db' ? db : local(n)),
  });
  return module.exports.createAdminMfa({ env, now: () => clock.t });
}

test('admin two-step sign-in: setup, verify, single-use codes, recovery, lockout, regenerate, reset and session revocation', async () => {
  const OTPAuth = require('otpauth');
  const db = database();
  try {
    db.exec(BASE);
    db.exec(migration('20261209_admin_mfa.sql'));
    db.exec(migration('20261209_admin_mfa.sql')); // idempotent
    const clock = { t: Date.now() }; // the database stamps verification with its own clock
    const env = { ADMIN_MFA_REQUIRED: '1', ADMIN_MFA_KEY: crypto.randomBytes(32).toString('base64') };
    const mfa = loadMfa(db, env, clock);
    const user = { id: 1, email: 'admin@example.test' };
    const session = { token: 's-main' };

    // Off unless required; required without a key fails closed.
    assert.equal(loadMfa(db, {}, clock).state(user, session), 'ok');
    assert.equal(loadMfa(db, { ADMIN_MFA_REQUIRED: '1' }, clock).state(user, session), 'unavailable');
    assert.equal(mfa.state(user, session), 'enroll');

    // Setup: secret pending (encrypted at rest), QR + otpauth link offered.
    assert.equal((await mfa.startEnrollment(user)).ok, true);
    const setup = await mfa.pendingSetup(user);
    assert.match(setup.uri, /^otpauth:\/\/totp\/Tovara:admin%40example\.test\?/);
    assert.match(setup.qr, /^<svg/);
    const secret = setup.secret.replace(/\s/g, '');
    const stored = db.prepare('SELECT secret_enc FROM admin_mfa WHERE user_id = 1').get().secret_enc;
    assert.ok(!stored.includes(secret), 'secret is not stored in plain text');
    const app = new OTPAuth.TOTP({ issuer: 'Tovara', label: 'admin@example.test', algorithm: 'SHA1', digits: 6, period: 30, secret: OTPAuth.Secret.fromBase32(secret) });
    const codeAt = (t) => app.generate({ timestamp: t });

    assert.equal(mfa.confirmEnrollment(user, session, '000000').ok, false);
    const done = mfa.confirmEnrollment(user, session, codeAt(clock.t));
    assert.equal(done.ok, true);
    assert.equal(done.codes.length, 10);
    assert.ok(done.codes.every((c) => /^[A-Z2-9]{5}-[A-Z2-9]{5}$/.test(c)));
    assert.deepEqual(db.prepare("SELECT token FROM sessions WHERE user_id = 1 ORDER BY token").all().map((r) => r.token), ['s-main'], 'other sessions signed out on setup');
    assert.equal(db.prepare("SELECT count(*)::int AS n FROM sessions WHERE token = 's-other'").get().n, 1, 'other accounts untouched');
    assert.equal(mfa.state(user, session), 'ok');
    assert.equal((await mfa.startEnrollment(user)).reason, 'already_enrolled', 'an enrolled authenticator is never replaced by setup');

    // A new sign-in session must verify; the same code cannot be used twice.
    db.exec("INSERT INTO sessions (token, user_id) VALUES ('s-new', 1)");
    const fresh = { token: 's-new' };
    assert.equal(mfa.state(user, fresh), 'verify');
    assert.equal(mfa.verify(user, fresh, codeAt(clock.t)).ok, false, 'replayed code rejected');
    clock.t += 30_000;
    assert.equal(mfa.verify(user, fresh, codeAt(clock.t)).ok, true);
    assert.equal(mfa.state(user, fresh), 'ok');
    // Verification expires after 12 hours.
    db.exec("UPDATE sessions SET mfa_verified_at = now() - interval '12 hours 1 minute' WHERE token = 's-new'");
    assert.equal(mfa.state(user, fresh), 'verify');

    // Recovery codes: each works once; wrong ones are counted.
    db.exec("INSERT INTO sessions (token, user_id) VALUES ('s-lostphone', 1)");
    const lost = { token: 's-lostphone' };
    const r1 = mfa.verify(user, lost, done.codes[0].toLowerCase().replace('-', ' '));
    assert.equal(r1.ok, true); assert.equal(r1.method, 'recovery'); assert.equal(r1.remaining, 9);
    assert.equal(mfa.state(user, lost), 'ok');
    assert.equal(mfa.verify(user, lost, done.codes[0]).ok, false, 'a recovery code works once');

    // Lockout after 5 failures in 15 minutes, even for a correct code.
    for (let i = 0; i < 4; i++) assert.equal(mfa.verify(user, lost, '123456').reason, 'wrong_code');
    clock.t += 30_000;
    assert.equal(mfa.verify(user, lost, codeAt(clock.t)).reason, 'locked');
    db.exec("INSERT INTO admin_mfa_audit (user_id, event, created_at) VALUES (1, 'verified', now() + interval '1 second')"); // stands in for 15 minutes passing
    // (a later successful verification resets the window)
    clock.t += 30_000;
    assert.equal(mfa.verify(user, lost, codeAt(clock.t)).ok, true);

    // Regenerate: old codes stop working, other sessions are signed out.
    clock.t += 30_000;
    const regen = mfa.regenerateCodes(user, lost, codeAt(clock.t));
    assert.equal(regen.ok, true); assert.equal(regen.codes.length, 10);
    assert.equal(mfa.verify(user, lost, done.codes[1]).ok, false, 'old recovery codes no longer work');
    assert.deepEqual(db.prepare("SELECT token FROM sessions WHERE user_id = 1").all().map((r) => r.token), ['s-lostphone']);
    assert.equal(mfa.remainingCodes(1), 10);

    // Reset: needs a valid code, removes the authenticator and signs out everywhere.
    assert.equal(mfa.reset(user, lost, 'WRONG-CODES').ok, false);
    assert.equal(mfa.reset(user, lost, regen.codes[0]).ok, true);
    assert.equal(db.prepare('SELECT count(*)::int AS n FROM admin_mfa').get().n, 0);
    assert.equal(db.prepare('SELECT count(*)::int AS n FROM admin_mfa_recovery_codes').get().n, 0);
    assert.equal(db.prepare('SELECT count(*)::int AS n FROM sessions WHERE user_id = 1').get().n, 0);
    assert.equal(db.prepare('SELECT count(*)::int AS n FROM admin_accounts WHERE user_id = 1').get().n, 1, 'the admin grant itself is untouched');

    // The audit trail is append-only and recorded every step.
    const events = db.prepare('SELECT event FROM admin_mfa_audit WHERE user_id = 1 ORDER BY id').all().map((r) => r.event);
    for (const ev of ['enrollment_started', 'enrolled', 'sessions_revoked', 'verified', 'recovery_used', 'recovery_rejected', 'code_rejected', 'locked', 'recovery_regenerated', 'reset']) assert.ok(events.includes(ev), ev);
    assert.throws(() => db.exec('DELETE FROM admin_mfa_audit'), /append-only/);
    // Locked-down tables.
    for (const t of ['admin_mfa', 'admin_mfa_recovery_codes', 'admin_mfa_audit']) assert.equal(db.prepare(`SELECT has_table_privilege('anon', 'public.${t}', 'SELECT') AS p`).get().p, false);
  } finally { await db.close(); }
});

test('admin-grant functions get a pinned search_path and the grant workflow still works, even under a hostile search_path', async () => {
  const db = database();
  try {
    db.exec(BASE.replace("INSERT INTO admin_accounts (user_id) VALUES (1);", ''));
    db.exec(migration('20261123_admin_grant_verification.sql'));
    const before = db.prepare("SELECT count(*)::int AS n FROM pg_proc WHERE proname LIKE 'admin_grant%' AND proconfig IS NULL").get().n;
    assert.equal(before, 5, 'all five functions start with a mutable search_path');
    db.exec(migration('20261209_pin_admin_function_search_path.sql'));
    db.exec(migration('20261209_pin_admin_function_search_path.sql')); // idempotent
    const pinned = db.prepare(`SELECT proname, 'search_path=""' = ANY(proconfig) AS pinned, prosecdef FROM pg_proc WHERE proname LIKE 'admin_grant%' ORDER BY proname`).all();
    assert.equal(pinned.length, 5);
    for (const p of pinned) { assert.equal(p.pinned, true, p.proname); assert.equal(p.prosecdef, false, 'security model unchanged'); }

    // A caller-controlled schema with look-alike tables first in the path must not be used.
    db.exec(`CREATE SCHEMA hostile; CREATE TABLE hostile.admin_accounts (user_id BIGINT); CREATE TABLE hostile.admin_grant_requests (id BIGINT);
      SET search_path = hostile, public;`);
    const rid = db.prepare("SELECT public.admin_grant_authorize(2, 'other@example.test', 'Project owner', 'test') AS id").get().id;
    const hash = crypto.createHash('sha256').update('code').digest('hex');
    assert.equal(db.prepare('SELECT public.admin_grant_set_code(?, 2, ?, ?) AS s').get(rid, hash, 'client').s, 'ok');
    assert.equal(db.prepare('SELECT public.admin_grant_verify(?, 2, ?, ?) AS s').get(rid, 'f'.repeat(64), 'client').s, 'wrong_code');
    assert.equal(db.prepare('SELECT public.admin_grant_verify(?, 2, ?, ?) AS s').get(rid, hash, 'client').s, 'granted');
    db.exec('SET search_path = public');
    assert.equal(db.prepare('SELECT count(*)::int AS n FROM public.admin_accounts WHERE user_id = 2').get().n, 1, 'grant landed in public.admin_accounts');
    assert.equal(db.prepare('SELECT count(*)::int AS n FROM hostile.admin_accounts').get().n, 0, 'nothing written to the look-alike table');
    assert.equal(db.prepare("SELECT count(*)::int AS n FROM sessions WHERE user_id = 2").get().n, 0, 'grant still signs the account out everywhere');
    assert.throws(() => db.exec('DELETE FROM public.admin_grant_audit'), /append-only/, 'audit trigger still fires');
    // Cancel still works.
    const rid2 = db.prepare("SELECT public.admin_grant_authorize(1, 'admin@example.test', 'Project owner', '') AS id").get().id;
    assert.equal(db.prepare("SELECT public.admin_grant_cancel(?, 'owner') AS s").get(rid2).s, 'canceled');
  } finally { await db.close(); }
});
