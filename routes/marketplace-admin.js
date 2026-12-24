'use strict';
// Admin marketplace overview, the listing-report queue, and the public "Report this listing" form.

const { layout } = require('../lib/layout');
const { send, redirect } = require('../lib/http');
const { escapeHtml: e } = require('../lib/util');
const { requireAdmin } = require('../lib/admin');
const { adminLayout } = require('../lib/admin-shell');
const ui = require('../lib/admin-ui');
const data = require('../lib/admin-data');
const events = require('../lib/marketplace-events');
const reports = require('../lib/listing-reports');

const fmt = (n) => Number(n || 0).toLocaleString('en-US');

const n = (v) => Number(v) || 0;
module.exports = function (router) {
  router.get('/admin', async (ctx) => {
    if (!requireAdmin(ctx)) return;
    const missing = events.missingTables();
    const o = missing.length ? null : data.overview();
    let content;
    if (missing.length) {
      content = ui.header({ title: 'Overview' }) + ui.card({ body: ui.empty('Database tables are missing', `Production is missing: ${e(missing.join(', '))}. Apply the matching migration in db/migrations. No numbers are shown until it is fixed.`) });
    } else if (!o) {
      content = ui.header({ title: 'Overview' }) + ui.card({ body: ui.empty('Numbers are unavailable right now', 'The overview query failed. Check the server logs; no estimates are shown in its place.') });
    } else {
      const counts = data.navCounts();
      const weeks = data.weekly(12);
      const label = (d) => new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
      const since = o.search_since ? ui.date(o.search_since) : '';
      const attention = counts.claims + counts.licenses + n(counts.approvals);
      const trials = data.trialsEndingSoon(14);
      const actions = (attention ? `<a class="ta-btn ta-btn-accent" href="${counts.approvals ? '/admin/business-approvals' : counts.profileClaims || counts.shopClaims ? (counts.profileClaims ? '/admin/profile-claims' : '/admin/shop-claims') : counts.reports ? '/admin/reports' : '/admin/licenses'}">Review ${fmt(attention)} item${attention === 1 ? '' : 's'}</a>` : '') + '<a class="ta-btn ta-btn-ghost" href="/admin/analytics">View analytics</a>';
      const marketplace = `<div class="ta-kpis">${[
        ui.kpi({ label: 'Professional listings', value: fmt(o.pros), note: `${fmt(o.pros_claimed)} claimed · ${fmt(o.pros_new_30)} added in 30 days`, href: '/admin/professionals' }),
        ui.kpi({ label: 'Businesses', value: fmt(o.shops), note: `${fmt(o.shops_claimed)} claimed by their owners`, href: '/admin/businesses' }),
        ui.kpi({ label: 'Paying Pro subscribers', value: fmt(o.paid_active), note: `${fmt(o.trialing)} in a free trial`, href: '/admin/subscriptions' }),
        ui.kpi({ label: 'Needs attention', value: fmt(attention), note: [[n(counts.approvals), 'new business', 'new businesses'], [counts.profileClaims + counts.shopClaims, 'claim'], [counts.reports, 'report'], [counts.licenses, 'credential']].map(([c, one, many]) => `${fmt(c)} ${Number(c) === 1 ? one : many || one + 's'}`).join(' · '), href: counts.profileClaims ? '/admin/profile-claims' : counts.shopClaims ? '/admin/shop-claims' : counts.reports ? '/admin/reports' : counts.licenses ? '/admin/licenses' : '/admin/profile-claims' }),
      ].join('')}</div>`;
      const engagement = `<div class="ta-kpis">${[
        ui.kpi({ label: 'Searches', value: fmt(o.searches_30), change: ui.delta(o.searches_30, o.searches_prev), note: since ? `Last 30 days · recorded since ${e(since)}` : 'Last 30 days', href: '/admin/analytics' }),
        ui.kpi({ label: 'Profile views', value: fmt(o.views_30), change: ui.delta(o.views_30, o.views_prev), note: 'Professionals and businesses, last 30 days', href: '/admin/analytics' }),
        ui.kpi({ label: 'Booking-link clicks', value: fmt(o.clicks_30), change: ui.delta(o.clicks_30, o.clicks_prev), note: 'Visits to booking sites, not confirmed appointments', href: '/admin/analytics' }),
        ui.kpi({ label: 'New professional accounts', value: fmt(o.signups_30), change: ui.delta(o.signups_30, o.signups_prev), note: 'Sign-ups in the last 30 days', href: '/admin/professionals?claim=claimed' }),
      ].join('')}</div>`;
      const chart = ui.card({ title: 'Weekly activity', description: 'Last 12 weeks, Monday to Sunday. Changes compare with the 30 days before.', action: '<a href="/admin/analytics">Analytics</a>',
        body: ui.lineChart({ weeks: weeks.map((w) => label(w.wk)), series: [
          { label: 'Profile views', values: weeks.map((w) => w.views), tone: 'ink' },
          { label: 'Booking-link clicks', values: weeks.map((w) => w.clicks), tone: 'accent' },
          { label: 'Searches', values: weeks.map((w) => w.searches), tone: 'muted' },
        ], label: 'Profile views, booking-link clicks and searches per week' }) + '<p class="ta-footnote">Visits by owners and obvious crawlers are not counted. Views and clicks before Nov 30, 2026 were not crawler-filtered (spikes Nov 24–26).</p>' });
      const todo = [
        { n: counts.profileClaims, label: 'Professional claims to review', href: '/admin/profile-claims' },
        { n: n(counts.approvals), label: 'New businesses to approve', href: '/admin/business-approvals' },
        { n: counts.shopClaims, label: 'Business claims to review', href: '/admin/shop-claims' },
        { n: counts.reports, label: 'Open listing reports', href: '/admin/reports' },
        { n: counts.licenses, label: 'Credentials to verify', href: '/admin/licenses' },
        { n: trials.length, label: 'Free trials ending in 14 days', href: '/admin/subscriptions?state=trialing' },
      ];
      const attentionCard = ui.card({ title: 'Needs attention', body: todo.some((t) => t.n) ? `<ul class="ta-attention">${todo.filter((t) => t.n).map((t) => `<li><a href="${t.href}"><span>${e(t.label)}</span><strong>${fmt(t.n)}</strong></a></li>`).join('')}</ul>` : ui.empty('All caught up', 'No claims, reports or credentials are waiting.', 'check') });
      const feed = data.recentActivity(10);
      const feedItem = (a) => {
        const name = e(a.name || 'Unnamed listing');
        const map = {
          profile_claim: ['user', `Professional claim for <a href="/pro/${Number(a.ref)}">${name}</a>`],
          shop_claim: ['store', `Business claim for <a href="/shop/${Number(a.ref)}">${name}</a>`],
          subscription: ['card', `${a.name ? `<a href="/pro/${Number(a.ref)}">${name}</a>` : `<a href="/pro/${Number(a.ref)}">A professional</a>`} ${a.status === 'trial' ? 'started a free trial' : 'started Tovara Professional'}`],
          report: ['flag', `Listing reported: <a href="/admin/reports">${e(reports.REASON_LABELS[a.name] || a.name || 'report')}</a>`],
          signup: ['users', 'A new professional account was created'],
        };
        const [ic, text] = map[a.kind] || ['activity', 'Activity'];
        const status = a.kind.endsWith('claim') ? ' ' + ui.badge(a.status, a.status === 'approved' ? 'good' : a.status === 'rejected' ? 'bad' : 'warn') : '';
        return `<li><span class="ta-feed-icon">${ui.icon(ic, 16)}</span><span class="ta-feed-text">${text}${status}</span><time datetime="${e(new Date(a.at).toISOString())}">${e(ui.ago(a.at))}</time></li>`;
      };
      const activity = ui.card({ title: 'Recent activity', body: feed.length ? `<ul class="ta-feed">${feed.map(feedItem).join('')}</ul>` : ui.empty('No activity yet') });
      const growth = ui.card({ title: 'Listings added per week', description: 'New professional listings, imported or self-created.',
        body: ui.barList(weeks.slice(-8).reverse().map((w) => ({ label: `Week of ${label(w.wk)}`, value: w.listings, note: w.signups ? `${fmt(w.signups)} self-created · ` : '' }))) });
      const untracked = ui.card({ title: 'Not tracked in Tovara', body: `<dl class="ta-kv"><dt>Revenue</dt><dd>${ui.notTracked('In Stripe')} Payments are processed and reported by Stripe.</dd><dt>Appointments</dt><dd>${ui.notTracked('Not tracked')} Bookings happen on each professional’s own booking site; Tovara only sees the click.</dd></dl>` });
      content = ui.header({ title: 'Overview', description: 'Live numbers from the Tovara database, counted when this page loads. Nothing here is estimated.', actions })
        + '<h2 class="ta-sr">Marketplace</h2>' + marketplace
        + '<h2 class="ta-sr">Last 30 days</h2>' + engagement
        + `<div class="ta-cols-2">${chart}<div class="ta-stack">${attentionCard}${untracked}</div></div>`
        + `<div class="ta-cols-2 ta-section-gap">${activity}${growth}</div>`;
    }
    send(ctx.res, adminLayout('overview', { title: 'Overview', currentUser: ctx.currentUser, session: ctx.session, body: content, query: ctx.query }));
  });

  router.get('/admin/reports', async (ctx) => {
    if (!requireAdmin(ctx)) return;
    const status = ['open', 'resolved', 'dismissed'].includes(ctx.query.status) ? ctx.query.status : 'open';
    let rows = [];
    try { rows = reports.listReports(status); } catch (err) { console.error('[admin/reports]', String(err && err.message || err)); }
    const tabs = ['open', 'resolved', 'dismissed'].map((s) => `<a class="ta-tab${s === status ? ' is-active' : ''}" href="/admin/reports?status=${s}"${s === status ? ' aria-current="page"' : ''}>${s[0].toUpperCase() + s.slice(1)}</a>`).join('');
    const csrf = e(ctx.session.csrf_token);
    const table = ui.table([{ label: 'Listing' }, { label: 'Reason' }, { label: 'Reported' }, { label: 'Action', className: 'ta-actions' }], rows.map((r) => [
      `<a href="/${r.listing_type === 'pro' ? 'pro' : 'shop'}/${Number(r.listing_id)}" target="_blank" rel="noopener">${e(r.listing_name || 'Deleted listing')}</a> ${ui.badge(r.listing_type === 'pro' ? 'Professional' : 'Business')}${r.listing_report_count > 1 ? ' ' + ui.badge(r.listing_report_count + ' reports', 'warn') : ''}<span class="ta-sub">${e([r.city, r.state].filter(Boolean).join(', '))}</span>`,
      `<strong>${e(reports.REASON_LABELS[r.reason] || r.reason)}</strong>${r.details ? `<span class="ta-sub ta-evidence">${e(r.details)}</span>` : ''}${r.reporter_email ? `<span class="ta-sub">Reply to: <a href="mailto:${e(r.reporter_email)}">${e(r.reporter_email)}</a></span>` : ''}${r.admin_note ? `<span class="ta-sub">Note: ${e(r.admin_note)}</span>` : ''}`,
      `${e(ui.date(r.created_at, true))}`,
      `<form method="POST" action="/admin/reports/${Number(r.id)}/status"><input type="hidden" name="_csrf" value="${csrf}"><label class="ta-sr" for="note-${Number(r.id)}">Admin note</label><input class="ta-select" id="note-${Number(r.id)}" name="note" maxlength="1000" placeholder="Note (optional)" value="${e(r.admin_note || '')}">
        ${status !== 'resolved' ? '<button class="ta-btn ta-btn-sm" name="status" value="resolved">Resolved</button>' : ''}${status !== 'dismissed' ? '<button class="ta-btn ta-btn-sm ta-btn-ghost" name="status" value="dismissed">Dismiss</button>' : ''}${status !== 'open' ? '<button class="ta-btn ta-btn-sm ta-btn-ghost" name="status" value="open">Reopen</button>' : ''}</form>`,
    ]), { emptyTitle: status === 'open' ? 'No open reports' : `No ${status} reports`, emptyText: 'Reports from the “Report this listing” link on profiles and business pages appear here.' });
    const content = ui.header({ title: 'Listing reports', description: 'Fix the listing yourself, then mark the report resolved. Reports never change a listing automatically.' })
      + ui.card({ flush: true, body: `<nav class="ta-tabs" aria-label="Report status">${tabs}</nav>${table}` });
    send(ctx.res, adminLayout('reports', { title: 'Listing reports', currentUser: ctx.currentUser, session: ctx.session, body: content, query: ctx.query }));
  });

  router.post('/admin/reports/:id/status', async (ctx) => {
    if (!requireAdmin(ctx)) return;
    reports.setStatus(ctx.params.id, String(ctx.body.status || ''), ctx.currentUser.id, ctx.body.note);
    redirect(ctx.res, '/admin/reports');
  });

  // Public: anyone can report a listing; no account needed.
  const reportForm = (ctx, listing, { error = '', values = {} } = {}) => {
    const csrf = ctx.session ? `<input type="hidden" name="_csrf" value="${e(ctx.session.csrf_token)}">` : '';
    return `<section class="section container report-page"><div class="report-card">
      <a class="back-search" href="${e(listing.href)}">‹ Back to ${e(listing.name)}</a>
      <h1>Report this listing</h1>
      <p class="muted">${e(listing.name)}${listing.place ? ' · ' + e(listing.place) : ''}. Tovara reviews every report. Nothing changes on the listing until we've checked it.</p>
      ${error ? `<p class="form-error" role="alert">${e(error)}</p>` : ''}
      <form method="POST" action="/report" class="report-form">
        ${csrf}<input type="hidden" name="type" value="${e(listing.type)}"><input type="hidden" name="id" value="${Number(listing.id)}">
        <fieldset><legend>What's wrong?</legend>${reports.REASONS.map(([v, l]) => `<label class="report-option"><input type="radio" name="reason" value="${v}" required${values.reason === v ? ' checked' : ''}> <span>${e(l)}</span></label>`).join('')}</fieldset>
        <label for="report-details">Details <span class="muted">(optional)</span></label>
        <textarea id="report-details" name="details" maxlength="1000" rows="4" placeholder="What should we check?">${e(values.details || '')}</textarea>
        <label for="report-email">Your email <span class="muted">(optional, only if you want a reply)</span></label>
        <input id="report-email" name="email" type="email" maxlength="200" autocomplete="email" value="${e(values.email || '')}">
        <div class="report-hp" aria-hidden="true"><label>Leave blank <input name="website" tabindex="-1" autocomplete="off"></label></div>
        <button class="btn" type="submit">Send report</button>
      </form></div></section>`;
  };

  router.get('/report', async (ctx) => {
    let listing = null;
    try { listing = reports.findListing(String(ctx.query.type || ''), ctx.query.id); } catch (_) {}
    if (!listing) return redirect(ctx.res, '/search');
    send(ctx.res, layout({ title: 'Report this listing', robots: 'noindex,follow', currentUser: ctx.currentUser, session: ctx.session, description: 'Report an inaccurate or inappropriate listing on Tovara.', body: reportForm(ctx, listing) }));
  });

  router.post('/report', async (ctx) => {
    const b = ctx.body || {};
    const type = String(b.type || ''); const id = b.id;
    if (String(b.website || '').trim()) return redirect(ctx.res, '/'); // honeypot: silently drop
    let result;
    try { result = reports.createReport({ type, id, reason: String(b.reason || ''), details: b.details, email: b.email, userId: ctx.currentUser ? ctx.currentUser.id : null }); } catch (err) {
      console.error('[report] create failed', String(err && err.message || err)); result = { ok: false, error: 'We could not save your report. Please try again.' };
    }
    if (!result.ok) {
      const listing = reports.findListing(type, id);
      if (!listing) return redirect(ctx.res, '/search');
      return send(ctx.res, layout({ title: 'Report this listing', robots: 'noindex,follow', currentUser: ctx.currentUser, session: ctx.session, body: reportForm(ctx, listing, { error: result.error, values: b }) }), 400);
    }
    send(ctx.res, layout({ title: 'Report sent', currentUser: ctx.currentUser, session: ctx.session, body: `<section class="section container report-page"><div class="report-card"><h1>Thanks, we'll check it</h1><p>Your report about ${e(result.listing.name)} is in Tovara's review queue.</p><a class="btn secondary" href="${e(result.listing.href)}">Back to the listing</a></div></section>` }));
  });
};
