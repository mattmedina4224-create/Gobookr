'use strict';
// Admin console sections added in the Dec 2026 redesign: Professionals, Businesses, Subscriptions,
// Analytics, AI tools, Imports, Duplicate review, Settings and global search. Read-only except where a
// form posts to an existing admin action. Every route checks admin access before reading anything.

const { send } = require('../lib/http');
const { escapeHtml: e } = require('../lib/util');
const { requireAdmin } = require('../lib/admin');
const { adminLayout } = require('../lib/admin-shell');
const ui = require('../lib/admin-ui');
const data = require('../lib/admin-data');
const events = require('../lib/marketplace-events');

const { fmt } = ui;
const PER_PAGE = 25;
const STATES = ['AL','AK','AZ','AR','CA','CO','CT','DE','DC','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT','VA','WA','WV','WI','WY'];
const stateOptions = [['', 'All states'], ...STATES.map((s) => [s, s])];
const CLAIM_LABEL = { claimed: ['Claimed', 'good'], claim_pending: ['Claim pending', 'warn'], unclaimed: ['Unclaimed', 'neutral'] };
const claimBadge = (s) => { const [t, tone] = CLAIM_LABEL[s] || [s || 'Unknown', 'neutral']; return ui.badge(t, tone); };
const pageNum = (q) => Math.max(1, Math.min(10000, Number.parseInt(q.page, 10) || 1));
const str = (v, max = 100) => String(v || '').trim().slice(0, max);
const render = (ctx, key, title, body, extra = {}) => send(ctx.res, adminLayout(key, { title, currentUser: ctx.currentUser, session: ctx.session, body, query: ctx.query, ...extra }));
const weekLabel = (d) => new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const pct = (a, b) => (b ? Math.round((a / b) * 100) + '%' : '—');

module.exports = function (router) {
  // ---- Professionals ----------------------------------------------------------------------------
  router.get('/admin/professionals', async (ctx) => {
    if (!requireAdmin(ctx)) return;
    const q = ctx.query || {};
    const f = { q: str(q.q), claim: str(q.claim, 20), state: str(q.state, 2).toUpperCase(), category: ui.CATEGORY_LABELS[q.category] ? q.category : '', license: ['submitted', 'verified'].includes(q.license) ? q.license : '', booking: ['has', 'missing'].includes(q.booking) ? q.booking : '' };
    const page = pageNum(q);
    const sum = data.proSummary();
    const { total, rows } = data.professionals({ ...f, page, perPage: PER_PAGE });
    const csrf = ui.csrfField(ctx.session);
    const kpis = `<div class="ta-kpis">${[
      ui.kpi({ label: 'All professionals', value: fmt(sum.total) }),
      ui.kpi({ label: 'Claimed by the professional', value: fmt(sum.claimed), note: pct(sum.claimed, sum.total) + ' of listings', href: '/admin/professionals?claim=claimed' }),
      ui.kpi({ label: 'Claims pending', value: fmt(sum.pending), href: '/admin/profile-claims' }),
      ui.kpi({ label: 'With a booking link', value: fmt(sum.with_booking), note: pct(sum.with_booking, sum.total) + ' of listings', href: '/admin/professionals?booking=missing' }),
    ].join('')}</div>`;
    const filterBar = ui.filters('/admin/professionals', [
      { type: 'search', name: 'q', label: 'Search', value: f.q, placeholder: 'Name, workplace, city or #ID' },
      { type: 'select', name: 'claim', label: 'Status', value: f.claim, options: [['', 'Any status'], ['claimed', 'Claimed'], ['claim_pending', 'Claim pending'], ['unclaimed', 'Unclaimed']] },
      { type: 'select', name: 'category', label: 'Category', value: f.category, options: [['', 'All categories'], ...Object.entries(ui.CATEGORY_LABELS)] },
      { type: 'select', name: 'state', label: 'State', value: f.state, options: stateOptions },
      { type: 'select', name: 'license', label: 'Credentials', value: f.license, options: [['', 'Any'], ['submitted', 'Waiting for review'], ['verified', 'Verified']] },
      { type: 'select', name: 'booking', label: 'Booking link', value: f.booking, options: [['', 'Any'], ['has', 'Has a link'], ['missing', 'Missing']] },
    ]);
    const table = ui.table([{ label: 'Professional' }, { label: 'Location' }, { label: 'Status' }, { label: 'Booking' }, { label: 'Credentials' }, { label: 'Source', className: 'ta-nowrap' }, { label: 'Added', className: 'ta-nowrap' }, { label: '', className: 'ta-actions' }], rows.map((r) => [
      `<a href="/pro/${Number(r.id)}" target="_blank" rel="noopener">${e(r.business_name || 'Unnamed')}</a><span class="ta-sub">#${Number(r.id)}${r.workplace_name ? ' · ' + e(r.workplace_name) : ''}${r.categories.length ? ' · ' + e(r.categories.map((c) => ui.CATEGORY_LABELS[c] || c).join(', ')) : ''}</span>`,
      e([r.city, r.state].filter(Boolean).join(', ') || '—'),
      claimBadge(r.claim_status) + (r.claim_status === 'claimed' && !Number(r.onboarding_completed) ? `<span class="ta-sub">Setup not finished</span>` : ''),
      r.has_booking ? ui.badge('Linked', 'good') : ui.badge('Missing', 'warn'),
      Number(r.license_verified) ? ui.badge('Verified', 'good') : r.has_license ? ui.badge('To review', 'warn') : '<span class="ta-sub">None</span>',
      e(r.source_name || 'Self-created'),
      e(ui.date(r.created_at)),
      r.has_license && !Number(r.license_verified) ? `<form method="POST" action="/admin/licenses/${Number(r.id)}/verify">${csrf}<button class="ta-btn ta-btn-sm ta-btn-ghost" type="submit">Verify license</button></form>` : '',
    ]), { emptyTitle: 'No professionals match', emptyText: 'Try a different search or reset the filters.', caption: 'Professionals' });
    const body = ui.header({ title: 'Professionals', description: 'Every professional listing, imported or self-created. Open a listing to see it as customers do.', actions: '<a class="ta-btn ta-btn-ghost" href="/admin/new-pros">Unclaimed outreach</a><a class="ta-btn ta-btn-ghost" href="/admin/licenses">Credentials</a>' })
      + kpis + ui.card({ flush: true, body: filterBar + table + ui.pager('/admin/professionals', Object.fromEntries(Object.entries(f).filter(([, v]) => v)), page, PER_PAGE, total) });
    render(ctx, 'professionals', 'Professionals', body);
  });

  // ---- Businesses -------------------------------------------------------------------------------
  router.get('/admin/businesses', async (ctx) => {
    if (!requireAdmin(ctx)) return;
    const q = ctx.query || {};
    const f = { q: str(q.q), claim: str(q.claim, 20), state: str(q.state, 2).toUpperCase(), team: q.team === 'has' ? 'has' : '' };
    const page = pageNum(q);
    const sum = data.shopSummary();
    const { total, rows } = data.businesses({ ...f, page, perPage: PER_PAGE });
    const kpis = `<div class="ta-kpis">${[
      ui.kpi({ label: 'Business pages', value: fmt(sum.total) }),
      ui.kpi({ label: 'Claimed by the owner', value: fmt(sum.claimed), note: pct(sum.claimed, sum.total) + ' of businesses', href: '/admin/businesses?claim=claimed' }),
      ui.kpi({ label: 'Claims pending', value: fmt(sum.pending), href: '/admin/shop-claims' }),
      ui.kpi({ label: 'Businesses with a team', value: fmt(sum.with_team), note: `${fmt(sum.staff)} team members joined`, href: '/admin/businesses?team=has' }),
    ].join('')}</div>`;
    const filterBar = ui.filters('/admin/businesses', [
      { type: 'search', name: 'q', label: 'Search', value: f.q, placeholder: 'Business name, city or #ID' },
      { type: 'select', name: 'claim', label: 'Ownership', value: f.claim, options: [['', 'Any'], ['claimed', 'Claimed'], ['claim_pending', 'Claim pending'], ['unclaimed', 'Unclaimed']] },
      { type: 'select', name: 'state', label: 'State', value: f.state, options: stateOptions },
      { type: 'select', name: 'team', label: 'Team', value: f.team, options: [['', 'Any'], ['has', 'Has team members']] },
    ]);
    const OUT = { not_contacted: 'Not contacted', contacted: 'Contacted', replied: 'Replied', claimed: 'Claimed', do_not_contact: 'Do not contact' };
    const table = ui.table([{ label: 'Business' }, { label: 'Location' }, { label: 'Ownership' }, { label: 'Team', className: 'ta-num' }, { label: 'Categories', className: 'ta-num' }, { label: 'Outreach' }, { label: 'Source' }], rows.map((r) => [
      `<a href="/shop/${Number(r.id)}" target="_blank" rel="noopener">${e(r.name || 'Unnamed')}</a><span class="ta-sub">#${Number(r.id)}</span>`,
      e([r.city, r.state].filter(Boolean).join(', ') || '—'),
      claimBadge(r.claim_status) + (r.has_owner ? '<span class="ta-sub">Owner account linked</span>' : '') + (r.pending_claims ? `<span class="ta-sub"><a href="/admin/shop-claims">${fmt(r.pending_claims)} pending claim${r.pending_claims === 1 ? '' : 's'}</a></span>` : ''),
      fmt(r.staff), fmt(r.categories),
      e(OUT[r.outreach_status] || r.outreach_status || '—'),
      e(r.source_name || 'Self-created'),
    ]), { emptyTitle: 'No businesses match', emptyText: 'Try a different search or reset the filters.', caption: 'Businesses' });
    const body = ui.header({ title: 'Businesses', description: 'Business pages, who owns them, and their teams. Owner details stay private; claims show what’s needed to verify ownership.', actions: '<a class="ta-btn ta-btn-ghost" href="/admin/outreach">Business outreach</a><a class="ta-btn ta-btn-ghost" href="/admin/shop-claims">Business claims</a>' })
      + kpis + ui.card({ flush: true, body: filterBar + table + ui.pager('/admin/businesses', Object.fromEntries(Object.entries(f).filter(([, v]) => v)), page, PER_PAGE, total) });
    render(ctx, 'businesses', 'Businesses', body);
  });

  // ---- Subscriptions ----------------------------------------------------------------------------
  router.get('/admin/subscriptions', async (ctx) => {
    if (!requireAdmin(ctx)) return;
    const q = ctx.query || {};
    const state = data.SUB_STATES.includes(q.state) ? q.state : '';
    const page = pageNum(q);
    const s = data.subscriptionSummary();
    const { total, rows } = data.subscriptions({ state, page, perPage: PER_PAGE });
    const ending = data.trialsEndingSoon(14);
    const LABEL = { active: ['Paying', 'good'], trialing: ['Free trial', 'accent'], trial_ended: ['Trial ended', 'neutral'], past_due: ['Past due', 'bad'], canceled: ['Canceled', 'neutral'] };
    const kpis = `<div class="ta-kpis">${[
      ui.kpi({ label: 'Paying Pro subscribers', value: fmt(s.active || 0), note: 'Active Stripe subscriptions', href: '/admin/subscriptions?state=active' }),
      ui.kpi({ label: 'In a free trial', value: fmt(s.trialing || 0), note: `${fmt(ending.length)} ending in the next 14 days`, href: '/admin/subscriptions?state=trialing' }),
      ui.kpi({ label: 'Trial ended, not subscribed', value: fmt(s.trial_ended || 0), href: '/admin/subscriptions?state=trial_ended' }),
      ui.kpi({ label: 'Monthly recurring revenue', value: '$' + fmt((s.active || 0) * 20), note: 'Paying subscribers × $20 list price. Stripe has the exact figure.', tag: ui.notTracked('Estimate') }),
    ].join('')}</div>`;
    const tabs = `<nav class="ta-tabs" aria-label="Subscription status">${[['', 'All'], ['active', 'Paying'], ['trialing', 'Free trial'], ['trial_ended', 'Trial ended'], ['past_due', 'Past due'], ['canceled', 'Canceled']].map(([v, l]) => `<a class="ta-tab${state === v ? ' is-active' : ''}" href="/admin/subscriptions${v ? '?state=' + v : ''}"${state === v ? ' aria-current="page"' : ''}>${l}${v ? `<small>${fmt(s[v] || 0)}</small>` : ''}</a>`).join('')}</nav>`;
    const table = ui.table([{ label: 'Professional' }, { label: 'Status' }, { label: 'Trial ends' }, { label: 'Renews' }, { label: 'Stripe' }, { label: 'Started' }], rows.map((r) => {
      const [t, tone] = LABEL[r.state] || [r.state || 'Unknown', 'neutral'];
      return [
        r.pro_id ? `<a href="/pro/${Number(r.pro_id)}" target="_blank" rel="noopener">${e(r.business_name || 'Professional #' + r.pro_id)}</a><span class="ta-sub">${e([r.city, r.region].filter(Boolean).join(', '))}</span>` : '—',
        ui.badge(t, tone) + (r.cancel_at_period_end ? '<span class="ta-sub">Cancels at period end</span>' : ''),
        e(ui.date(r.trial_ends_at)), e(ui.date(r.current_period_end)),
        r.stripe_linked ? ui.badge('Linked', 'good') : '<span class="ta-sub">Not linked</span>',
        e(ui.date(r.created_at)),
      ];
    }), { emptyTitle: 'No subscriptions here', caption: 'Subscriptions' });
    const endingCard = ui.card({ title: 'Free trials ending soon', description: 'Next 14 days, no billing attached yet.', body: ending.length ? `<ul class="ta-attention">${ending.map((t) => `<li><a href="/pro/${Number(t.pro_id)}" target="_blank" rel="noopener"><span>${e(t.business_name || 'Professional')}<span class="ta-sub">${e([t.city, t.state].filter(Boolean).join(', '))}</span></span><strong>${e(ui.date(t.trial_ends_at))}</strong></a></li>`).join('')}</ul>` : ui.empty('No trials end in the next 14 days', '', 'check') });
    const body = ui.header({ title: 'Subscriptions', description: 'Tovara Professional: 30-day free trial, then $20/month. This page only reads; billing changes happen in Stripe.' })
      + kpis + `<div class="ta-cols-2">${ui.card({ flush: true, body: tabs + table + ui.pager('/admin/subscriptions', state ? { state } : {}, page, PER_PAGE, total) })}${endingCard}</div>`;
    render(ctx, 'subscriptions', 'Subscriptions', body);
  });

  // ---- Analytics --------------------------------------------------------------------------------
  router.get('/admin/analytics', async (ctx) => {
    if (!requireAdmin(ctx)) return;
    const f = events.funnel();
    const weeks = data.weekly(12);
    const top = events.topSearches(30, 10);
    const states = data.prosByState(12);
    const shopStates = data.shopsByState(8);
    const topPros = data.topProfiles(30, 10);
    if (!f) { render(ctx, 'analytics', 'Analytics', ui.header({ title: 'Analytics' }) + ui.card({ body: ui.empty('Numbers are unavailable right now', 'The analytics query failed. Check the server logs; no estimates are shown in its place.') })); return; }
    const started = f.search_tracking_started ? ui.date(f.search_tracking_started) : '';
    const row = (label, key, note = '') => [e(label), fmt(f[key + '_7']), fmt(f[key + '_30']), note];
    const funnel = ui.table([{ label: 'Step' }, { label: '7 days', className: 'ta-num' }, { label: '30 days', className: 'ta-num' }, { label: '' }], [
      row('Searches', 'searches', started ? `<span class="ta-sub">Recorded since ${e(started)}</span>` : ''),
      row('Searches with results', 'searches_with_results', f.searches_30 ? `<span class="ta-sub">${pct(f.searches_with_results_30, f.searches_30)} of searches (30 days)</span>` : ''),
      row('Professional profile views', 'pro_views'),
      row('Business page views', 'shop_views'),
      row('Booking-link clicks', 'booking_clicks', '<span class="ta-sub">Clicks to booking sites, not confirmed appointments</span>'),
      row('Professional sign-ups', 'pro_signups'),
      row('Claims submitted', 'claims', '<span class="ta-sub">Business and profile claims</span>'),
      row('New paid subscriptions', 'paid_new'),
    ]);
    const chart = ui.lineChart({ width: 1160, height: 260, weeks: weeks.map((w) => weekLabel(w.wk)), series: [
      { label: 'Profile views', values: weeks.map((w) => w.views), tone: 'ink' },
      { label: 'Booking-link clicks', values: weeks.map((w) => w.clicks), tone: 'accent' },
      { label: 'Searches', values: weeks.map((w) => w.searches), tone: 'muted' },
    ] });
    const searches = ui.table([{ label: 'Service' }, { label: 'Place' }, { label: 'Searches', className: 'ta-num' }, { label: 'No results', className: 'ta-num' }], top.map((t) => [e(ui.CATEGORY_LABELS[t.category] || t.category || 'Any'), e(t.place || 'Anywhere'), fmt(t.n), t.empty ? `<strong>${fmt(t.empty)}</strong>` : '0']), { emptyTitle: 'No searches recorded yet' });
    const proTable = ui.table([{ label: 'Professional' }, { label: 'Views', className: 'ta-num' }, { label: 'Booking clicks', className: 'ta-num' }], topPros.map((p) => [`<a href="/pro/${Number(p.pro_id)}" target="_blank" rel="noopener">${e(p.business_name || 'Professional')}</a><span class="ta-sub">${e([p.city, p.state].filter(Boolean).join(', '))}</span>`, fmt(p.views), fmt(p.clicks)]), { emptyTitle: 'No profile views recorded in 30 days' });
    const geo = ui.table([{ label: 'State' }, { label: 'Professionals', className: 'ta-num' }, { label: 'Claimed', className: 'ta-num' }, { label: 'Added in 30 days', className: 'ta-num' }], states.map((s) => [`<a href="/admin/professionals?state=${e(s.state)}">${e(s.state)}</a>`, fmt(s.total), fmt(s.claimed), fmt(s.new_30)]), { emptyTitle: 'No listings with a state yet' });
    const body = ui.header({ title: 'Analytics', description: 'Real recorded events only. Booking clicks are people leaving for a booking site, not confirmed appointments.' })
      + ui.card({ title: 'Weekly activity', description: 'Last 12 weeks.', body: chart + '<p class="ta-footnote">Visits by owners and obvious crawlers are not counted. Views and clicks before Nov 30, 2026 were not crawler-filtered (spikes Nov 24–26).</p>' })
      + `<div class="ta-cols-even">${ui.card({ title: 'Customer journey', description: 'Search → profile → booking click, with sign-ups and claims.', flush: true, body: funnel + '<p class="ta-footnote" style="padding:0 20px 12px">Searches store only the service and place, never who searched.</p>' })}${ui.card({ title: 'Top searches', description: 'Last 30 days. “No results” shows where inventory is missing.', flush: true, body: searches })}</div>`
      + `<div class="ta-cols-even ta-section-gap">${ui.card({ title: 'Geographic growth', description: 'Professional listings by state.', flush: true, body: geo })}<div class="ta-stack">${ui.card({ title: 'Businesses by state', body: ui.barList(shopStates.map((s) => ({ label: s.state, value: s.total, note: `${fmt(s.claimed)} claimed` }))) })}${ui.card({ title: 'Most viewed professionals', description: 'Last 30 days.', flush: true, body: proTable })}</div></div>`;
    render(ctx, 'analytics', 'Analytics', body);
  });

  // ---- AI tools ---------------------------------------------------------------------------------
  router.get('/admin/ai', async (ctx) => {
    if (!requireAdmin(ctx)) return;
    const usage = data.aiUsage(30);
    const keySet = Boolean(String(process.env.ANTHROPIC_API_KEY || '').trim());
    let usageCard;
    if (!usage) {
      usageCard = ui.card({ title: 'AI usage', body: ui.empty('Not tracked yet', 'Usage and cost tracking starts when the AI Profile Builder is released. It is built and waiting for your approval.', 'sparkles') });
    } else {
      const totalReq = usage.rows.reduce((a, r) => a + Number(r.requests || 0), 0);
      const totalCost = usage.rows.reduce((a, r) => a + Number(r.cost_microusd || 0), 0);
      usageCard = `<div class="ta-kpis">${[
        ui.kpi({ label: 'AI requests (30 days)', value: fmt(totalReq) }),
        ui.kpi({ label: 'AI cost (30 days)', value: '$' + (totalCost / 1e6).toFixed(2) }),
        ui.kpi({ label: 'Requests today', value: fmt(usage.today.requests), note: `$${(Number(usage.today.cost || 0) / 1e6).toFixed(2)} spent today` }),
      ].join('')}</div>` + ui.card({ title: 'Requests by feature', flush: true, body: ui.table([{ label: 'Feature' }, { label: 'Result' }, { label: 'Requests', className: 'ta-num' }, { label: 'Tokens in / out', className: 'ta-num' }, { label: 'Cost', className: 'ta-num' }, { label: 'Avg time', className: 'ta-num' }], usage.rows.map((r) => [e(String(r.feature).replace(/_/g, ' ')), e(r.status), fmt(r.requests), `${fmt(r.input_tokens)} / ${fmt(r.output_tokens)}`, '$' + (Number(r.cost_microusd) / 1e6).toFixed(4), `${fmt(r.avg_latency_ms)} ms`]), { emptyTitle: 'No AI requests in 30 days' }) });
    }
    const features = ui.table([{ label: 'Feature' }, { label: 'Status' }, { label: 'What it does' }], [
      ['<strong>AI Profile Builder</strong>', ui.badge('Built · awaiting approval', 'accent'), 'Drafts bios, specialties and service descriptions from a professional’s own details. They approve every item.'],
      ['<strong><a href="/admin/ai-guide">AI Guide</a></strong>', ui.badge('Built · off until you turn it on', 'accent'), 'Walkthroughs and setup checklists for new customers, professionals and business owners, plus a help assistant. AI answers only for questions the FAQ can’t answer.'],
      ['<strong>AI Portfolio Organizer</strong>', ui.badge('Planned', 'neutral'), 'Suggests tags and galleries for uploaded work photos. Professionals confirm tags before they’re searchable.'],
      ['<strong>AI Beauty Match</strong>', ui.badge('Planned', 'neutral'), 'Customers describe what they want in plain words; Tovara searches real listings and explains each match.'],
    ]);
    const body = ui.header({ title: 'AI tools', description: 'Tovara’s AI features, their usage and cost. Professionals test the Profile Builder from their own dashboard.' })
      + `<div class="ta-cols-2"><div>${usageCard}</div>${ui.card({ title: 'Provider', body: `<dl class="ta-kv"><dt>AI provider</dt><dd>Anthropic Claude API</dd><dt>API key in this environment</dt><dd>${keySet ? ui.badge('Configured', 'good') : ui.badge('Not configured', 'warn')}</dd><dt>Spending limits</dt><dd>Per-account monthly limits and a daily ceiling for the whole site</dd></dl>` })}</div>`
      + ui.card({ title: 'Features', flush: true, body: features });
    render(ctx, 'ai', 'AI tools', body);
  });

  // ---- Imports ----------------------------------------------------------------------------------
  router.get('/admin/imports', async (ctx) => {
    if (!requireAdmin(ctx)) return;
    const src = data.sources();
    const runs = data.discoveryRuns(10);
    const proTable = ui.table([{ label: 'Source' }, { label: 'Listings', className: 'ta-num' }, { label: 'Claimed', className: 'ta-num' }, { label: 'No booking link', className: 'ta-num' }, { label: 'Not checked in 30 days', className: 'ta-num' }, { label: 'Last checked' }],
      src.pros.map((s) => [e(s.source), fmt(s.total), fmt(s.claimed), s.no_booking ? `<strong>${fmt(s.no_booking)}</strong>` : '0', s.stale ? ui.badge(fmt(s.stale), 'warn') : '0', e(ui.date(s.last_checked))]), { emptyTitle: 'No professional listings yet' });
    const shopTable = ui.table([{ label: 'Source' }, { label: 'Businesses', className: 'ta-num' }, { label: 'Claimed', className: 'ta-num' }, { label: 'Not checked in 30 days', className: 'ta-num' }, { label: 'Last checked' }],
      src.shops.map((s) => [e(s.source), fmt(s.total), fmt(s.claimed), s.stale ? ui.badge(fmt(s.stale), 'warn') : '0', e(ui.date(s.last_checked))]), { emptyTitle: 'No business pages yet' });
    const runTable = ui.table([{ label: 'Run' }, { label: 'Status' }, { label: 'Found', className: 'ta-num' }, { label: 'Queued', className: 'ta-num' }, { label: 'Duplicates', className: 'ta-num' }, { label: 'Rejected', className: 'ta-num' }, { label: 'Started' }],
      runs.map((r) => [`${e(r.source_name || 'Discovery')}${r.state ? ' · ' + e(r.state) : ''}${r.error_message ? `<span class="ta-sub">${e(String(r.error_message).slice(0, 160))}</span>` : ''}`, ui.badge(r.status || 'unknown', r.error_message ? 'bad' : r.status === 'completed' || r.status === 'done' ? 'good' : 'neutral'), fmt(r.discovered_count), fmt(r.queued_count), fmt(r.duplicate_count), fmt(r.rejected_count), e(ui.date(r.started_at, true))]), { emptyTitle: 'No discovery runs recorded' });
    const body = ui.header({ title: 'Imports', description: 'Where listings came from, how fresh they are, and what the import runs did. Imports never overwrite claimed information.', actions: '<a class="ta-btn ta-btn-ghost" href="/admin/imports/duplicates">Duplicate review</a><a class="ta-btn ta-btn-ghost" href="/admin/shop-expansion">Coverage by state</a>' })
      + ui.card({ title: 'Professional sources', flush: true, body: proTable })
      + ui.card({ title: 'Business sources', flush: true, body: shopTable })
      + ui.card({ title: 'Discovery runs', description: 'Most recent 10.', flush: true, body: runTable });
    render(ctx, 'imports', 'Imports', body);
  });

  router.get('/admin/imports/duplicates', async (ctx) => {
    if (!requireAdmin(ctx)) return;
    const d = data.duplicateGroups(40);
    const ids = (list) => (Array.isArray(list) ? list : String(list || '').replace(/[{}]/g, '').split(',')).filter(Boolean).map(Number).filter(Number.isFinite);
    const links = (list) => ids(list).map((id) => `<a href="/pro/${id}" target="_blank" rel="noopener">#${id}</a>`).join(' · ');
    const byName = ui.table([{ label: 'Name' }, { label: 'Location' }, { label: 'Listings', className: 'ta-num' }, { label: 'Open' }], d.byName.map((g) => [e(g.name), e([g.city, g.state].filter(Boolean).join(', ') || '—'), fmt(g.n), links(g.ids)]), { emptyTitle: 'No same-name duplicates found', emptyText: 'Listings with the same name in the same city appear here.' });
    const byLink = ui.table([{ label: 'Booking link' }, { label: 'Listings', className: 'ta-num' }, { label: 'Open' }], d.byLink.map((g) => [`<span class="ta-evidence">${e(g.key)}</span>`, fmt(g.n), links(g.ids)]), { emptyTitle: 'No shared booking links found' });
    const body = ui.header({ title: 'Duplicate review', description: 'Likely duplicate professional listings. Nothing is merged or hidden automatically; review each one and report or fix it.' })
      + `<p class="ta-note">Same-name matches can be different people (common names, shared shop names). A shared booking link is a stronger signal, unless it’s a business-wide booking page.</p>`
      + ui.card({ title: 'Same name in the same city', flush: true, body: byName })
      + ui.card({ title: 'Same booking link', flush: true, body: byLink });
    render(ctx, 'duplicates', 'Duplicate review', body);
  });

  // ---- Settings ---------------------------------------------------------------------------------
  router.get('/admin/settings', async (ctx) => {
    if (!requireAdmin(ctx)) return;
    const list = data.admins();
    const audit = data.auditLog(25);
    const env = (k) => Boolean(String(process.env[k] || '').trim());
    const stripeKey = String(process.env.STRIPE_SECRET_KEY || '');
    const stripeMode = /^sk_live_|^rk_live_/.test(stripeKey) ? ui.badge('Live mode', 'good') : /^sk_test_|^rk_test_/.test(stripeKey) ? ui.badge('Test mode', 'accent') : stripeKey ? ui.badge('Disabled here (not a Stripe key)', 'neutral') : ui.badge('Not configured', 'warn');
    const yes = (k, label = 'Configured') => (env(k) ? ui.badge(label, 'good') : ui.badge('Not configured', 'warn'));
    const admins = ui.table([{ label: 'Administrator' }, { label: 'Email' }, { label: 'Admin since' }], list.map((a) => [`${e(a.name || 'Administrator')}${Number(a.user_id) === Number(ctx.currentUser.id) ? ' ' + ui.badge('You', 'accent') : ''}`, e(Number(a.user_id) === Number(ctx.currentUser.id) ? a.email : ui.maskEmail(a.email)), e(ui.date(a.granted_at))]), { emptyTitle: 'No administrators found' });
    const auditTable = audit === null ? ui.empty('Not tracked yet', 'The admin access audit table is not in this database.')
      : ui.table([{ label: 'Event' }, { label: 'By' }, { label: 'Account' }, { label: 'When' }], audit.map((a) => [e(String(a.event).replace(/_/g, ' ')), e(a.actor), e(ui.maskEmail(a.email)), e(ui.date(a.created_at, true))]), { emptyTitle: 'No admin access changes recorded' });
    const config = `<dl class="ta-kv">
      <dt>Environment</dt><dd>${ui.badge(process.env.VERCEL_ENV || 'local', process.env.VERCEL_ENV === 'production' ? 'good' : 'neutral')}</dd>
      <dt>Stripe</dt><dd>${stripeMode}</dd>
      <dt>Stripe webhook secret</dt><dd>${yes('STRIPE_WEBHOOK_SECRET')}</dd>
      <dt>Pro price</dt><dd>${ui.badge('$20/month', 'neutral')} <span class="ta-sub">Looked up in Stripe by its lookup key</span></dd>
      <dt>Email sending</dt><dd>${yes('RESEND_API_KEY')}</dd>
      <dt>Photo storage</dt><dd>${env('SUPABASE_URL') && env('SUPABASE_SERVICE_ROLE_KEY') ? ui.badge('Configured', 'good') : ui.badge('Not configured', 'warn')}</dd>
      <dt>Google sign-in</dt><dd>${yes('GOOGLE_CLIENT_ID')}</dd>
      <dt>AI provider key</dt><dd>${yes('ANTHROPIC_API_KEY')}</dd>
      <dt>Business teams</dt><dd>${env('BUSINESS_TEAMS_ENABLED') ? ui.badge('On', 'good') : ui.badge('Off', 'neutral')}</dd>
    </dl><p class="ta-footnote">Only whether each setting exists is shown, never its value. Settings are changed in Vercel.</p>`;
    const body = ui.header({ title: 'Settings', description: 'Who can administer Tovara, recent access changes, and how this environment is configured.' })
      + `<div class="ta-cols-2"><div class="ta-stack">${ui.card({ title: 'Administrators', description: 'Access is granted only after the owner authorizes it and the account verifies its email. Nothing on this page can grant access.', flush: true, body: admins })}${ui.card({ title: 'Admin access audit log', description: 'Most recent 25 events.', flush: true, body: auditTable })}</div>${ui.card({ title: 'Configuration', body: config })}</div>`;
    render(ctx, 'settings', 'Settings', body);
  });

  // ---- Global search ----------------------------------------------------------------------------
  router.get('/admin/search', async (ctx) => {
    if (!requireAdmin(ctx)) return;
    const term = str(ctx.query.q);
    const r = data.search(term);
    const none = term.length >= 2 && !r.pros.length && !r.shops.length && !r.users.length;
    const pros = ui.table([{ label: 'Professional' }, { label: 'Location' }, { label: 'Status' }], r.pros.map((p) => [`<a href="/pro/${Number(p.id)}" target="_blank" rel="noopener">${e(p.business_name || 'Unnamed')}</a><span class="ta-sub">#${Number(p.id)}</span>`, e([p.city, p.state].filter(Boolean).join(', ')), claimBadge(p.claim_status)]), { emptyTitle: 'No professionals match' });
    const shops = ui.table([{ label: 'Business' }, { label: 'Location' }, { label: 'Ownership' }], r.shops.map((s) => [`<a href="/shop/${Number(s.id)}" target="_blank" rel="noopener">${e(s.name || 'Unnamed')}</a><span class="ta-sub">#${Number(s.id)}</span>`, e([s.city, s.state].filter(Boolean).join(', ')), claimBadge(s.claim_status)]), { emptyTitle: 'No businesses match' });
    const users = r.users.length ? ui.card({ title: 'Account', description: 'Exact email match. Only the account’s role and links are shown.', body: r.users.map((u) => `<dl class="ta-kv"><dt>Account</dt><dd>#${Number(u.id)} · ${e(u.role)}</dd><dt>Created</dt><dd>${e(ui.date(u.created_at))}</dd>${u.pro_id ? `<dt>Professional profile</dt><dd><a href="/pro/${Number(u.pro_id)}">#${Number(u.pro_id)}</a></dd>` : ''}${u.shop_id ? `<dt>Business</dt><dd><a href="/shop/${Number(u.shop_id)}">#${Number(u.shop_id)}</a></dd>` : ''}</dl>`).join('') }) : '';
    const body = ui.header({ title: term ? `Results for “${term}”` : 'Search', description: 'Searches professional and business names, or an ID like #1118. Enter a full email address to look up one account.' })
      + (term.length < 2 ? ui.card({ body: ui.empty('Type at least 2 characters', 'Use the search box at the top of any admin page.', 'search') })
        : none ? ui.card({ body: ui.empty('Nothing found', 'Try part of the name, or an ID like #1118.', 'search') })
          : users + `<div class="ta-cols-even">${ui.card({ title: 'Professionals', flush: true, body: pros, action: `<a href="/admin/professionals?q=${encodeURIComponent(term)}">See all</a>` })}${ui.card({ title: 'Businesses', flush: true, body: shops, action: `<a href="/admin/businesses?q=${encodeURIComponent(term)}">See all</a>` })}</div>`);
    render(ctx, 'search', 'Search', body, { searchValue: term });
  });
};
