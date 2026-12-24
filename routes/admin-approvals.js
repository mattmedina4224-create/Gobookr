'use strict';
// Admin console: new businesses waiting for approval. Imported listings and ownership claims have their own pages.

const { send, redirect } = require('../lib/http');
const { escapeHtml: e } = require('../lib/util');
const { requireAdmin } = require('../lib/admin');
const { adminLayout } = require('../lib/admin-shell');
const { appOrigin } = require('../lib/site-url');
const recruiting = require('../lib/recruiting');
const approval = require('../lib/shop-approval');
const ui = require('../lib/admin-ui');

const HOME = '/admin/business-approvals';
const PER_PAGE = 20; // each row runs its own duplicate check
const go = (ctx, kind, message, rejected = false) => redirect(ctx.res, `${HOME}?${rejected ? 'status=rejected&' : ''}${kind}=${encodeURIComponent(message)}`);
const idOf = (ctx) => { const id = Number(ctx.params.id); return Number.isInteger(id) && id > 0 ? id : 0; };
const safeLink = (value) => { try { const u = new URL(value); return /^https?:$/.test(u.protocol) ? u.href : ''; } catch (_) { return ''; } };

function matchList(matches) {
  if (!matches.length) return '<span class="ta-sub">None found</span>';
  return matches.map((m) => `<div>${m.strong ? ui.badge('Likely duplicate', 'bad') : ui.badge('Check', 'warn')} <a href="/shop/${Number(m.id)}" target="_blank" rel="noopener">${e(m.name)}</a><span class="ta-sub">${e([m.street_address, m.city].filter(Boolean).join(', '))} · ${e(m.reasons.join(', '))} · ${m.claim_status === 'claimed' ? 'has an owner' : 'unclaimed'}</span></div>`).join('');
}

module.exports = function (router) {
  router.get(HOME, async (ctx) => {
    if (!requireAdmin(ctx)) return;
    const status = ctx.query.status === 'rejected' ? 'rejected' : 'pending';
    const csrf = ui.csrfField(ctx.session);
    const items = approval.queue(status, PER_PAGE);
    const cards = items.map((s) => {
      const matches = approval.findMatches(s, s.id); const id = Number(s.id); const site = safeLink(s.website_url);
      const own = Number(s.owner_id) === Number(ctx.currentUser.id);
      const facts = [
        ['Address', e([s.street_address, s.suite, s.city, [s.state, s.zip_code].filter(Boolean).join(' ')].filter(Boolean).join(', '))],
        ['Phone', s.phone ? e(s.phone) : '<span class="ta-sub">None given</span>'],
        ...(site ? [['Website', `<a href="${e(site)}" target="_blank" rel="noopener noreferrer nofollow">${e(new URL(site).hostname)}</a>`]] : []),
        ['Owner', `${e(s.owner_name || '')} ${own ? ui.badge('Your account', 'warn') : ''}<span class="ta-sub">${e(s.owner_email || '')} · joined ${e(ui.date(s.owner_since))}</span>`],
        ['Proof', s.approval_evidence ? `<span class="ta-evidence">${e(s.approval_evidence)}</span>` : '<span class="ta-sub">None given</span>'],
        ['Possible duplicates', matchList(matches)],
        ...(s.approval_note ? [['Reason given', e(s.approval_note)]] : []),
      ];
      const approve = `<form method="POST" action="${HOME}/${id}/approve">${csrf}${matches.length ? '<label class="ta-check"><input type="checkbox" name="different" value="1" required> I checked: this is a different business</label>' : ''}<button class="ta-btn" type="submit">Approve</button></form>`;
      const reject = status === 'pending' ? `<form method="POST" action="${HOME}/${id}/reject">${csrf}<label for="note-${id}">Reason the owner will see</label><input id="note-${id}" name="note" maxlength="300" required minlength="5"><button class="ta-btn ta-btn-danger" type="submit">Don’t approve</button></form>` : '';
      return ui.card({ title: s.name, description: `Sent ${ui.ago(s.approval_requested_at)}`, action: `<a href="/shop/${id}" target="_blank" rel="noopener">Preview page</a>`, body: `<dl class="ta-review">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl><div class="ta-review-actions">${approve}${reject}</div>` });
    });
    const tab = (key, label, href) => `<a class="ta-tab${status === key ? ' is-active' : ''}" href="${href}">${label}</a>`;
    const body = '<link rel="stylesheet" href="/admin-review.css?v=1" />' + ui.header({ title: 'New business approvals', description: 'Businesses created at sign-up stay private until you approve them. Check that the business is real, that this person runs it, and that it isn’t already listed.' })
      + `<nav class="ta-tabs" aria-label="Approval status">${tab('pending', 'Waiting', HOME)}${tab('rejected', 'Not approved', HOME + '?status=rejected')}</nav>`
      + (cards.length ? cards.join('') : ui.card({ body: status === 'pending' ? ui.empty('No new businesses are waiting', 'New businesses appear here when an owner signs up.', 'check') : ui.empty('Nothing here', 'Businesses you don’t approve appear here.', 'check') }))
      + (items.length === PER_PAGE ? `<p class="ta-footnote">Showing the oldest ${PER_PAGE}. More appear as you decide these.</p>` : '');
    send(ctx.res, adminLayout('business-approvals', { title: 'New business approvals', currentUser: ctx.currentUser, session: ctx.session, body, query: ctx.query }));
  });

  const tell = (row, subject, lines) => recruiting.notify({ toUserId: row.owner_user_id, subject, lines, link: appOrigin() + '/dashboard/shop' }).catch(() => 'failed');
  const mailed = (result) => (result === 'sent' ? ' We emailed the owner.' : ' The email could not be sent, so let the owner know.');

  router.post(HOME + '/:id/approve', async (ctx) => {
    if (!requireAdmin(ctx)) return;
    const id = idOf(ctx); const shop = id ? approval.reviewItem(id) : null;
    if (!shop) return go(ctx, 'error', 'That business is no longer waiting.');
    if (String(ctx.body.different || '') !== '1' && approval.findMatches(shop, id).length) return go(ctx, 'error', 'A similar business is already listed. Check it, then confirm this one is different.', shop.approval_status === 'rejected');
    const row = approval.approve(id, ctx.currentUser.id);
    if (!row) return go(ctx, 'error', 'That business is no longer waiting.');
    const result = await tell(row, `${row.name} is approved on Tovara`, [`Good news: we approved ${row.name}.`, 'Your page is now public. Add photos, hours and services so customers know what to expect.']);
    go(ctx, 'success', `${row.name} is approved and public.${mailed(result)}`);
  });

  router.post(HOME + '/:id/reject', async (ctx) => {
    if (!requireAdmin(ctx)) return;
    const note = String(ctx.body.note || '').trim().slice(0, 300);
    if (note.length < 5) return go(ctx, 'error', 'Add a short reason for the owner.');
    const row = idOf(ctx) ? approval.reject(idOf(ctx), ctx.currentUser.id, note) : null;
    if (!row) return go(ctx, 'error', 'That business is no longer waiting.');
    const result = await tell(row, `We couldn’t approve ${row.name} yet`, [`We reviewed ${row.name} and couldn’t approve it yet.`, `Reason: ${note}`, 'You can correct the details on your dashboard and send it for review again.']);
    go(ctx, 'success', `${row.name} was not approved and stays private.${mailed(result)}`);
  });
};
