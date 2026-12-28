'use strict';
// Tovara admin console: app shell (charcoal sidebar with expandable sections, top bar with search,
// notifications and account menu) and the components every admin page uses. Pure rendering.
// Styles: public/admin.css. Behavior: public/admin.js. Only rendered after requireAdmin() passes.

const { escapeHtml: e } = require('./util');
const { ICONS: BASE } = require('./dashboard-ui');

// Lucide icons (ISC License, https://lucide.dev) — the shared set plus the few the console adds.
const ICONS = {
  ...BASE,
  bell: '<path d="M10.268 21a2 2 0 0 0 3.464 0"/><path d="M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  settings: '<path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915"/><circle cx="12" cy="12" r="3"/>',
  download: '<path d="M12 15V3"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/>',
  card: '<rect width="20" height="14" x="2" y="5" rx="2"/><line x1="2" x2="22" y1="10" y2="10"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  inbox: '<polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
  flag: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" x2="4" y1="22" y2="15"/>',
  star: '<path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  chevronUp: '<path d="m18 15-6-6-6 6"/>',
  chevronLeft: '<path d="m15 18-6-6 6-6"/>',
  clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
};
function icon(name, size = 18) {
  return `<svg class="ta-icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ICONS.circle}</svg>`;
}

// The nine sections. `keys` are the page keys a route passes to adminLayout(); a section with `items`
// expands into sub-pages. Every href here is an admin-only route.
const NAV = [
  { key: 'overview', label: 'Overview', href: '/admin', icon: 'dashboard', keys: ['overview'] },
  { key: 'professionals', label: 'Professionals', icon: 'users', items: [
    { key: 'professionals', label: 'All professionals', href: '/admin/professionals' },
    { key: 'new-pros', label: 'Unclaimed outreach', href: '/admin/new-pros' },
    { key: 'licenses', label: 'Credentials', href: '/admin/licenses', count: 'licenses' },
  ] },
  { key: 'businesses', label: 'Businesses', icon: 'store', count: 'approvals', items: [
    { key: 'businesses', label: 'All businesses', href: '/admin/businesses' },
    { key: 'business-approvals', label: 'New business approvals', href: '/admin/business-approvals', count: 'approvals' },
    { key: 'outreach', label: 'Business outreach', href: '/admin/outreach' },
  ] },
  { key: 'claims', label: 'Claims', icon: 'inbox', count: 'claims', items: [
    { key: 'profile-claims', label: 'Professional claims', href: '/admin/profile-claims', count: 'profileClaims' },
    { key: 'shop-claims', label: 'Business claims', href: '/admin/shop-claims', count: 'shopClaims' },
    { key: 'reports', label: 'Listing reports', href: '/admin/reports', count: 'reports' },
  ] },
  { key: 'subscriptions', label: 'Subscriptions', href: '/admin/subscriptions', icon: 'card', keys: ['subscriptions'] },
  { key: 'analytics', label: 'Analytics', href: '/admin/analytics', icon: 'chart', keys: ['analytics'] },
  { key: 'ai', label: 'AI tools', href: '/admin/ai', icon: 'sparkles', keys: ['ai'] },
  { key: 'imports', label: 'Imports', icon: 'download', items: [
    { key: 'imports', label: 'Sources and runs', href: '/admin/imports' },
    { key: 'expansion', label: 'Coverage by state', href: '/admin/shop-expansion' },
    { key: 'duplicates', label: 'Duplicate review', href: '/admin/imports/duplicates' },
  ] },
  { key: 'settings', label: 'Settings', href: '/admin/settings', icon: 'settings', keys: ['settings'] },
];
const ALL_LINKS = NAV.flatMap((s) => (s.items ? s.items.map((i) => ({ ...i, section: s })) : [{ ...s, section: s }]));
function findPage(active) { return ALL_LINKS.find((l) => l.key === active) || ALL_LINKS[0]; }

const countPill = (n) => (Number(n) > 0 ? `<span class="ta-nav-count">${Number(n) > 99 ? '99+' : Number(n)}</span>` : '');

function sidebar(active, counts) {
  const sections = NAV.map((s) => {
    if (!s.items) {
      const on = s.key === active || (s.keys || []).includes(active);
      return `<li><a class="ta-nav-link${on ? ' is-active' : ''}" href="${s.href}"${on ? ' aria-current="page"' : ''}>${icon(s.icon)}<span>${e(s.label)}</span></a></li>`;
    }
    const open = s.items.some((i) => i.key === active);
    const sub = s.items.map((i) => {
      const on = i.key === active;
      return `<li><a class="ta-nav-sub${on ? ' is-active' : ''}" href="${i.href}"${on ? ' aria-current="page"' : ''}><span>${e(i.label)}</span>${i.count ? countPill(counts[i.count]) : ''}</a></li>`;
    }).join('');
    return `<li><details class="ta-nav-group"${open ? ' open' : ''}><summary class="ta-nav-link${open ? ' is-within' : ''}">${icon(s.icon)}<span>${e(s.label)}</span>${s.count ? countPill(counts[s.count]) : ''}<span class="ta-nav-caret">${icon('chevronDown', 16)}</span></summary><ul>${sub}</ul></details></li>`;
  }).join('');
  return `<aside class="ta-sidebar" id="ta-sidebar" aria-label="Admin navigation">
    <div class="ta-brand"><a href="/admin" class="ta-brand-link"><img src="/tovara-mark.svg?v=1" width="28" height="28" alt="" /><span class="ta-brand-word">tovara</span></a><span class="ta-brand-tag">Admin</span>
      <button class="ta-iconbtn ta-drawer-close" type="button" data-ta-close aria-label="Close menu">${icon('close')}</button></div>
    <nav><ul class="ta-nav">${sections}</ul></nav>
    <div class="ta-sidebar-foot"><a class="ta-nav-link" href="/" target="_blank" rel="noopener">${icon('external')}<span>View marketplace</span></a></div>
  </aside>`;
}

function notifications(counts) {
  const items = [
    { n: counts.profileClaims, label: 'professional claims waiting', href: '/admin/profile-claims', icon: 'user' },
    { n: counts.shopClaims, label: 'business claims waiting', href: '/admin/shop-claims', icon: 'store' },
    { n: counts.approvals, label: 'new businesses to approve', href: '/admin/business-approvals', icon: 'store' },
    { n: counts.reports, label: 'open listing reports', href: '/admin/reports', icon: 'flag' },
    { n: counts.licenses, label: 'credentials to verify', href: '/admin/licenses', icon: 'verified' },
  ].filter((i) => Number(i.n) > 0);
  const total = items.reduce((a, i) => a + Number(i.n), 0);
  const list = items.length
    ? `<ul class="ta-menu-list">${items.map((i) => `<li><a href="${i.href}">${icon(i.icon, 16)}<span><strong>${Number(i.n).toLocaleString('en-US')}</strong> ${e(i.label)}</span></a></li>`).join('')}</ul>`
    : '<p class="ta-menu-empty">You’re all caught up.</p>';
  return `<details class="ta-menu ta-notify"><summary class="ta-iconbtn" aria-label="Notifications${total ? `, ${total} need attention` : ''}">${icon('bell')}${total ? `<span class="ta-dot">${total > 99 ? '99+' : total}</span>` : ''}</summary>
    <div class="ta-menu-panel" role="menu"><p class="ta-menu-title">Needs attention</p>${list}</div></details>`;
}

function accountMenu(user, session) {
  const name = String(user && user.name || 'Administrator').trim() || 'Administrator';
  const ini = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || 'A';
  return `<details class="ta-menu ta-account"><summary class="ta-avatar" aria-label="Account menu">${e(ini)}</summary>
    <div class="ta-menu-panel" role="menu"><div class="ta-menu-who"><strong>${e(name)}</strong><span>Administrator</span></div>
      <ul class="ta-menu-list"><li><a href="/">${icon('external', 16)}<span>View marketplace</span></a></li><li><a href="/admin/settings">${icon('settings', 16)}<span>Admin settings</span></a></li></ul>
      <form method="POST" action="/logout"><input type="hidden" name="_csrf" value="${e(session && session.csrf_token || '')}" /><button type="submit" class="ta-menu-signout">${icon('logout', 16)}<span>Sign out</span></button></form>
    </div></details>`;
}

function topbar({ user, session, counts, query = '' }) {
  return `<header class="ta-topbar">
    <button class="ta-iconbtn ta-menubtn" type="button" data-ta-open aria-controls="ta-sidebar" aria-expanded="false" aria-label="Open menu">${icon('menu')}</button>
    <form class="ta-search" method="GET" action="/admin/search" role="search"><label class="ta-sr" for="ta-q">Search Tovara</label>${icon('search', 16)}<input id="ta-q" name="q" type="search" value="${e(query)}" placeholder="Search professionals, businesses, or #ID" autocomplete="off" maxlength="100" /></form>
    <div class="ta-topbar-actions">${notifications(counts)}${accountMenu(user, session)}</div>
  </header>`;
}

function flashFrom(query) {
  if (!query) return '';
  if (query.error) return `<div class="ta-flash ta-flash-error" role="alert">${e(String(query.error).slice(0, 300))}</div>`;
  if (query.success) return `<div class="ta-flash ta-flash-ok" role="status">${e(String(query.success).slice(0, 300))}</div>`;
  return '';
}

// Full admin document. Uses the site's fonts and tokens; no public header or footer.
function page({ active, title, user, session, counts, body, query, searchValue = '' }) {
  const current = findPage(active);
  const crumb = current.section && current.section.items ? `<p class="ta-crumb">${e(current.section.label)}</p>` : '';
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${e(title)} · Tovara admin</title><meta name="robots" content="noindex,nofollow" />
  <link rel="preload" href="/fonts/Inter-Regular.woff2" as="font" type="font/woff2" crossorigin />
  <link rel="stylesheet" href="/gobookr-ui.css?v=2026-12seo" />
  <link rel="stylesheet" href="/dashboard-app.css" />
  <link rel="stylesheet" href="/admin.css?v=4" />
  <link rel="icon" type="image/svg+xml" href="/tovara-mark.svg?v=1" />
  <script src="/admin.js?v=1" defer></script>
</head>
<body class="ta-body">
  <a class="ta-skip" href="#ta-main">Skip to content</a>
  <div class="ta-app">
    ${sidebar(active, counts)}
    <div class="ta-scrim" data-ta-close hidden></div>
    <div class="ta-workspace">
      ${topbar({ user, session, counts, query: searchValue })}
      <main class="ta-main" id="ta-main" tabindex="-1"><div class="ta-content">${crumb}${flashFrom(query)}${body}</div></main>
    </div>
  </div>
</body>
</html>`;
}

// Category display names (same set the old overview used).
const CATEGORY_LABELS = { barber: 'Barbers', stylist: 'Hairstylists', colorist: 'Colorists', nail_technician: 'Nail techs', eyelash_technician: 'Lash techs', eyebrow_technician: 'Brows', waxing_specialist: 'Waxing', tattoo_artist: 'Tattoo', massage_therapist: 'Massage', makeup_artist: 'Makeup', wedding_services: 'Wedding', esthetician: 'Skincare', permanent_makeup_artist: 'Permanent makeup', threading_specialist: 'Threading', spray_tan_specialist: 'Spray tan' };

// ---- components -----------------------------------------------------------------------------
const fmt = (n) => (n === null || n === undefined || Number.isNaN(Number(n)) ? '—' : Number(n).toLocaleString('en-US'));
const money = (cents) => '$' + (Number(cents || 0) / 100).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 });

function header({ title, description = '', actions = '' }) {
  return `<header class="ta-pagehead"><div><h1>${e(title)}</h1>${description ? `<p>${description}</p>` : ''}</div>${actions ? `<div class="ta-pagehead-actions">${actions}</div>` : ''}</header>`;
}

// Change vs the previous period. Never shown when the previous period had no data.
function delta(now, before) {
  const a = Number(now) || 0; const b = Number(before) || 0;
  if (!b) return '';
  const p = Math.round(((a - b) / b) * 100);
  const tone = p > 0 ? 'up' : p < 0 ? 'down' : 'flat';
  return `<span class="ta-delta ta-delta-${tone}">${p > 0 ? '+' : ''}${p}%</span>`;
}

function kpi({ label, value, note = '', href = '', change = '', tag = '' }) {
  const inner = `<p class="ta-kpi-label">${e(label)}${tag}</p><p class="ta-kpi-value">${value}${change}</p>${note ? `<p class="ta-kpi-note">${note}</p>` : ''}`;
  return href ? `<a class="ta-kpi ta-kpi-link" href="${e(href)}">${inner}</a>` : `<div class="ta-kpi">${inner}</div>`;
}
const notTracked = (text = 'Not tracked yet') => `<span class="ta-tag">${e(text)}</span>`;

function card({ title = '', description = '', action = '', body, className = '', flush = false }) {
  const head = title ? `<div class="ta-card-head"><div><h2>${e(title)}</h2>${description ? `<p>${description}</p>` : ''}</div>${action ? `<div class="ta-card-action">${action}</div>` : ''}</div>` : '';
  return `<section class="ta-card${flush ? ' ta-card-flush' : ''} ${className}">${head}<div class="ta-card-body">${body}</div></section>`;
}

function badge(text, tone = 'neutral') { return `<span class="ta-badge ta-badge-${tone}">${e(text)}</span>`; }

function empty(title, text = '', iconName = 'inbox') {
  return `<div class="ta-empty">${icon(iconName, 22)}<p class="ta-empty-title">${e(title)}</p>${text ? `<p>${text}</p>` : ''}</div>`;
}

// columns: [{ label, className }]; rows: array of arrays of HTML strings.
function table(columns, rows, { emptyTitle = 'Nothing here yet', emptyText = '', caption = '' } = {}) {
  if (!rows.length) return empty(emptyTitle, emptyText);
  return `<div class="ta-table-wrap"><table class="ta-table">${caption ? `<caption class="ta-sr">${e(caption)}</caption>` : ''}<thead><tr>${columns.map((c) => `<th scope="col"${c.className ? ` class="${c.className}"` : ''}>${e(c.label)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((cell, i) => `<td${columns[i] && columns[i].className ? ` class="${columns[i].className}"` : ''}>${cell}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}

// Filter bar: fields = [{ type:'search'|'select', name, label, value, options:[[value,label]] }]
function filters(action, fields, { reset = true } = {}) {
  const parts = fields.map((f) => {
    if (f.type === 'select') return `<label class="ta-field"><span>${e(f.label)}</span><select name="${f.name}">${f.options.map(([v, l]) => `<option value="${e(v)}"${String(f.value) === String(v) ? ' selected' : ''}>${e(l)}</option>`).join('')}</select></label>`;
    return `<label class="ta-field ta-field-grow"><span>${e(f.label)}</span><input type="search" name="${f.name}" value="${e(f.value || '')}" maxlength="100" placeholder="${e(f.placeholder || '')}" /></label>`;
  }).join('');
  return `<form class="ta-filters" method="GET" action="${action}">${parts}<div class="ta-filter-actions"><button class="ta-btn" type="submit">Apply</button>${reset ? `<a class="ta-btn ta-btn-ghost" href="${action}">Reset</a>` : ''}</div></form>`;
}

function pager(basePath, query, page, perPage, total) {
  const pages = Math.max(1, Math.ceil(total / perPage));
  if (pages <= 1) return total ? `<p class="ta-pager-note">${fmt(total)} result${total === 1 ? '' : 's'}</p>` : '';
  const link = (p) => { const q = new URLSearchParams({ ...query, page: String(p) }); return `${basePath}?${q.toString()}`; };
  const from = (page - 1) * perPage + 1; const to = Math.min(total, page * perPage);
  return `<nav class="ta-pager" aria-label="Pages"><p>${fmt(from)}–${fmt(to)} of ${fmt(total)}</p><div>${page > 1 ? `<a class="ta-btn ta-btn-ghost" href="${e(link(page - 1))}">Previous</a>` : '<span class="ta-btn ta-btn-ghost is-disabled" aria-disabled="true">Previous</span>'}${page < pages ? `<a class="ta-btn ta-btn-ghost" href="${e(link(page + 1))}">Next</a>` : '<span class="ta-btn ta-btn-ghost is-disabled" aria-disabled="true">Next</span>'}</div></nav>`;
}

// Weekly line chart (SVG). series: [{ label, values:[n…], tone:'accent'|'ink'|'muted' }]; weeks: labels.
function lineChart({ weeks, series, height = 220, width = 720, label = 'Weekly activity', tickEvery = 2, firstColumn = 'Week of' }) {
  const W = width; const H = height; const padL = 44; const padR = 30; const padT = 12; const padB = 28;
  const all = series.flatMap((s) => s.values.map((v) => Number(v) || 0));
  const max = Math.max(1, ...all);
  const nice = (() => { const p = 10 ** Math.floor(Math.log10(max)); const m = max / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p; })();
  const x = (i) => padL + (weeks.length > 1 ? (i * (W - padL - padR)) / (weeks.length - 1) : 0);
  const y = (v) => padT + (H - padT - padB) * (1 - v / nice);
  const grid = [0, 0.25, 0.5, 0.75, 1].map((f) => { const v = nice * f; return `<line x1="${padL}" x2="${W - padR}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" class="ta-chart-grid"/><text x="${padL - 8}" y="${(y(v) + 4).toFixed(1)}" class="ta-chart-ylab" text-anchor="end">${v >= 1000 ? (v / 1000).toLocaleString('en-US') + 'k' : v}</text>`; }).join('');
  const xl = weeks.map((w, i) => ((i % tickEvery === 0 && weeks.length - 1 - i >= Math.ceil(tickEvery / 2)) || i === weeks.length - 1 ? `<text x="${x(i).toFixed(1)}" y="${H - 8}" class="ta-chart-xlab" text-anchor="middle">${e(w)}</text>` : '')).join('');
  const lines = series.map((s) => `<polyline class="ta-line ta-line-${s.tone || 'accent'}" points="${s.values.map((v, i) => `${x(i).toFixed(1)},${y(Number(v) || 0).toFixed(1)}`).join(' ')}"/>`).join('');
  const legend = `<ul class="ta-legend">${series.map((s) => `<li><span class="ta-swatch ta-swatch-${s.tone || 'accent'}"></span>${e(s.label)}</li>`).join('')}</ul>`;
  const tableRows = weeks.map((w, i) => `<tr><th scope="row">${e(w)}</th>${series.map((s) => `<td>${fmt(s.values[i])}</td>`).join('')}</tr>`).join('');
  return `${legend}<div class="ta-chart-scroll"><svg class="ta-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${e(label)}">${grid}${lines}${xl}</svg></div>
    <details class="ta-chart-data"><summary>View as table</summary><div class="ta-table-wrap"><table class="ta-table"><thead><tr><th scope="col">${e(firstColumn)}</th>${series.map((s) => `<th scope="col">${e(s.label)}</th>`).join('')}</tr></thead><tbody>${tableRows}</tbody></table></div></details>`;
}

// Horizontal bars for a ranked list: rows [{ label, value, note }]
function barList(rows, { valueLabel = '' } = {}) {
  if (!rows.length) return empty('No data yet');
  const max = Math.max(1, ...rows.map((r) => Number(r.value) || 0));
  return `<ul class="ta-bars">${rows.map((r) => `<li><div class="ta-bars-row"><span class="ta-bars-label">${e(r.label)}</span><span class="ta-bars-value">${r.note ? `<small>${e(r.note)}</small>` : ''}${fmt(r.value)}</span></div><span class="ta-bars-track"><span class="ta-bars-fill" style="width:${Math.max(2, Math.round(((Number(r.value) || 0) / max) * 100))}%"></span></span></li>`).join('')}</ul>${valueLabel ? `<p class="ta-footnote">${e(valueLabel)}</p>` : ''}`;
}

const csrfField = (session) => `<input type="hidden" name="_csrf" value="${e(session && session.csrf_token || '')}" />`;
function maskEmail(email) {
  const s = String(email || ''); const at = s.indexOf('@');
  if (at < 1) return s ? '•••' : '';
  return `${s[0]}${'•'.repeat(Math.min(6, Math.max(2, at - 1)))}@${s.slice(at + 1)}`;
}
function date(value, withTime = false) {
  if (!value) return '—';
  const d = new Date(value); if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/Denver', ...(withTime ? { hour: 'numeric', minute: '2-digit' } : {}) });
}
function ago(value) {
  if (!value) return '';
  const s = (Date.now() - new Date(value).getTime()) / 1000;
  if (!Number.isFinite(s)) return '';
  if (s < 60) return 'just now'; if (s < 3600) return `${Math.floor(s / 60)} min ago`; if (s < 86400) return `${Math.floor(s / 3600)} hr ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)} d ago`; return date(value);
}

module.exports = { CATEGORY_LABELS, NAV, ALL_LINKS, ICONS, icon, page, header, kpi, delta, notTracked, card, badge, empty, table, filters, pager, lineChart, barList, csrfField, maskEmail, date, ago, fmt, money, findPage };
