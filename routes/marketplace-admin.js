'use strict';
// Admin marketplace overview, the listing-report queue, and the public "Report this listing" form.

const { layout } = require('../lib/layout');
const { send, redirect } = require('../lib/http');
const { escapeHtml: e } = require('../lib/util');
const { requireAdmin } = require('../lib/admin');
const { adminLayout } = require('../lib/admin-shell');
const ui = require('../lib/dashboard-ui');
const events = require('../lib/marketplace-events');
const reports = require('../lib/listing-reports');

const fmt = (n) => Number(n || 0).toLocaleString('en-US');
const pct = (a, b) => (b ? Math.round((a / b) * 100) + '%' : '—');
const CATEGORY_LABELS = { barber: 'Barbers', stylist: 'Hairstylists', colorist: 'Colorists', nail_technician: 'Nail techs', eyelash_technician: 'Lash techs', eyebrow_technician: 'Brows', waxing_specialist: 'Waxing', tattoo_artist: 'Tattoo', massage_therapist: 'Massage', makeup_artist: 'Makeup', wedding_services: 'Wedding', esthetician: 'Skincare', permanent_makeup_artist: 'Permanent makeup', threading_specialist: 'Threading', spray_tan_specialist: 'Spray tan' };

module.exports = function (router) {
  router.get('/admin', async (ctx) => {
    if (!requireAdmin(ctx)) return;
    const missing = events.missingTables();
    const f = missing.length ? null : events.funnel();
    let content;
    if (missing.length) {
      content = ui.pageHeader({ title: 'Marketplace overview' }) + ui.card({ body: ui.emptyState({ iconName: 'activity', title: 'Database tables are missing', text: `Production is missing: ${e(missing.join(', '))}. Apply the matching migration in db/migrations. No numbers are shown until it is fixed.` }) });
    } else if (!f) {
      content = ui.pageHeader({ title: 'Marketplace overview' }) + ui.card({ body: ui.emptyState({ iconName: 'activity', title: 'Numbers are unavailable right now', text: 'The overview query failed. Check the server logs; no estimates are shown in its place.' }) });
    } else {
      const started = f.search_tracking_started ? new Date(f.search_tracking_started).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/Denver' }) : '';
      const searchNote = started ? `Recorded since ${e(started)}` : 'Search tracking starts with this release';
      const row = (label, key, note = '') => `<tr><th scope="row">${e(label)}</th><td>${fmt(f[key + '_7'])}</td><td>${fmt(f[key + '_30'])}</td><td class="muted">${note}</td></tr>`;
      const top = events.topSearches(30, 10);
      content = ui.pageHeader({ title: 'Marketplace overview', description: 'Real recorded events only. Booking clicks are people leaving for a booking site, not confirmed appointments.' })
        + `<div class="gbd-stats">${[
          ui.stat({ label: 'Open listing reports', value: fmt(f.reports_open), iconName: 'activity', href: '/admin/reports' }),
          ui.stat({ label: 'Pending claims', value: fmt(f.shop_claims_pending + f.profile_claims_pending), note: `${fmt(f.shop_claims_pending)} business · ${fmt(f.profile_claims_pending)} profile`, iconName: 'store', href: '/admin/shop-claims' }),
          ui.stat({ label: 'Professional listings', value: fmt(f.pros_total), note: `${fmt(f.pros_claimed)} claimed`, iconName: 'users' }),
          ui.stat({ label: 'Paying Pro subscriptions', value: fmt(f.paid_active), note: 'Active Stripe subscriptions', iconName: 'verified' }),
        ].join('')}</div>`
        + ui.card({ title: 'Customer journey', description: 'Search → profile → Book click, with signups and claims.', body: `<div class="gbd-table-wrap"><table class="gbd-table"><thead><tr><th>Step</th><th>7 days</th><th>30 days</th><th></th></tr></thead><tbody>
          ${row('Searches', 'searches', searchNote)}
          ${row('Searches with results', 'searches_with_results', `${pct(f.searches_with_results_30, f.searches_30)} of searches (30 days)`)}
          ${row('Professional profile views', 'pro_views')}
          ${row('Business page views', 'shop_views')}
          ${row('Booking-link clicks', 'booking_clicks', 'Clicks to external booking sites')}
          ${row('Professional signups', 'pro_signups')}
          ${row('Claims submitted', 'claims', 'Business and profile claims')}
          ${row('New paid subscriptions', 'paid_new')}
        </tbody></table></div><p class="muted gbd-footnote">Visits by owners and obvious crawlers are not counted. Professional views and clicks recorded before Nov 30, 2026 were not crawler-filtered and include automated traffic (large spikes Nov 24–26). Searches store only the service and place, never who searched.</p>` })
        + ui.card({ title: 'Top searches (30 days)', description: 'Service and place combinations. "No results" shows where inventory is missing.', body: top.length ? `<div class="gbd-table-wrap"><table class="gbd-table"><thead><tr><th>Service</th><th>Place</th><th>Searches</th><th>No results</th></tr></thead><tbody>${top.map((t) => `<tr><td>${e(CATEGORY_LABELS[t.category] || t.category || 'Any')}</td><td>${e(t.place || 'Anywhere')}</td><td>${fmt(t.n)}</td><td>${fmt(t.empty)}</td></tr>`).join('')}</tbody></table></div>` : ui.emptyState({ iconName: 'chart', title: 'No searches recorded yet', text: 'Searches appear here once customers start using the new search tracking.' }) });
    }
    send(ctx.res, adminLayout('overview', { title: 'Admin overview', currentUser: ctx.currentUser, session: ctx.session, body: content }));
  });

  router.get('/admin/reports', async (ctx) => {
    if (!requireAdmin(ctx)) return;
    const status = ['open', 'resolved', 'dismissed'].includes(ctx.query.status) ? ctx.query.status : 'open';
    let rows = [];
    try { rows = reports.listReports(status); } catch (err) { console.error('[admin/reports]', String(err && err.message || err)); }
    const tabs = ['open', 'resolved', 'dismissed'].map((s) => `<a class="gbd-tab${s === status ? ' is-active' : ''}" href="/admin/reports?status=${s}"${s === status ? ' aria-current="page"' : ''}>${s[0].toUpperCase() + s.slice(1)}</a>`).join('');
    const csrf = e(ctx.session.csrf_token);
    const list = rows.length ? `<ul class="gbd-report-list">${rows.map((r) => `<li class="gbd-report">
        <div class="gbd-report-main">
          <p class="gbd-report-title"><a href="/${r.listing_type === 'pro' ? 'pro' : 'shop'}/${Number(r.listing_id)}" target="_blank" rel="noopener">${e(r.listing_name || 'Deleted listing')}</a> ${ui.badge(r.listing_type === 'pro' ? 'Professional' : 'Business')}${r.listing_report_count > 1 ? ' ' + ui.badge(r.listing_report_count + ' reports', 'warn') : ''}</p>
          <p class="muted">${e([r.city, r.state].filter(Boolean).join(', '))} · ${e(new Date(r.created_at).toLocaleString('en-US', { timeZone: 'America/Denver', dateStyle: 'medium', timeStyle: 'short' }))}</p>
          <p><strong>${e(reports.REASON_LABELS[r.reason] || r.reason)}</strong>${r.details ? ' — ' + e(r.details) : ''}</p>
          ${r.reporter_email ? `<p class="muted">Reply to: <a href="mailto:${e(r.reporter_email)}">${e(r.reporter_email)}</a></p>` : ''}
          ${r.admin_note ? `<p class="muted">Note: ${e(r.admin_note)}</p>` : ''}
        </div>
        <form method="POST" action="/admin/reports/${Number(r.id)}/status" class="gbd-report-actions">
          <input type="hidden" name="_csrf" value="${csrf}">
          <label class="gbd-visually-hidden" for="note-${Number(r.id)}">Admin note</label>
          <input id="note-${Number(r.id)}" name="note" maxlength="1000" placeholder="Note (optional)" value="${e(r.admin_note || '')}">
          ${status !== 'resolved' ? '<button class="btn" name="status" value="resolved">Resolved</button>' : ''}
          ${status !== 'dismissed' ? '<button class="btn secondary" name="status" value="dismissed">Dismiss</button>' : ''}
          ${status !== 'open' ? '<button class="btn secondary" name="status" value="open">Reopen</button>' : ''}
        </form>
      </li>`).join('')}</ul>` : ui.emptyState({ iconName: 'check', title: status === 'open' ? 'No open reports' : `No ${status} reports`, text: 'Reports from the "Report this listing" link on profiles and business pages appear here.' });
    const content = ui.pageHeader({ title: 'Listing reports', description: 'Fix the listing yourself, then mark the report resolved. Reports never change a listing automatically.' })
      + `<nav class="gbd-tabs" aria-label="Report status">${tabs}</nav>` + ui.card({ body: list });
    send(ctx.res, adminLayout('reports', { title: 'Listing reports', currentUser: ctx.currentUser, session: ctx.session, body: content }));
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
    send(ctx.res, layout({ title: 'Report this listing', currentUser: ctx.currentUser, session: ctx.session, description: 'Report an inaccurate or inappropriate listing on Tovara.', body: reportForm(ctx, listing) }));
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
      return send(ctx.res, layout({ title: 'Report this listing', currentUser: ctx.currentUser, session: ctx.session, body: reportForm(ctx, listing, { error: result.error, values: b }) }), 400);
    }
    send(ctx.res, layout({ title: 'Report sent', currentUser: ctx.currentUser, session: ctx.session, body: `<section class="section container report-page"><div class="report-card"><h1>Thanks, we'll check it</h1><p>Your report about ${e(result.listing.name)} is in Tovara's review queue.</p><a class="btn secondary" href="${e(result.listing.href)}">Back to the listing</a></div></section>` }));
  });
};
