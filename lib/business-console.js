'use strict';
// My Business: the business owner's console. Same design system as the admin console (lib/admin-ui.js,
// public/admin.css): charcoal sidebar, top bar with a business switcher, notifications and account menu.
// Pure rendering. routes/shop-profile-routes.js loads the data and has already checked that the signed-in
// account owns the claimed business being shown; `shops` only ever contains that account's own businesses.

const { escapeHtml: e } = require('./util');
const ui = require('./admin-ui');
const UI = require('./dashboard-ui');

const { icon, fmt } = ui;
// The caller passes its shop-profile module (for publicUrl), so this file never loads the database itself.
let P = { publicUrl: () => '' };
const v = (x) => e(x == null ? '' : String(x));
const q = (shop, extra = '') => `?shop=${Number(shop.id)}${extra}`;
const link = (shop, tab) => '/dashboard/shop' + q(shop, tab && tab !== 'overview' ? `&tab=${tab}` : '');
const csrfField = (csrf) => `<input type="hidden" name="_csrf" value="${v(csrf)}" />`;

// Sidebar: the eight sections. A section with `items` expands; `keys` are the tabs that light it up.
const NAV = [
  { key: 'overview', label: 'Overview', icon: 'dashboard' },
  { key: 'listing-group', label: 'My Business Profile', icon: 'store', items: [
    { key: 'listing', label: 'Profile & checklist' },
    { key: 'profile', label: 'Details & description' },
    { key: 'settings', label: 'Location, hours & links' },
    { key: 'photos', label: 'Photos & branding' },
    { key: 'services', label: 'Services & pricing' },
  ] },
  { key: 'team', label: 'My Team', icon: 'users', count: 'requests' },
  { key: 'recruiting', label: 'Recruiting', icon: 'briefcase', count: 'applicants' },
  { key: 'analytics', label: 'Analytics', icon: 'chart' },
  { key: 'ai', label: 'AI Assistant', icon: 'sparkles' },
  { key: 'account', label: 'Settings', icon: 'settings' },
];
const TAB_KEYS = NAV.flatMap((s) => (s.items ? s.items.map((i) => i.key) : [s.key]));
// Sections reachable from a page rather than the sidebar; they light up their parent item.
const PARENT = { reviews: 'team' };

const pill = (n) => (Number(n) > 0 ? `<span class="ta-nav-count">${Number(n) > 99 ? '99+' : Number(n)}</span>` : '');

function sidebar(shop, data, active) {
  active = PARENT[active] || active;
  const counts = { requests: data.team.filter((m) => m.status === 'requested').length, applicants: Number(data.newApplicants) || 0 };
  const items = NAV.map((s) => {
    if (!s.items) {
      const on = s.key === active;
      return `<li><a class="ta-nav-link${on ? ' is-active' : ''}" href="${link(shop, s.key)}"${on ? ' aria-current="page"' : ''}>${icon(s.icon)}<span>${e(s.label)}</span>${s.count ? pill(counts[s.count]) : ''}</a></li>`;
    }
    const open = s.items.some((i) => i.key === active);
    return `<li><details class="ta-nav-group"${open ? ' open' : ''}><summary class="ta-nav-link${open ? ' is-within' : ''}">${icon(s.icon)}<span>${e(s.label)}</span><span class="ta-nav-caret">${icon('chevronDown', 16)}</span></summary><ul>${s.items.map((i) => {
      const on = i.key === active;
      return `<li><a class="ta-nav-sub${on ? ' is-active' : ''}" href="${link(shop, i.key)}"${on ? ' aria-current="page"' : ''}><span>${e(i.label)}</span></a></li>`;
    }).join('')}</ul></details></li>`;
  }).join('');
  const foot = [
    `<a class="ta-nav-link" href="/shop/${Number(shop.id)}" target="_blank" rel="noopener">${icon('external')}<span>View public page</span></a>`,
    data.pro ? `<a class="ta-nav-link" href="/dashboard/pro">${icon('switch')}<span>Switch to pro dashboard</span></a>` : '',
  ].join('');
  return `<aside class="ta-sidebar" id="ta-sidebar" aria-label="My Business navigation">
    <div class="ta-brand"><a href="${link(shop, 'overview')}" class="ta-brand-link"><img src="/tovara-mark.svg?v=1" width="28" height="28" alt="" /><span class="ta-brand-word">tovara</span></a><span class="ta-brand-tag">Business</span>
      <button class="ta-iconbtn ta-drawer-close" type="button" data-ta-close aria-label="Close menu">${icon('close')}</button></div>
    <nav><ul class="ta-nav">${items}</ul></nav>
    <div class="ta-sidebar-foot">${foot}</div>
  </aside>`;
}

function mark(shop, size = 28) {
  const logo = P.publicUrl(shop.logo_url);
  return `<span class="tb-mark" style="--s:${size}px">${logo ? `<img src="${v(logo)}" alt="" />` : e(UI.initials(shop.name))}</span>`;
}

// Business switcher. Lists only businesses this account owns; switching keeps the current section.
function switcher(shop, shops, active) {
  const place = (s) => [s.city, s.state].filter(Boolean).join(', ');
  const tab = TAB_KEYS.includes(active) && active !== 'overview' ? active : '';
  const current = `${mark(shop)}<span class="tb-switch-text"><strong>${e(shop.name)}</strong><small>${e(place(shop))}</small></span>`;
  if (shops.length < 2) {
    return `<div class="tb-switch tb-switch-single">${current}</div>`;
  }
  const list = shops.map((s) => {
    const on = Number(s.id) === Number(shop.id);
    return `<li><a href="${link(s, tab)}"${on ? ' aria-current="true"' : ''}>${mark(s, 24)}<span><strong>${e(s.name)}</strong><small>${e(place(s))}</small></span>${on ? icon('check', 16) : ''}</a></li>`;
  }).join('');
  return `<details class="ta-menu tb-switch"><summary aria-label="Switch business. Current: ${v(shop.name)}">${current}<span class="tb-switch-caret">${icon('chevronDown', 16)}</span></summary>
    <div class="ta-menu-panel tb-switch-panel" role="menu"><p class="ta-menu-title">Your businesses (${shops.length})</p><ul class="ta-menu-list tb-switch-list">${list}</ul>
      <a class="tb-switch-more" href="/search?type=businesses">${icon('plus', 16)}<span>Claim another business</span></a></div></details>`;
}

function notifications(shop, data) {
  const requests = data.team.filter((m) => m.status === 'requested').length;
  const expired = data.team.filter((m) => m.status === 'pending' && m.expires_at && new Date(m.expires_at) < new Date()).length;
  const items = [
    requests ? { label: `${requests} ${requests === 1 ? 'professional wants' : 'professionals want'} to join your team`, href: link(shop, 'team'), icon: 'users' } : null,
    expired ? { label: `${expired} team ${expired === 1 ? 'invitation has' : 'invitations have'} expired`, href: link(shop, 'team'), icon: 'mail' } : null,
    !shop.profile_published_at ? { label: 'Your full page is not published yet', href: link(shop, 'settings') + '#publish', icon: 'eye' } : null,
  ].filter(Boolean);
  const list = items.length
    ? `<ul class="ta-menu-list">${items.map((i) => `<li><a href="${i.href}">${icon(i.icon, 16)}<span>${e(i.label)}</span></a></li>`).join('')}</ul>`
    : '<p class="ta-menu-empty">You’re all caught up.</p>';
  return `<details class="ta-menu ta-notify"><summary class="ta-iconbtn" aria-label="Notifications${items.length ? `, ${items.length} need attention` : ''}">${icon('bell')}${items.length ? `<span class="ta-dot">${items.length}</span>` : ''}</summary>
    <div class="ta-menu-panel" role="menu"><p class="ta-menu-title">For ${e(shop.name)}</p>${list}</div></details>`;
}

function accountMenu(shop, data) {
  const u = data.user || {};
  const name = String(u.name || '').trim() || 'Business owner';
  const ini = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || 'B';
  const links = [
    [link(shop, 'account'), 'settings', 'Account'],
    data.pro ? ['/dashboard/pro', 'switch', 'Pro dashboard'] : null,
    u.role === 'customer' ? ['/dashboard/customer', 'user', 'Customer dashboard'] : null,
    data.admin ? ['/admin', 'dashboard', 'Admin console'] : null,
    ['/', 'external', 'Tovara marketplace'],
  ].filter(Boolean);
  return `<details class="ta-menu ta-account"><summary class="ta-avatar" aria-label="Account menu">${e(ini)}</summary>
    <div class="ta-menu-panel" role="menu"><div class="ta-menu-who"><strong>${e(name)}</strong><span>${e(u.email || '')}</span></div>
      <ul class="ta-menu-list">${links.map(([href, ic, label]) => `<li><a href="${href}">${icon(ic, 16)}<span>${e(label)}</span></a></li>`).join('')}</ul>
      <form method="POST" action="/logout">${csrfField(data.csrf)}<button type="submit" class="ta-menu-signout">${icon('logout', 16)}<span>Sign out</span></button></form>
    </div></details>`;
}

function topbar(shop, shops, data, active) {
  return `<header class="ta-topbar tb-topbar">
    <button class="ta-iconbtn ta-menubtn" type="button" data-ta-open aria-controls="ta-sidebar" aria-expanded="false" aria-label="Open menu">${icon('menu')}</button>
    ${switcher(shop, shops, active)}
    <div class="ta-topbar-actions"><a class="ta-btn ta-btn-ghost tb-public" href="/shop/${Number(shop.id)}" target="_blank" rel="noopener">${icon('external', 16)}<span>View public page</span></a>${notifications(shop, data)}${accountMenu(shop, data)}</div>
  </header>`;
}

// Shown on every section until the page is approved.
function approvalBanner(shop, data) {
  const approval = require('./shop-approval');
  if (approval.isApproved(shop)) return '';
  const form = `<form method="POST" action="/dashboard/shop/approval" class="tb-approval-form">${csrfField(data.csrf)}<input type="hidden" name="shop" value="${Number(shop.id)}" />${approval.proofFields()}<button class="ta-btn" type="submit">Send for review</button></form>`;
  if (shop.approval_status === 'rejected') return ui.card({ title: 'Your business page was not approved', description: 'Customers can’t see it. Correct the details below and send it again.', body: `<p><strong>Reason:</strong> ${e(shop.approval_note || 'We could not verify this business.')}</p><p class="ta-footnote">Already listed on Tovara? <a href="/search?type=businesses">Find your business and claim it</a> instead.</p>${form}` });
  return ui.card({ title: 'Waiting for Tovara’s approval', description: 'We check every new business before it goes public. Keep building your page. Customers can’t see it yet, and we’ll email you when it’s decided.', body: `<details><summary>Add or change your verification details</summary>${form}</details>` });
}

function flash(f) {
  if (!f || !f.message) return '';
  return f.type === 'error' ? `<div class="ta-flash ta-flash-error" role="alert">${e(String(f.message).slice(0, 300))}</div>` : `<div class="ta-flash ta-flash-ok" role="status">${e(String(f.message).slice(0, 300))}</div>`;
}

function documentFor({ shop, shops, data, active, title, content, flash: f }) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <title>${e(title)} · ${e(shop.name)} · Tovara</title><meta name="robots" content="noindex,nofollow" />
  <link rel="preload" href="/fonts/Inter-Regular.woff2" as="font" type="font/woff2" crossorigin />
  <link rel="preload" href="/fonts/InterDisplay-SemiBold.woff2" as="font" type="font/woff2" crossorigin />
  <link rel="stylesheet" href="/styles.css?v=2026-11p" />
  <link rel="stylesheet" href="/gobookr-ui.css?v=2026-12seo" />
  <link rel="stylesheet" href="/dashboard-app.css?v=5" />
  <link rel="stylesheet" href="/shop-dashboard.css?v=4" />
  <link rel="stylesheet" href="/admin.css?v=4" />
  <link rel="stylesheet" href="/business.css?v=7" />
  <link rel="icon" type="image/svg+xml" href="/tovara-mark.svg?v=1" />
  <script src="/admin.js?v=1" defer></script>
  <script src="/shop-dashboard.js?v=3" defer></script>
</head>
<body class="ta-body tb-body">
  <a class="ta-skip" href="#ta-main">Skip to content</a>
  <div class="ta-app">
    ${sidebar(shop, data, active)}
    <div class="ta-scrim" data-ta-close hidden></div>
    <div class="ta-workspace">
      ${topbar(shop, shops, data, active)}
      <main class="ta-main" id="ta-main" tabindex="-1"><div class="ta-content tb-content sd">${flash(f)}${approvalBanner(shop, data)}${content}</div></main>
    </div>
  </div>
</body>
</html>`;
}

// ---- Overview ----------------------------------------------------------------------------------------------
const ITEM_TAB = { basics: 'settings', links: 'settings', hours: 'settings', logo: 'photos', cover: 'photos', about: 'profile', services: 'services', photos: 'photos', team: 'team', publish: 'settings' };
const dayLabel = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

function greeting(name) {
  const hour = Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: 'America/Denver' }).format(new Date()));
  const part = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const first = String(name || '').trim().split(/\s+/)[0];
  return first ? `${part}, ${first}` : part;
}

function overview(shop, data) {
  const c = data.completion; const a = data.analytics;
  const accepted = data.team.filter((m) => m.status === 'accepted').length;
  const place = [shop.neighborhood, shop.city, shop.state].filter(Boolean).join(', ');
  const hero = `<section class="ta-card tb-hero"><div class="tb-hero-main">
      ${mark(shop, 64)}
      <div class="tb-hero-text"><p class="tb-hello">${e(greeting(data.user && data.user.name))}</p><h1>${e(shop.name)}</h1>
        <p class="tb-hero-meta">${place ? `<span>${icon('pin', 15)}${e(place)}</span>` : ''}${require('./shop-approval').isApproved(shop) ? ui.badge('Verified owner', 'good') : ui.badge(shop.approval_status === 'rejected' ? 'Not approved' : 'Waiting for approval', 'warn')}${shop.profile_published_at ? ui.badge('Page published', 'good') : ui.badge('Not published', 'warn')}</p></div>
    </div>
    <div class="tb-hero-side">
      <a class="tb-strength" href="/dashboard/shop${q(shop, `&step=${data.suggestedStep}`)}">${UI.ring(c.percent, { size: 64, stroke: 6, label: 'Profile strength' })}<span><strong>Profile strength</strong><small>${c.next.length ? `${c.next.length} step${c.next.length === 1 ? '' : 's'} to a complete page` : 'Complete'}</small></span></a>
      <div class="tb-hero-actions"><a class="ta-btn" href="${link(shop, 'profile')}">${icon('pencil', 16)}<span>Edit business</span></a><a class="ta-btn ta-btn-ghost" href="/shop/${Number(shop.id)}?preview=1" target="_blank" rel="noopener">${icon('external', 16)}<span>${shop.profile_published_at ? 'Preview page' : 'Preview before publishing'}</span></a></div>
    </div></section>`;

  const since = a.firstAt ? ` · counting since ${ui.date(a.firstAt)}` : '';
  const kpis = `<div class="ta-kpis">${[
    ui.kpi({ label: 'Profile views', value: a.ok ? fmt(a.views30) : '—', note: a.ok ? `Last 30 days · ${fmt(a.views7)} in the last 7${since}` : 'Unavailable right now', href: link(shop, 'analytics') }),
    ui.kpi({ label: 'Booking-link clicks', value: a.ok ? fmt(a.clicks30) : '—', note: !shop.booking_url ? 'Add a booking link to start counting' : a.ok ? `Last 30 days · ${fmt(a.clicks7)} in the last 7` : 'Unavailable right now', href: shop.booking_url ? link(shop, 'analytics') : link(shop, 'settings') }),
    ui.kpi({ label: 'Team members', value: fmt(accepted), note: data.pendingInvites ? `${data.pendingInvites} invitation${data.pendingInvites === 1 ? '' : 's'} pending` : 'On your public page', href: link(shop, 'team') }),
    ui.kpi({ label: 'Profile status', value: `${c.percent}%`, note: `${c.items.length - c.next.length} of ${c.items.length} setup steps done`, href: `/dashboard/shop${q(shop, `&step=${data.suggestedStep}`)}` }),
  ].join('')}</div>`;

  const series = a.series || [];
  const chart = !a.ok ? ui.empty('Analytics are unavailable right now', 'Nothing is lost. Try again in a few minutes.', 'chart')
    : a.viewsAll + a.clicksAll === 0 ? ui.empty('No visits recorded yet', 'Share your page link and visits will appear here within minutes. Your own visits are not counted.', 'chart')
      : ui.lineChart({ weeks: series.map((d) => dayLabel(d.day)), tickEvery: 7, firstColumn: 'Day', label: 'Profile views and booking-link clicks per day', height: 200, series: [
        { label: 'Profile views', values: series.map((d) => d.views), tone: 'ink' },
        { label: 'Booking-link clicks', values: series.map((d) => d.clicks), tone: 'accent' },
      ] });
  const activityCard = ui.card({ title: 'Last 30 days', description: 'Visits to your public page and clicks on its Book button.', action: `<a href="${link(shop, 'analytics')}">Analytics</a>`, body: chart });

  const todo = c.next; // open items, most valuable first
  const next = ui.card({ title: todo.length ? 'Finish your page' : 'Your page is complete', description: todo.length ? 'Complete pages earn more trust and more bookings.' : 'Keep photos and services fresh so customers see what you offer today.',
    action: `<span class="tb-count">${c.items.length - todo.length}/${c.items.length}</span>`,
    body: todo.length ? `<ul class="ta-attention">${todo.slice(0, 3).map((i) => `<li><a href="${link(shop, ITEM_TAB[i.key] || 'profile')}"><span>${e(i.label)}</span>${i.weight ? `<small class="tb-gain">+${Number(i.weight)}%</small>` : ''}${icon('chevron', 16)}</a></li>`).join('')}${todo.length > 3 ? `<li class="tb-more"><a href="${link(shop, 'listing')}"><span>${todo.length - 3} more suggestion${todo.length - 3 === 1 ? '' : 's'}</span>${icon('chevron', 16)}</a></li>` : ''}</ul>
      <a class="tb-textlink" href="/dashboard/shop${q(shop, `&step=${data.suggestedStep}`)}">${c.percent > 10 ? 'Continue guided setup' : 'Start guided setup'} ${icon('arrow', 16)}</a>`
      : ui.empty('Every setup step is done', '', 'check') });

  const shortcuts = [
    ['store', 'Business profile', 'Name, services offered, your story', 'profile'],
    ['scissors', 'Services & pricing', 'What you offer and what it costs', 'services'],
    ['image', 'Photos & branding', 'Logo, cover and gallery', 'photos'],
    ['users', 'Team', 'Invite professionals, review requests', 'team'],
    ['clock', 'Hours & location', 'Address, hours, links, publishing', 'settings'],
    ['chart', 'Analytics', 'Views and booking-link clicks', 'analytics'],
  ];
  const manage = ui.card({ title: 'Manage your business', body: `<div class="tb-tiles">${shortcuts.map(([ic, t, d, tab]) => `<a class="tb-tile" href="${link(shop, tab)}"><span class="tb-tile-icon">${icon(ic, 18)}</span><span><strong>${t}</strong><small>${d}</small></span></a>`).join('')}</div>` });

  const feed = data.activity.slice(0, 8);
  const activity = ui.card({ title: 'Recent activity', description: 'Changes to your page and your team.',
    body: feed.length ? `<ul class="ta-feed">${feed.map((x) => `<li><span class="ta-feed-icon">${icon(x.icon, 16)}</span><span class="ta-feed-text">${e(x.text)}</span><time datetime="${v(new Date(x.at).toISOString())}">${e(ui.ago(x.at))}</time></li>`).join('')}</ul>`
      : ui.empty('Nothing here yet', 'Edits, new photos and team changes will show up here as they happen.', 'activity') });

  const url = require('./site-url').siteUrl('/shop/' + Number(shop.id));
  const share = ui.card({ title: 'Share your page', description: 'Add it to your Instagram bio and Google Business Profile.',
    body: `<div class="gbd-copy"><input readonly value="${v(url)}" aria-label="Your page link"><button type="button" class="ta-btn ta-btn-ghost ta-btn-sm" data-copy>Copy link</button></div>
      <p class="ta-footnote">${!require('./shop-approval').isApproved(shop) ? 'This link works for customers once your page is approved.' : shop.profile_published_at ? 'Your full page is live.' : `Customers see your basic listing until you <a href="${link(shop, 'settings')}#publish">publish</a>.`} Your business page is free. There is no subscription for businesses.</p>` });

  return `${hero}${kpis}<div class="ta-cols-2 tb-overview-cols"><div class="ta-stack">${activityCard}${manage}</div><div class="ta-stack">${next}${activity}${share}</div></div>`;
}

// ---- My Team -----------------------------------------------------------------------------------------------
const PRO_LABEL = Object.fromEntries(require('./pro-categories').PROFESSIONAL_CATEGORIES.map((c) => [c.value, c.label]));
const hidden = (shop, csrf) => `${csrfField(csrf)}<input type="hidden" name="shop" value="${Number(shop.id)}" />`;
function avatar(m, size = 40) {
  const photo = P.publicUrl(m.profile_photo_url);
  return `<span class="tb-mark tb-avatar" style="--s:${size}px">${photo ? `<img src="${v(photo)}" alt="" loading="lazy" />` : e(m.initials || String(m.business_name || '?').slice(0, 2).toUpperCase())}</span>`;
}
const STATUS = {
  pending: ['Invited', 'accent'], requested: ['Asked to join', 'warn'], accepted: ['On your team', 'good'],
  declined: ['Declined', 'neutral'], canceled: ['Canceled', 'neutral'], rejected: ['Request declined', 'neutral'],
  left: ['Left your team', 'neutral'], removed: ['Removed', 'neutral'],
};

function teamPage(shop, data) {
  const csrf = data.csrf;
  const team = data.team || [];
  const accepted = team.filter((m) => m.status === 'accepted');
  const pending = team.filter((m) => m.status === 'pending');
  const requests = team.filter((m) => m.status === 'requested');
  const history = team.filter((m) => STATUS[m.status] && !['accepted', 'pending', 'requested'].includes(m.status));
  const health = data.memberProfiles || {};
  const needs = accepted.filter((m) => (health[Number(m.pro_id)] || {}).missing?.length).length;
  const day = (d) => (d ? ui.date(d) : '');

  const kpis = `<div class="ta-kpis">${[
    ui.kpi({ label: 'On your team', value: fmt(accepted.length), note: (() => { const hiddenCount = accepted.filter((m) => m.show_on_page === false).length; return hiddenCount ? `${fmt(accepted.length - hiddenCount)} shown on your public page · ${fmt(hiddenCount)} hidden` : 'Shown on your public page'; })() }),
    ui.kpi({ label: 'Pending invitations', value: fmt(pending.length), note: pending.length ? 'Waiting for them to accept' : 'None waiting' }),
    ui.kpi({ label: 'Requests to join', value: fmt(requests.length), note: requests.length ? 'Need your decision' : 'None right now' }),
    ui.kpi({ label: 'Profiles to finish', value: fmt(needs), note: needs ? 'Team profiles missing key details' : accepted.length ? 'Every team profile is complete' : 'Invite your team to start' }),
  ].join('')}</div>`;

  // Invite: find an existing professional, or email someone new.
  const ps = data.proSearch;
  const results = ps && ps.q ? (ps.rows.length ? `<ul class="tb-people">${ps.rows.map((r) => `<li>${avatar(r, 36)}<span class="tb-person"><a href="/pro/${Number(r.id)}" target="_blank" rel="noopener"><strong>${e(r.business_name)}</strong></a><small>${e([PRO_LABEL[r.category], [r.city, r.state].filter(Boolean).join(', '), r.workplace_name ? `works at ${r.workplace_name}` : ''].filter(Boolean).join(' · '))}</small></span>
      ${r.connected ? ui.badge('Already connected', 'neutral') : `<form method="POST" action="/dashboard/shop/team/invite-pro">${hidden(shop, csrf)}<input type="hidden" name="pro_id" value="${Number(r.id)}" /><button class="ta-btn ta-btn-sm" type="submit">Invite</button></form>`}</li>`).join('')}</ul>`
    : `<p class="ta-note">No Tovara professionals with an account match “${e(ps.q)}”. Invite them by email instead, or share your page so they can request to join.</p>`) : '';
  const invite = `<div class="ta-cols-even tb-invite">
    ${ui.card({ title: 'Invite a Tovara professional', description: 'Search by name. They get an email invitation; you never see their private email address.', body: `<form class="tb-search" method="GET" action="/dashboard/shop/team/find"><input type="hidden" name="shop" value="${Number(shop.id)}" /><label class="ta-sr" for="pro-q">Professional name</label><input id="pro-q" name="q" value="${v(ps && ps.q)}" minlength="2" maxlength="80" placeholder="Name or @handle" required /><button class="ta-btn" type="submit">Search</button></form>${results}` })}
    ${ui.card({ title: 'Invite by email', description: 'For professionals who aren’t on Tovara yet. Each gets a secure link to create or connect their own profile.', body: `<form method="POST" action="/dashboard/shop/invites">${hidden(shop, csrf)}<label class="ta-sr" for="invite-emails">Email addresses</label><textarea id="invite-emails" class="tb-textarea" name="emails" rows="3" placeholder="alex@example.com, sam@example.com" required></textarea><p class="ta-footnote">Separate with commas or new lines. Up to 25 at a time. Joining is free and never changes their plan.</p><button class="ta-btn" type="submit">Send invitations</button></form>` })}
  </div>`;

  const links = data.inviteLinks && data.inviteLinks.length ? ui.card({ title: 'Invitation links', description: `${data.inviteLinks.some((l) => l.emailed) ? 'We emailed these invitations. ' : ''}You can also copy a link and send it yourself. Links are shown once.`,
    body: `<ul class="tb-links">${data.inviteLinks.map((l) => `<li><span>${e(l.email)}</span><div class="gbd-copy"><input readonly value="${v(l.link)}" aria-label="Invitation link for ${v(l.email)}" /><button type="button" class="ta-btn ta-btn-ghost ta-btn-sm" data-copy>Copy</button></div></li>`).join('')}</ul>` }) : '';

  const requestCard = requests.length ? ui.card({ title: `Requests to join (${requests.length})`, description: 'These professionals asked to be listed at your business. Approving adds them to your page.',
    body: `<ul class="tb-people">${requests.map((m) => `<li>${avatar(m)}<span class="tb-person"><a href="/pro/${Number(m.pro_id)}" target="_blank" rel="noopener"><strong>${e(m.business_name || 'Professional')}</strong></a><small>${e(PRO_LABEL[m.category] || '')} · asked ${e(day(m.invited_at))}</small></span>
      <form method="POST" class="tb-actions">${hidden(shop, csrf)}<button class="ta-btn ta-btn-sm" formaction="/dashboard/shop/requests/${Number(m.id)}/approve">Approve</button><button class="ta-btn ta-btn-sm ta-btn-ghost" formaction="/dashboard/shop/requests/${Number(m.id)}/decline">Decline</button></form></li>`).join('')}</ul>` }) : '';

  const roster = accepted.length ? `<ul class="tb-roster">${accepted.map((m, i) => {
    const h = health[Number(m.pro_id)] || { missing: [] };
    const status = h.missing && h.missing.length ? `${ui.badge('Profile incomplete', 'warn')}<small>Missing: ${e(h.missing.join(', '))}</small>` : ui.badge('Profile complete', 'good');
    return `<li class="tb-member">
      <div class="tb-member-who">${avatar(m, 44)}<span class="tb-person"><a href="/pro/${Number(m.pro_id)}" target="_blank" rel="noopener"><strong>${e(m.business_name || 'Professional')}</strong></a>
        <small>${e(PRO_LABEL[m.category] || '')}${m.accepted_at ? ` · joined ${e(day(m.accepted_at))}` : ''}</small>
        <span class="tb-badges">${ui.badge('Claimed profile', 'good')}${Number(h.license_verified) ? ui.badge('License verified', 'good') : ''}${m.show_on_page === false ? ui.badge('Hidden from your page', 'warn') : ''}</span></span></div>
      <div class="tb-member-health">${status}</div>
      <form class="tb-title" method="POST" action="/dashboard/shop/members/${Number(m.id)}/title">${hidden(shop, csrf)}<label class="ta-sr" for="title-${Number(m.id)}">Title on your page</label><input id="title-${Number(m.id)}" name="title" value="${v(m.title)}" maxlength="40" placeholder="Title (optional)" /><button class="ta-btn ta-btn-sm ta-btn-ghost" type="submit">Save</button></form>
      <div class="tb-member-actions">
        <form method="POST" action="/dashboard/shop/members/${Number(m.id)}/move" class="tb-move">${hidden(shop, csrf)}<button class="ta-iconbtn" name="dir" value="up" type="submit" aria-label="Move ${v(m.business_name)} up"${i === 0 ? ' disabled' : ''}>${icon('chevronUp', 16)}</button><button class="ta-iconbtn" name="dir" value="down" type="submit" aria-label="Move ${v(m.business_name)} down"${i === accepted.length - 1 ? ' disabled' : ''}>${icon('chevronDown', 16)}</button></form>
        <form method="POST" action="/dashboard/shop/members/${Number(m.id)}/visibility">${hidden(shop, csrf)}<input type="hidden" name="show" value="${m.show_on_page === false ? '1' : '0'}" /><button class="ta-btn ta-btn-sm ta-btn-ghost" type="submit" aria-label="${m.show_on_page === false ? 'Show' : 'Hide'} ${v(m.business_name || 'this professional')} ${m.show_on_page === false ? 'on' : 'from'} your public page">${m.show_on_page === false ? 'Show on page' : 'Hide from page'}</button></form>
        <a class="ta-btn ta-btn-sm ta-btn-ghost" href="/pro/${Number(m.pro_id)}" target="_blank" rel="noopener">View profile</a>
        <form method="POST" action="/dashboard/shop/members/${Number(m.id)}/remove">${hidden(shop, csrf)}<button class="ta-btn ta-btn-sm ta-btn-danger" data-confirm="Remove ${v(m.business_name || 'this professional')} from your page? Their own profile is not affected.">Remove</button></form>
      </div></li>`;
  }).join('')}</ul>` : ui.empty('No one is on your team yet', 'Invite your professionals above. Only people who accept appear on your page.', 'users');
  const rosterCard = ui.card({ title: `Your team (${accepted.length})`, description: 'The order and titles here are how your team appears on your public page. Hide someone to keep them on your team without showing them publicly. Each professional manages their own profile, photos and booking link.', flush: !accepted.length ? false : true, body: roster });

  const invRows = pending.map((m) => {
    const expired = m.expires_at && new Date(m.expires_at) < new Date();
    return [`${m.pro_id ? `<a href="/pro/${Number(m.pro_id)}" target="_blank" rel="noopener">${e(m.business_name || 'Professional')}</a>` : e(m.email)}<span class="ta-sub">${m.pro_id ? 'Tovara professional' : 'Email invitation'}</span>`,
      expired ? ui.badge('Expired', 'warn') : ui.badge('Invited', 'accent'), e(day(m.invited_at)), expired ? '—' : e(day(m.expires_at)),
      `<form method="POST" class="tb-actions">${hidden(shop, csrf)}<button class="ta-btn ta-btn-sm ta-btn-ghost" formaction="/dashboard/shop/invites/${Number(m.id)}/resend">Resend</button><button class="ta-btn ta-btn-sm ta-btn-ghost" formaction="/dashboard/shop/invites/${Number(m.id)}/cancel">Cancel</button></form>`];
  });
  const histRows = history.map((m) => {
    const [label, tone] = STATUS[m.status];
    const who = m.pro_id ? `<a href="/pro/${Number(m.pro_id)}" target="_blank" rel="noopener">${e(m.business_name || 'Professional')}</a>` : e(m.email || 'Invitation');
    const text = m.status === 'left' ? `Left your team on ${e(day(m.ended_at))}` : m.status === 'removed' ? `Removed from your page on ${e(day(m.ended_at))}` : `${label} on ${e(day(m.ended_at))}`;
    return [who, ui.badge(label, tone), `<span class="ta-sub">${text}</span>`];
  });
  const invitations = ui.card({ title: 'Invitations', description: 'Pending invitations expire after 14 days. Declined and past changes stay here for 30 days.', flush: true,
    body: (invRows.length ? ui.table([{ label: 'Invited' }, { label: 'Status' }, { label: 'Sent', className: 'ta-nowrap' }, { label: 'Expires', className: 'ta-nowrap' }, { label: '', className: 'ta-actions' }], invRows, { caption: 'Pending invitations' }) : `<p class="ta-note tb-pad">No pending invitations.</p>`)
      + (histRows.length ? `<h3 class="tb-subhead">Recent changes</h3>${ui.table([{ label: 'Professional' }, { label: 'Status' }, { label: '' }], histRows, { caption: 'Recent team changes' })}` : '') });

  const listed = data.listed || [];
  const listedCard = listed.length ? ui.card({ title: `Listed at your business (${listed.length})`, description: `Profiles on Tovara that name ${shop.name} as their workplace but aren’t on your team. They are never added without their consent.`,
    body: `<ul class="tb-people tb-listed">${listed.map((r) => `<li>${avatar(r, 36)}<span class="tb-person"><a href="/pro/${Number(r.id)}" target="_blank" rel="noopener"><strong>${e(r.business_name)}</strong></a><small>${e(PRO_LABEL[r.category] || 'Professional')}</small><span class="tb-badges">${r.has_account ? ui.badge('Claimed', 'good') : ui.badge('Not claimed yet', 'neutral')}</span></span>
      ${r.has_account ? `<form method="POST" action="/dashboard/shop/team/invite-pro">${hidden(shop, csrf)}<input type="hidden" name="pro_id" value="${Number(r.id)}" /><button class="ta-btn ta-btn-sm" type="submit">Invite</button></form>`
        : `<div class="gbd-copy tb-claimlink"><input readonly value="${require('./site-url').siteUrl('/pro/' + Number(r.id))}" aria-label="Claim page for ${v(r.business_name)}" /><button type="button" class="ta-btn ta-btn-ghost ta-btn-sm" data-copy>Copy claim page</button></div>`}</li>`).join('')}</ul>
      <p class="ta-footnote">Unclaimed profiles were created from public listings. Send the professional their claim page; once they claim it, you can invite them.</p>` }) : '';

  const sponsor = data.sponsorship ? ui.card({ title: 'Optional: sponsor memberships', description: 'You can choose to pay for your team’s Tovara Professional memberships. Nothing is charged unless you start it.', body: '<a class="ta-btn ta-btn-ghost" href="/dashboard/shop/team">Review sponsorship</a>' }) : '';

  return `${kpis}${links}${requestCard}${rosterCard}${invite}${invitations}${listedCard}${sponsor}
    <p class="ta-footnote">Professionals own their Tovara profiles and can leave your team at any time from their own dashboard. Removing someone only takes them off your page; it never changes their account, profile, photos, booking link, reviews or subscription. <a href="${link(shop, 'reviews')}">See reviews of your team</a>.</p>`;
}

// ---- My Business Profile (landing) -------------------------------------------------------------------------
function listingPage(shop, data) {
  const c = data.completion;
  const prof = data.profile || { categories: [], services: [], photos: [], team: [] };
  const where = { basics: 'settings', links: 'settings', hours: 'settings', publish: 'settings', logo: 'photos', cover: 'photos', photos: 'photos', about: 'profile', services: 'services', team: 'team' };
  const checklist = `<ul class="tb-checklist">${c.items.map((i) => `<li class="${i.done ? 'is-done' : ''}"><span class="tb-check" aria-hidden="true">${i.done ? icon('check', 14) : ''}</span><span>${e(i.label)}</span>${i.done ? '<small>Done</small>' : `<a class="ta-btn ta-btn-sm ta-btn-ghost" href="${link(shop, where[i.key] || 'profile')}${i.key === 'publish' ? '#publish' : ''}">${i.key === 'publish' ? 'Publish' : 'Add'}</a>`}</li>`).join('')}</ul>`;
  const hoursSet = Object.keys(shop.hours || {}).length;
  const rows = [
    ['store', 'Details & description', `${shop.name}${prof.categories.length ? ` · ${prof.categories.length} service type${prof.categories.length === 1 ? '' : 's'}` : ''}${String(shop.description || '').length >= 80 ? ' · description written' : ' · no description yet'}`, 'profile'],
    ['pin', 'Location, hours & links', `${[shop.street_address, shop.city, shop.state].filter(Boolean).join(', ') || 'No address yet'} · ${hoursSet ? 'hours set' : 'no hours yet'}${shop.phone ? ' · phone' : ''}${shop.website_url ? ' · website' : ''}${shop.booking_url ? ' · booking link' : ''}`, 'settings'],
    ['image', 'Photos & branding', `${shop.logo_url ? 'Logo' : 'No logo'} · ${shop.cover_url ? 'cover photo' : 'no cover'} · ${prof.photos.length} gallery photo${prof.photos.length === 1 ? '' : 's'}`, 'photos'],
    ['scissors', 'Services & pricing', `${prof.services.length} service${prof.services.length === 1 ? '' : 's'} listed`, 'services'],
    ['users', 'Professionals', `${prof.team.length} on your team`, 'team'],
  ];
  const sections = `<ul class="tb-sections">${rows.map(([ic, t, d, tab]) => `<li><a href="${link(shop, tab)}"><span class="tb-tile-icon">${icon(ic, 18)}</span><span><strong>${e(t)}</strong><small>${e(d)}</small></span>${icon('chevron', 16)}</a></li>`).join('')}</ul>`;
  const url = require('./site-url').siteUrl('/shop/' + Number(shop.id));
  const pub = ui.card({ title: 'Your public page', description: !require('./shop-approval').isApproved(shop) ? 'Private until Tovara approves your business.' : shop.profile_published_at ? `Published ${ui.date(shop.profile_published_at)}. Changes appear right away.` : 'Not published yet. Customers see your basic listing (name, address, contact) until you publish.',
    body: `<div class="gbd-copy"><input readonly value="${v(url)}" aria-label="Your page link" /><button type="button" class="ta-btn ta-btn-ghost ta-btn-sm" data-copy>Copy link</button></div>
      <div class="tb-btnrow"><a class="ta-btn" href="/shop/${Number(shop.id)}" target="_blank" rel="noopener">${icon('external', 16)}<span>Open public page</span></a><a class="ta-btn ta-btn-ghost" href="/shop/${Number(shop.id)}?preview=1" target="_blank" rel="noopener">${icon('eye', 16)}<span>Preview full page</span></a></div>
      <p class="ta-footnote">Only you and Tovara administrators can edit this business. Your business page is free.</p>` });
  return `<div class="ta-cols-2"><div class="ta-stack">${ui.card({ title: 'Completion checklist', description: `${c.items.length - c.next.length} of ${c.items.length} done. Complete pages earn more trust and more bookings.`, action: `<span class="tb-count">${c.percent}%</span>`, body: checklist })}</div>
    <div class="ta-stack">${pub}${ui.card({ title: 'Edit your listing', flush: true, body: sections })}</div></div>`;
}

// ---- Analytics ---------------------------------------------------------------------------------------------
function analyticsPage(shop, data) {
  const r = data.businessAnalytics;
  if (!r || !r.ok) return ui.card({ body: ui.empty('Analytics are unavailable right now', 'Nothing is lost. Try again in a few minutes.', 'chart') });
  const t = r.totals;
  const range = r.range;
  const tabs = `<nav class="ta-tabs tb-range" aria-label="Date range">${[7, 30, 90].map((n) => `<a class="ta-tab${n === range ? ' is-active' : ''}" href="${link(shop, 'analytics')}&range=${n}"${n === range ? ' aria-current="page"' : ''}>Last ${n} days</a>`).join('')}</nav>`;
  const vs = (now, before) => ui.delta(now, before);
  const kpis = `<div class="ta-kpis">${[
    ui.kpi({ label: 'Business page views', value: fmt(t.views), change: vs(t.views, t.prevViews), note: `vs previous ${range} days` }),
    ui.kpi({ label: 'Booking-link clicks', value: fmt(t.clicks), change: vs(t.clicks, t.prevClicks), note: shop.booking_url ? 'From your page’s Book button' : 'Add a booking link to start counting' }),
    ui.kpi({ label: 'Team profile visits from your page', value: fmt(t.teamViews), change: vs(t.teamViews, t.prevTeamViews), note: r.teamFirst ? `Counted since ${ui.date(r.teamFirst)}` : 'Counted from this release on' }),
    ui.kpi({ label: 'Team booking clicks from your page', value: fmt(t.teamClicks), note: 'Clicks to booking sites, not confirmed appointments' }),
  ].join('')}</div>${data.saves != null ? `<p class="ta-note tb-saves">${data.saves ? `Saved to Favorites by ${fmt(data.saves)} customer${data.saves === 1 ? '' : 's'} so far.` : 'No customer has saved your page to Favorites yet.'}</p>` : ''}`;
  const s = r.series;
  const tick = range === 7 ? 1 : range === 30 ? 5 : 15;
  const chart = t.views + t.clicks + t.teamViews === 0
    ? ui.empty('No visits in this period', r.shopFirst ? 'Share your page link to bring in visitors. Your own visits are not counted.' : 'Tracking for business pages started Nov 25, 2026. Share your page link and visits appear here within minutes.', 'chart')
    : ui.lineChart({ weeks: s.map((d) => dayLabel(d.day)), tickEvery: tick, firstColumn: 'Day', width: 1000, height: 240, label: `Daily activity, last ${range} days`, series: [
      { label: 'Business page views', values: s.map((d) => d.views), tone: 'ink' },
      { label: 'Team profile visits from your page', values: s.map((d) => d.teamViews), tone: 'muted' },
      { label: 'Booking-link clicks', values: s.map((d) => d.clicks + d.teamClicks), tone: 'accent' },
    ] });
  const team = (data.team || []).filter((m) => m.status === 'accepted');
  const name = (id) => (team.find((m) => Number(m.pro_id) === Number(id)) || {}).business_name || 'Former team member';
  const topProfiles = r.members.length
    ? ui.table([{ label: 'Team member' }, { label: 'Visits from your page', className: 'ta-num' }, { label: 'Booking clicks', className: 'ta-num' }], r.members.slice(0, 10).map((m) => [`<a href="/pro/${Number(m.pro_id)}" target="_blank" rel="noopener">${e(name(m.pro_id))}</a>`, fmt(m.views), fmt(m.clicks)]), { caption: 'Most-viewed team profiles' })
    : `<p class="ta-note tb-pad">${team.length ? 'No one has opened a team profile from your page in this period yet.' : 'Add your team to see which profiles customers open from your page.'}</p>`;
  const links = [{ label: 'Your business Book button', sub: shop.booking_url ? String(shop.booking_url).replace(/^https?:\/\//, '').slice(0, 48) : 'No booking link yet', n: t.clicks },
    ...r.members.filter((m) => m.clicks).map((m) => ({ label: name(m.pro_id), sub: 'Team member booking link, via your page', n: m.clicks }))].sort((a, b) => b.n - a.n);
  const topLinks = ui.table([{ label: 'Booking link' }, { label: 'Clicks', className: 'ta-num' }], links.slice(0, 10).map((l) => [`${e(l.label)}<span class="ta-sub">${e(l.sub)}</span>`, fmt(l.n)]), { caption: 'Most-clicked booking links' });
  const c = data.completion; const health = data.memberProfiles || {};
  const incomplete = team.filter((m) => (health[Number(m.pro_id)] || {}).missing?.length);
  const WHERE = { basics: 'settings', links: 'settings', hours: 'settings', publish: 'settings', logo: 'photos', cover: 'photos', photos: 'photos', about: 'profile', services: 'services', team: 'team' };
  const opps = [...c.next.map((i) => ({ text: i.label, href: link(shop, WHERE[i.key] || 'profile') })),
    ...(incomplete.length ? [{ text: `${incomplete.length} team profile${incomplete.length === 1 ? ' is' : 's are'} missing details customers look for`, href: link(shop, 'team') }] : [])];
  const oppCard = ui.card({ title: 'Profile completion opportunities', description: 'Complete pages and profiles give customers more reasons to click Book.', body: opps.length ? `<ul class="ta-attention">${opps.map((o) => `<li><a href="${o.href}"><span>${e(o.text)}</span>${icon('chevron', 16)}</a></li>`).join('')}</ul>` : ui.empty('Nothing to add right now', 'Your page and your team’s profiles are complete.', 'check') });
  const notTracked = `<dl class="ta-kv"><dt>Appointments</dt><dd>${ui.notTracked('Not tracked')} <span class="ta-sub">Bookings happen on your booking site; Tovara only sees the click.</span></dd>
    <dt>Revenue</dt><dd>${ui.notTracked('Not tracked')} <span class="ta-sub">Tovara never sees what customers pay you.</span></dd>
    <dt>Search appearances</dt><dd>${ui.notTracked('Not tracked yet')} <span class="ta-sub">How often your business shows up in search isn’t counted yet.</span></dd></dl>`;
  return `${tabs}${kpis}<div class="ta-cols-2"><div class="ta-stack">${ui.card({ title: `Daily activity · last ${range} days`, description: 'Real visits only. Your own visits and search-engine crawlers are not counted.', body: chart })}
      ${ui.card({ title: 'Most-viewed team profiles', description: 'Visits that started on your business page.', flush: true, body: topProfiles })}</div>
    <div class="ta-stack">${oppCard}${ui.card({ title: 'Most-clicked booking links', description: `Last ${range} days.`, flush: true, body: topLinks })}${ui.card({ title: 'What Tovara can’t see', body: notTracked })}</div></div>
    <p class="ta-footnote">Team profile visits are counted when a customer opens a team member’s profile from your page. Visits that reach them another way stay private to that professional.</p>`;
}

// ---- Reviews -----------------------------------------------------------------------------------------------
// Tovara does not collect reviews of business pages. Reviews belong to individual professionals; this page
// shows the real reviews left on the profiles of professionals on this business's team (first names only).
function reviewsPage(shop, data) {
  const r = data.reviews || { ok: false, rows: [], summary: [] };
  const accepted = data.team.filter((m) => m.status === 'accepted');
  const note = '<p class="ta-note">Tovara doesn’t collect reviews for business pages yet. Reviews are left on individual professionals’ profiles, so this page shows reviews of the professionals on your team. Reviews can’t be edited or removed from here.</p>';
  if (!accepted.length) return note + ui.card({ body: ui.empty('No team members yet', 'When professionals join your team, the reviews customers leave on their profiles appear here.', 'star') + `<p class="tb-center"><a class="ta-btn" href="${link(shop, 'team')}">Invite your team</a></p>` });
  if (!r.ok) return note + ui.card({ body: ui.empty('Reviews are unavailable right now', 'Nothing is lost. Try again in a few minutes.', 'star') });
  const total = r.summary.reduce((t, s) => t + Number(s.n || 0), 0);
  const avg = total ? r.summary.reduce((t, s) => t + Number(s.avg || 0) * Number(s.n || 0), 0) / total : 0;
  const kpis = `<div class="ta-kpis">${[
    ui.kpi({ label: 'Team reviews', value: fmt(total), note: `Across ${fmt(accepted.length)} team member${accepted.length === 1 ? '' : 's'}` }),
    ui.kpi({ label: 'Average rating', value: total ? avg.toFixed(1) + ' / 5' : '—', note: total ? 'All team reviews' : 'No reviews yet' }),
  ].join('')}</div>`;
  const byPro = ui.table([{ label: 'Professional' }, { label: 'Reviews', className: 'ta-num' }, { label: 'Average', className: 'ta-num' }],
    accepted.map((m) => { const s = r.summary.find((x) => Number(x.pro_id) === Number(m.pro_id)) || {}; return [`<a href="/pro/${Number(m.pro_id)}" target="_blank" rel="noopener">${e(m.business_name || 'Professional')}</a>`, fmt(s.n || 0), s.n ? Number(s.avg).toFixed(1) : '—']; }));
  const stars = (n) => `<span class="tb-stars" aria-label="${Number(n)} out of 5">${'★'.repeat(Number(n))}<span>${'★'.repeat(5 - Number(n))}</span></span>`;
  const list = r.rows.length ? `<ul class="tb-reviews">${r.rows.map((x) => `<li><div class="tb-review-head">${stars(x.rating)}<strong>${e(x.pro_name || 'Professional')}</strong><time>${e(ui.date(x.created_at))}</time></div>${x.comment ? `<p>${e(x.comment)}</p>` : ''}<small>${e(x.first_name || 'A customer')}</small></li>`).join('')}</ul>`
    : ui.empty('No reviews yet', 'Reviews customers leave on your team’s profiles will appear here.', 'star');
  return note + kpis + `<div class="ta-cols-2">${ui.card({ title: 'Latest reviews', description: 'Most recent 20.', body: list })}${ui.card({ title: 'By professional', flush: true, body: byPro })}</div>`;
}

// ---- AI Tools ----------------------------------------------------------------------------------------------
// AI Assistant. Off: explains what it would do. Demo (previews only) or live: five tools, each producing a draft the
// owner reviews. Only a description draft can change the page, and only when the owner presses Apply.
const AI_TOOLS = [
  ['description', 'Write my description', 'A draft for your page, using only details you’ve already entered.', ''],
  ['listing_tips', 'Improve my listing', 'Specific gaps in your page, each linked to where you fix it.', ''],
  ['captions', 'Marketing captions', 'Short posts for Instagram, Facebook and Google, about a topic you choose.', 'topic'],
  ['analytics', 'Explain my analytics', 'What your page views and booking-link clicks mean, and what they don’t show.', ''],
  ['discovery', 'Help customers find me', 'Practical ways to be found on Tovara and in search.', ''],
];
const AI_LABELS = { description: 'Business description', listing_tips: 'Listing suggestions', captions: 'Marketing captions', analytics: 'Analytics explained', discovery: 'Discovery tips' };
function aiDraftBody(shop, d, csrf) {
  let out = {}; try { out = typeof d.output_json === 'string' ? JSON.parse(d.output_json) : (d.output_json || {}); } catch (_) { out = {}; }
  const pending = d.status === 'pending';
  const list = (items) => `<ul class="tb-ai-list">${items.join('')}</ul>`;
  switch (d.kind) {
    case 'description':
      return pending
        ? `<form method="POST" action="/dashboard/shop/ai/drafts/${Number(d.id)}/apply">${hidden(shop, csrf)}<label class="tb-field"><span>Edit before applying</span><textarea name="description" rows="7" maxlength="3000" required>${e(out.draft || '')}</textarea></label>
          ${Array.isArray(out.notes) && out.notes.length ? `<p class="ta-muted">To make it stronger:</p>${list(out.notes.slice(0, 3).map((n) => `<li>${e(n)}</li>`))}` : ''}
          <div class="tb-ai-actions"><button class="ta-btn" type="submit">${icon('check', 16)}<span>Apply to my page</span></button><button class="ta-btn ta-btn-ghost" type="submit" formaction="/dashboard/shop/ai/drafts/${Number(d.id)}/dismiss" formnovalidate>Dismiss</button></div></form>`
        : `<p class="tb-ai-text">${e(out.draft || '')}</p>`;
    case 'listing_tips': return list((out.tips || []).slice(0, 6).map((t) => `<li><strong>${e(t.title)}</strong> <span class="ta-muted">${e(t.why)}</span> <a href="${link(shop, ['profile', 'settings', 'photos', 'services', 'team', 'recruiting'].includes(t.tab) ? t.tab : 'listing')}">Open</a></li>`));
    case 'captions': return list((out.captions || []).slice(0, 4).map((c) => { const text = String(c.text || '').replace(/\{\{LINK\}\}/g, `${require('./site-url').appOrigin()}/shop/${Number(shop.id)}`); return `<li><strong>${e(c.channel)}</strong><div class="gbd-copy tb-ai-copy"><textarea readonly rows="3" aria-label="${e(c.channel)} caption">${e(text)}</textarea><button type="button" class="ta-btn ta-btn-ghost ta-btn-sm" data-copy>Copy</button></div></li>`; }));
    case 'analytics': return `<p class="tb-ai-text">${e(out.summary || '')}</p>${list((out.points || []).slice(0, 5).map((x) => `<li>${e(x)}</li>`))}`;
    case 'discovery': return list((out.tips || []).slice(0, 6).map((t) => `<li><strong>${e(t.title)}</strong> <span class="ta-muted">${e(t.why)}</span></li>`));
    default: return '';
  }
}
function aiPage(shop, data = {}) {
  const ai = data.ai || { mode: 'off', drafts: [] };
  if (ai.mode === 'off') {
    return `<p class="ta-note">The AI Assistant isn’t switched on yet. Nothing on your page is written or changed by AI, and nothing here is charged.</p>
      ${ui.card({ flush: true, body: `<ul class="tb-ai">${AI_TOOLS.map(([, t, d]) => `<li><span class="tb-tile-icon">${icon('sparkles', 18)}</span><div><p class="tb-ai-title"><strong>${e(t)}</strong></p><p class="ta-muted">${e(d)}</p></div>${ui.badge('Not available yet', 'neutral')}</li>`).join('')}</ul>` })}`;
  }
  const a = ai.allowance;
  const focus = Number(data.query && data.query.draft) || 0;
  const banner = ai.mode === 'demo'
    ? `<p class="ta-note tb-ai-demo"><strong>Preview mode.</strong> These drafts are simple samples built from your details, not real AI output. No AI service is called and nothing is charged.</p>`
    : `<p class="ta-note">The assistant only uses details from your Tovara records. It never invents bookings, revenue, reviews, licenses or qualifications. Every draft waits for you; nothing changes on your page until you apply it.</p>`;
  const tools = AI_TOOLS.map(([kind, t, d, extra]) => `<li><span class="tb-tile-icon">${icon('sparkles', 18)}</span><div class="tb-ai-main"><p class="tb-ai-title"><strong>${e(t)}</strong></p><p class="ta-muted">${e(d)}</p>
      <form method="POST" action="/dashboard/shop/ai/run" class="tb-ai-run">${hidden(shop, data.csrf)}<input type="hidden" name="kind" value="${kind}" />${extra === 'topic' ? `<input name="topic" maxlength="300" required placeholder="What’s the post about? e.g. new Saturday hours" aria-label="Caption topic" />` : ''}<button class="ta-btn ta-btn-sm" type="submit"${a && !a.allowed ? ' disabled' : ''}>Create draft</button></form></div></li>`).join('');
  const drafts = (ai.drafts || []).map((d) => {
    const meta = `${e(AI_LABELS[d.kind] || d.kind)}${d.input_topic ? ` · “${e(d.input_topic)}”` : ''} · ${ui.date(d.created_at)}`;
    const status = d.status === 'applied' ? ui.badge('Applied', 'good') : d.status === 'dismissed' ? ui.badge('Dismissed', 'neutral') : ui.badge(d.kind === 'description' ? 'Waiting for you' : 'Suggestion', 'warn');
    const flag = d.flagged ? `<p class="tb-ai-flag">${icon('flag', 15)}<span>Check these numbers; they aren’t in your records: ${e(d.flagged.split(',').join(', '))}</span></p>` : '';
    const dismiss = d.status === 'pending' && d.kind !== 'description' ? `<form method="POST" action="/dashboard/shop/ai/drafts/${Number(d.id)}/dismiss">${hidden(shop, data.csrf)}<button class="ta-btn ta-btn-ghost ta-btn-sm" type="submit">Dismiss</button></form>` : '';
    return `<li id="draft-${Number(d.id)}" class="tb-ai-draft${Number(d.id) === focus ? ' is-new' : ''}${d.status !== 'pending' ? ' is-done' : ''}"><div class="tb-ai-head"><p class="ta-muted">${meta}${d.provider === 'demo' ? ' · preview sample' : ''}</p>${status}</div>${flag}${aiDraftBody(shop, d, data.csrf)}${dismiss}</li>`;
  }).join('');
  return `${banner}
    ${ui.card({ title: 'Ask the assistant', description: a ? `${a.used} of ${a.limit} requests used this month.${a.allowed ? '' : ' ' + a.reason}` : '', flush: true, body: `<ul class="tb-ai">${tools}</ul>` })}
    ${ui.card({ title: 'Drafts', description: 'Only you can see these. Description drafts change your page only when you press Apply.', body: drafts ? `<ul class="tb-ai-drafts">${drafts}</ul>` : ui.empty('No drafts yet', 'Pick a tool above to create one.', 'sparkles') })}
    <p class="gbd-footnote">AI drafts can be wrong. Read every draft before using it, and only publish what’s true about your business.</p>`;
}

function withProfile(profile) { if (profile && typeof profile.publicUrl === 'function') P = profile; return module.exports; }

module.exports = { NAV, TAB_KEYS, documentFor, overview, analyticsPage, reviewsPage, aiPage, teamPage, listingPage, link, withProfile };
