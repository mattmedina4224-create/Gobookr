'use strict';
// /account/security — administrator two-step sign-in: set up an authenticator app, verify a sign-in, use or regenerate
// recovery codes, remove the authenticator, and sign out other sessions. Only accounts holding an administrator
// grant see these pages; everyone else gets a 404. See lib/admin-mfa.js.
const db = require('../db');
const { layout } = require('../lib/layout');
const { send, redirect, flashFromQuery } = require('../lib/http');
const { escapeHtml } = require('../lib/util');
const { verifyPassword } = require('../lib/auth');
const { hasAdminAccess, safeAdminNext } = require('../lib/admin');
const { createAdminMfa } = require('../lib/admin-mfa');

const REASONS = {
  not_configured: 'Two-step sign-in is not set up on this site yet (missing key). Nothing changed.',
  already_enrolled: 'An authenticator is already set up for this account.',
  no_setup: 'Start setup again.',
  wrong_code: 'That code is not correct or was already used.',
  locked: 'Too many incorrect codes. Wait 15 minutes and try again.',
  not_enrolled: 'Set up an authenticator first.',
  password: 'Your password is not correct.',
  reauth: 'For your security, sign in again and retry within 10 minutes.',
};

module.exports = function accountSecurityRoutes(router) {
  const mfa = createAdminMfa();
  const e = escapeHtml;
  const notFound = (ctx) => send(ctx.res, layout({ title: 'Not found', currentUser: ctx.currentUser, session: ctx.session, body: '<section class="section container"><h1>Page not found</h1></section>' }), 404);
  // Admin grant + live session, without the second step (these pages are where the second step happens).
  function admin(ctx) {
    if (!ctx.currentUser) { redirect(ctx.res, '/login?next=' + encodeURIComponent(ctx.req.url || '/account/security')); return false; }
    if (!hasAdminAccess(ctx.currentUser, ctx.session)) { notFound(ctx); return false; }
    return true;
  }
  // Re-confirm who is at the keyboard before setup: password accounts enter their password; accounts without one
  // must have signed in within the last 10 minutes.
  function reauth(ctx) {
    const u = db.prepare('WITH fresh_read AS (SELECT 1) SELECT password_hash FROM public.users WHERE id = ?').get(ctx.currentUser.id) || {};
    if (u.password_hash) return verifyPassword(String(ctx.body.password || ''), u.password_hash) ? null : 'password';
    const s = db.prepare('WITH fresh_read AS (SELECT 1) SELECT created_at FROM public.sessions WHERE token = ?').get(ctx.session.token) || {};
    return s.created_at && Date.now() - new Date(s.created_at).getTime() < 10 * 60 * 1000 ? null : 'reauth';
  }
  const csrf = (ctx) => `<input type="hidden" name="_csrf" value="${e(ctx.session.csrf_token)}">`;
  const nextOf = (ctx, src) => safeAdminNext(src || ctx.query.next || ctx.body?.next || '/admin');
  const page = (ctx, title, body, status = 200) => {
    ctx.res.setHeader('Cache-Control', 'no-store');
    send(ctx.res, layout({ title, currentUser: ctx.currentUser, session: ctx.session, flash: flashFromQuery(ctx.query), robots: 'noindex,nofollow',
      body: `<section class="section container" style="max-width:640px"><div class="panel">${body}</div></section>` }), status);
  };
  const back = (path, type, key) => `${path}${path.includes('?') ? '&' : '?'}${type}=${encodeURIComponent(REASONS[key] || key)}`;
  const codesList = (codes) => `<ol class="mfa-codes" style="font-family:ui-monospace,Menlo,monospace;font-size:18px;line-height:1.8;columns:2;padding-left:1.4em">${codes.map((c) => `<li>${e(c)}</li>`).join('')}</ol>`;

  router.get('/account/security', async (ctx) => {
    if (!admin(ctx)) return;
    const s = mfa.summary(ctx.currentUser, ctx.session);
    const next = nextOf(ctx);
    const status = s.enrolled
      ? `<p><strong>Two-step sign-in is on</strong> for this account (set up ${e(new Date(s.enrolledAt).toUTCString())}). ${s.remaining} of 10 recovery codes left.${s.remaining <= 3 ? ' <strong>Make new recovery codes soon.</strong>' : ''}</p>
         <p class="muted">This session ${s.verifiedRecently ? 'passed the second step at ' + e(s.verifiedAt.toUTCString()) : 'has not passed the second step recently'}.</p>`
      : `<p><strong>Two-step sign-in is not set up</strong> for this account.${s.required ? ' Administrator pages need it.' : ''}</p>`;
    const setup = s.enrolled ? '' : `<h2>Set up an authenticator app</h2>
      <p>Use an app such as Apple Passwords, Google Authenticator, 1Password or Authy. ${s.pending ? 'Setup was started; confirm your password to see the code again, or start over.' : ''}</p>
      <form method="POST" action="/account/security/setup">${csrf(ctx)}<input type="hidden" name="next" value="${e(next)}">
        <label for="pw">Current password</label><input id="pw" name="password" type="password" autocomplete="current-password">
        <button class="btn" type="submit" style="margin-top:12px">Start setup</button></form>`;
    const manage = !s.enrolled ? '' : `
      <h2>Test or verify this sign-in</h2><p><a class="btn secondary" href="/account/security/verify?next=${encodeURIComponent(next)}">Enter a code</a></p>
      <h2>New recovery codes</h2><p class="muted">Replaces all unused codes and signs out your other sessions.</p>
      <form method="POST" action="/account/security/recovery-codes">${csrf(ctx)}<label for="rc">Authenticator code</label>
        <input id="rc" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required><button class="btn secondary" type="submit" style="margin-top:12px">Make new codes</button></form>
      <h2>Remove the authenticator</h2><p class="muted">Use this if you lost the phone (sign in with a recovery code first) or want to move to a new app. You will be signed out everywhere, then set it up again.</p>
      <form method="POST" action="/account/security/reset">${csrf(ctx)}<label for="pw2">Current password</label><input id="pw2" name="password" type="password" autocomplete="current-password">
        <label for="rs">Authenticator or recovery code</label><input id="rs" name="code" autocomplete="one-time-code" maxlength="12" required>
        <button class="btn secondary" type="submit" style="margin-top:12px">Remove authenticator</button></form>
      <h2>Sign out other sessions</h2><form method="POST" action="/account/security/sessions/revoke">${csrf(ctx)}<button class="btn secondary" type="submit">Sign out everywhere else</button></form>`;
    page(ctx, 'Account security', `<p class="muted">Tovara administrator</p><h1>Two-step sign-in</h1>${s.configured ? '' : `<p class="flash error">${e(REASONS.not_configured)}</p>`}${status}${setup}${manage}`);
  });

  router.post('/account/security/setup', async (ctx) => {
    if (!admin(ctx)) return;
    const why = reauth(ctx);
    if (why) return redirect(ctx.res, back('/account/security', 'error', why));
    const r = await mfa.startEnrollment(ctx.currentUser);
    if (!r.ok) return redirect(ctx.res, back('/account/security', 'error', r.reason));
    return redirect(ctx.res, '/account/security/setup?next=' + encodeURIComponent(nextOf(ctx)));
  });

  router.get('/account/security/setup', async (ctx) => {
    if (!admin(ctx)) return;
    const p = await mfa.pendingSetup(ctx.currentUser);
    if (!p) return redirect(ctx.res, '/account/security');
    page(ctx, 'Set up two-step sign-in', `<h1>Scan with your authenticator app</h1>
      ${p.qr ? `<div style="max-width:220px;margin:12px 0">${p.qr}</div>` : ''}
      <p>On this phone? <a href="${e(p.uri)}">Open in your authenticator app</a>. Or enter this key by hand: <br><code style="font-size:17px">${e(p.secret)}</code></p>
      <form method="POST" action="/account/security/setup/confirm">${csrf(ctx)}<input type="hidden" name="next" value="${e(nextOf(ctx))}">
        <label for="code">6-digit code from the app</label><input id="code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required>
        <button class="btn" type="submit" style="margin-top:12px">Confirm and turn on</button></form>`);
  });

  router.post('/account/security/setup/confirm', async (ctx) => {
    if (!admin(ctx)) return;
    const r = mfa.confirmEnrollment(ctx.currentUser, ctx.session, ctx.body.code);
    if (!r.ok) return redirect(ctx.res, back('/account/security/setup?next=' + encodeURIComponent(nextOf(ctx)), 'error', r.reason));
    page(ctx, 'Save your recovery codes', `<h1>Two-step sign-in is on</h1>
      <p><strong>Save these recovery codes now.</strong> Each works once if you lose your phone. They will not be shown again. Your other sessions were signed out.</p>
      ${codesList(r.codes)}<p><a class="btn" href="${e(nextOf(ctx))}">I saved them — continue</a></p>`);
  });

  router.get('/account/security/verify', async (ctx) => {
    if (!admin(ctx)) return;
    const s = mfa.summary(ctx.currentUser, ctx.session);
    if (!s.enrolled) return redirect(ctx.res, '/account/security?setup=1&next=' + encodeURIComponent(nextOf(ctx)));
    page(ctx, 'Verify it’s you', `<p class="muted">Tovara administrator</p><h1>Enter your code</h1>
      <form method="POST" action="/account/security/verify">${csrf(ctx)}<input type="hidden" name="next" value="${e(nextOf(ctx))}">
        <label for="code">6-digit code from your authenticator app, or a recovery code</label>
        <input id="code" name="code" autocomplete="one-time-code" maxlength="12" required autofocus>
        <button class="btn" type="submit" style="margin-top:12px">Verify</button></form>
      <p class="helptext">Lost your phone? Enter one of your recovery codes instead. If you have neither, the project owner can remove your authenticator in the database (see the admin security runbook).</p>`);
  });

  router.post('/account/security/verify', async (ctx) => {
    if (!admin(ctx)) return;
    const next = nextOf(ctx);
    const r = mfa.verify(ctx.currentUser, ctx.session, ctx.body.code);
    if (!r.ok) return redirect(ctx.res, back('/account/security/verify?next=' + encodeURIComponent(next), 'error', r.reason));
    if (r.method === 'recovery') {
      return redirect(ctx.res, `/account/security?success=${encodeURIComponent(`Recovery code accepted. ${r.remaining} left — make new codes, or remove and re-add your authenticator if you lost your phone.`)}`);
    }
    redirect(ctx.res, next);
  });

  router.post('/account/security/recovery-codes', async (ctx) => {
    if (!admin(ctx)) return;
    const r = mfa.regenerateCodes(ctx.currentUser, ctx.session, ctx.body.code);
    if (!r.ok) return redirect(ctx.res, back('/account/security', 'error', r.reason));
    page(ctx, 'New recovery codes', `<h1>New recovery codes</h1><p><strong>Save these now.</strong> Your old codes no longer work, and your other sessions were signed out.</p>${codesList(r.codes)}<p><a class="btn" href="/account/security">Done</a></p>`);
  });

  router.post('/account/security/reset', async (ctx) => {
    if (!admin(ctx)) return;
    const why = reauth(ctx);
    if (why) return redirect(ctx.res, back('/account/security', 'error', why));
    const r = mfa.reset(ctx.currentUser, ctx.session, ctx.body.code);
    if (!r.ok) return redirect(ctx.res, back('/account/security', 'error', r.reason));
    redirect(ctx.res, '/login?next=%2Faccount%2Fsecurity&success=' + encodeURIComponent('Authenticator removed and you were signed out everywhere. Sign in and set it up again.'));
  });

  router.post('/account/security/sessions/revoke', async (ctx) => {
    if (!admin(ctx)) return;
    const s = mfa.summary(ctx.currentUser, ctx.session);
    if (s.enrolled && !s.verifiedRecently) return redirect(ctx.res, '/account/security/verify?next=%2Faccount%2Fsecurity');
    const n = mfa.revokeOtherSessions(ctx.currentUser.id, ctx.session.token, 'user_request');
    redirect(ctx.res, '/account/security?success=' + encodeURIComponent(`Signed out of ${n} other session${n === 1 ? '' : 's'}.`));
  });
};
