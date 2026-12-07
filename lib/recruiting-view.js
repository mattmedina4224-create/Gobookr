'use strict';
// Recruiting Center views: the owner's Recruiting section in My Business, the professional's Jobs & resume
// pages, the public job board, and the shared resume. Rendering only; routes/recruiting.js and
// routes/shop-profile-routes.js load data after checking who may see it.

const { escapeHtml: e } = require('./util');
const ui = require('./admin-ui');
const R = require('./recruiting');

const { icon, fmt } = ui;
const v = (x) => e(x == null ? '' : String(x));
const csrfField = (csrf) => `<input type="hidden" name="_csrf" value="${v(csrf)}" />`;
const shopField = (shop) => `<input type="hidden" name="shop" value="${Number(shop.id)}" />`;
const lines = (t) => e(String(t || '')).replace(/\n/g, '<br>');
const STATUS_TONE = { new: 'accent', reviewing: 'neutral', interviewing: 'good', offered: 'good', closed: 'neutral' };
const statusBadge = (a) => (a.withdrawn_at ? ui.badge('Withdrawn by applicant', 'neutral') : ui.badge(R.STATUS_LABEL[a.status] || a.status, STATUS_TONE[a.status] || 'neutral'));
const rec = (shop, extra = '') => `/dashboard/shop?shop=${Number(shop.id)}&tab=recruiting${extra}`;

// ---- resume ----------------------------------------------------------------------------------------------------
function resumeHtml(r, { heading = true } = {}) {
  if (!r) return ui.empty('Resume unavailable', '', 'user');
  const p = r.profile || {}; const a = r.added || {};
  const exp = (a.experience || []).filter((x) => x.role || x.place);
  const sec = (title, body, source) => (body ? `<section class="tr-sec"><h3>${title}${source ? ` <small>${source}</small>` : ''}</h3>${body}</section>` : '');
  const FROM = 'From Tovara profile'; const ADDED = 'Added by the professional';
  return `<article class="tr-resume">
    ${heading ? `<header class="tr-head"><h2>${e(r.name)}</h2>${a.headline ? `<p class="tr-headline">${e(a.headline)}</p>` : ''}<p class="tr-meta">${e([p.specialties && p.specialties.join(', '), p.location].filter(Boolean).join(' · '))}</p>
      <p class="tr-badges">${p.license_verified ? ui.badge('License verified by Tovara', 'good') : ''}<a class="tr-link" href="${v(r.profile_url)}" target="_blank" rel="noopener">View Tovara profile</a></p></header>` : ''}
    ${sec('About', a.summary ? `<p>${lines(a.summary)}</p>` : p.bio ? `<p>${lines(p.bio)}</p>` : '', a.summary ? ADDED : p.bio ? FROM : '')}
    ${sec('Profile facts', `<dl class="ta-kv"><dt>Specialties</dt><dd>${e((p.specialties || []).join(', ') || '—')}</dd><dt>Location</dt><dd>${e(p.location || '—')}</dd>
      <dt>Years of experience</dt><dd>${p.years_experience ? fmt(p.years_experience) : '—'}</dd><dt>Current workplace</dt><dd>${e(p.workplace || '—')}</dd>
      <dt>License</dt><dd>${p.license_verified ? 'Verified by Tovara' : 'Not verified on Tovara'}</dd><dt>Portfolio</dt><dd>${fmt(p.portfolio_photos || 0)} photo${p.portfolio_photos === 1 ? '' : 's'} on their profile</dd></dl>`, FROM)}
    ${sec('Services offered', p.services && p.services.length ? `<p>${e(p.services.join(' · '))}</p>` : '', FROM)}
    ${sec('Experience', exp.length ? `<ul class="tr-exp">${exp.map((x) => `<li><strong>${e(x.role || 'Role')}</strong>${x.place ? ` · ${e(x.place)}` : ''}${x.years ? `<small>${e(x.years)}</small>` : ''}</li>`).join('')}</ul>` : '', ADDED)}
    ${sec('Education', a.education ? `<p>${lines(a.education)}</p>` : '', ADDED)}
    ${sec('Certifications', a.certifications ? `<p>${lines(a.certifications)}</p><p class="ta-footnote">Self-reported; Tovara hasn’t checked these.</p>` : '', ADDED)}
    ${sec('Skills', a.skills ? `<p>${e(a.skills)}</p>` : '', ADDED)}
  </article>`;
}

// ---- message thread -------------------------------------------------------------------------------------------
function thread({ messages, me, action, csrf, hidden = '', disabled = '' }) {
  const list = messages.length ? `<ol class="tr-thread">${messages.map((m) => `<li class="tr-msg ${m.sender_role === me ? 'is-mine' : ''}"><p>${lines(m.body)}</p><small>${m.sender_role === me ? 'You' : m.sender_role === 'shop' ? 'Business' : 'Applicant'} · ${e(ui.ago(m.created_at))}</small></li>`).join('')}</ol>`
    : '<p class="ta-note">No messages yet. Messages stay on Tovara; neither side sees the other’s email address.</p>';
  const form = disabled ? `<p class="ta-footnote">${e(disabled)}</p>` : `<form class="tr-compose" method="POST" action="${v(action)}">${csrfField(csrf)}${hidden}<label class="ta-sr" for="msg-body">Message</label><textarea id="msg-body" name="body" rows="3" maxlength="4000" required placeholder="Write a message"></textarea><button class="ta-btn" type="submit">${icon('mail', 16)}<span>Send message</span></button></form>
    <p class="ta-footnote">They’ll get an email saying there’s a new message, without your email address.</p>`;
  return `${list}${form}`;
}

// ---- owner: Recruiting section --------------------------------------------------------------------------------
function specialtyOptions(selected = []) {
  return Object.entries(R.SPECIALTIES).map(([k, label]) => `<label class="tr-chip"><input type="checkbox" name="specialties" value="${k}"${selected.includes(k) ? ' checked' : ''} /><span>${e(label)}</span></label>`).join('');
}
function postForm(shop, csrf, post) {
  const p = post || { specialties: [], employment_type: '', location: [shop.street_address, shop.city, shop.state].filter(Boolean).join(', ') };
  const sel = Object.entries(R.EMPLOYMENT).map(([k, l]) => `<option value="${k}"${p.employment_type === k ? ' selected' : ''}>${e(l)}</option>`).join('');
  const f = (label, input, help = '') => `<div class="tr-field"><label>${label}</label>${input}${help ? `<p class="ta-footnote">${help}</p>` : ''}</div>`;
  return ui.card({ title: post ? 'Edit opening' : 'New opening', description: 'Describe the role honestly. Applicants see this on your public job post.', body: `<form method="POST" action="/dashboard/shop/jobs${post ? `/${Number(post.id)}` : ''}" class="tr-form">${csrfField(csrf)}${shopField(shop)}
    ${f('Title', `<input name="title" value="${v(p.title)}" maxlength="100" required placeholder="Barber, full-time" />`)}
    <fieldset class="tr-field"><legend>Specialties</legend><div class="tr-chips">${specialtyOptions(p.specialties || [])}</div></fieldset>
    <div class="tr-grid">${f('Employment type', `<select name="employment_type" required><option value="">Choose…</option>${sel}</select>`)}
    ${f('Compensation', `<input name="compensation" value="${v(p.compensation)}" maxlength="200" placeholder="60% commission, or $250/week booth rent" />`, 'Optional, but posts with pay details get more applicants.')}
    ${f('Location', `<input name="location" value="${v(p.location)}" maxlength="160" />`)}
    ${f('Schedule', `<input name="schedule" value="${v(p.schedule)}" maxlength="200" placeholder="Tue–Sat, flexible hours" />`)}</div>
    ${f('Qualifications', `<textarea name="qualifications" rows="3" maxlength="2000" placeholder="Colorado barber license, 2+ years behind the chair">${e(p.qualifications || '')}</textarea>`, 'List job-related requirements only.')}
    ${f('About the role', `<textarea name="description" rows="5" maxlength="4000">${e(p.description || '')}</textarea>`)}
    <div class="tr-actions">${post ? '' : `<label class="tr-inline"><input type="checkbox" name="status" value="draft" /> Save as a draft (not visible to professionals)</label>`}<button class="ta-btn" type="submit">${post ? 'Save changes' : 'Post opening'}</button><a class="ta-btn ta-btn-ghost" href="${rec(shop)}">Cancel</a></div>
  </form>` });
}

function ownerRecruiting(shop, data) {
  const r = data.recruiting || {};
  const csrf = data.csrf;
  if (r.unavailable) return ui.card({ body: ui.empty('Recruiting isn’t set up in this environment yet', 'The recruiting tables have not been created in this database.', 'users') });
  if (r.view === 'new') return postForm(shop, csrf, null);
  if (r.view === 'edit' && r.post) return postForm(shop, csrf, r.post);
  if (r.view === 'app' && r.app) {
    const a = r.app;
    const statusForm = `<form method="POST" action="/dashboard/shop/applications/${Number(a.id)}/status" class="tr-status">${csrfField(csrf)}${shopField(shop)}<label class="ta-sr" for="app-status">Status</label><select id="app-status" name="status">${R.STATUSES.map((s) => `<option value="${s}"${a.status === s ? ' selected' : ''}>${R.STATUS_LABEL[s]}</option>`).join('')}</select><button class="ta-btn ta-btn-sm" type="submit">Update status</button></form>`;
    return `<p class="tr-back"><a href="${rec(shop, `&post=${Number(a.post_id)}`)}">${icon('chevronLeft', 16)} All applicants for ${e(a.post_title)}</a></p>
      <div class="ta-cols-2"><div class="ta-stack">${ui.card({ title: `Resume · ${a.pro_name}`, description: `Applied ${ui.date(a.created_at)} to ${a.post_title}. Snapshot taken when they applied.`, body: resumeHtml(a.resume_snapshot || {}) })}
        ${a.cover_note ? ui.card({ title: 'Their note', body: `<p>${lines(a.cover_note)}</p>` }) : ''}</div>
      <div class="ta-stack">${ui.card({ title: 'Status', body: `<p>${statusBadge(a)}</p>${statusForm}<p class="ta-footnote">Statuses are for your own tracking. The applicant sees the status you set.</p>` })}
        ${ui.card({ title: 'Messages', body: thread({ messages: r.messages || [], me: 'shop', csrf, action: `/dashboard/shop/applications/${Number(a.id)}/messages`, hidden: shopField(shop) }) })}</div></div>`;
  }
  const posts = r.posts || [];
  const counts = r.counts || {};
  const openN = posts.filter((p) => p.status === 'open').length;
  const total = Object.values(counts).reduce((x, y) => x + y, 0);
  const kpis = `<div class="ta-kpis">${[
    ui.kpi({ label: 'Open openings', value: fmt(openN), note: `${fmt(posts.length)} in total` }),
    ui.kpi({ label: 'New applicants', value: fmt(counts.new || 0), note: 'Not reviewed yet' }),
    ui.kpi({ label: 'Interviewing', value: fmt(counts.interviewing || 0) }),
    ui.kpi({ label: 'All applicants', value: fmt(total) }),
  ].join('')}</div>`;
  const postRows = posts.length ? ui.table([{ label: 'Opening' }, { label: 'Status' }, { label: 'Applicants', className: 'ta-num' }, { label: 'Posted', className: 'ta-nowrap' }, { label: '', className: 'ta-actions' }], posts.map((p) => [
    `<a href="${rec(shop, `&post=${Number(p.id)}`)}"><strong>${e(p.title)}</strong></a><span class="ta-sub">${e([(p.specialties || []).map((s) => R.SPECIALTIES[s] || s).join(', '), R.EMPLOYMENT[p.employment_type]].filter(Boolean).join(' · '))}</span>`,
    ui.badge(p.status === 'open' ? 'Open' : p.status === 'draft' ? 'Draft' : 'Closed', p.status === 'open' ? 'good' : 'neutral'),
    `${fmt(p.applicants)}${p.new_applicants ? ` <span class="ta-sub">${fmt(p.new_applicants)} new</span>` : ''}`,
    e(ui.date(p.created_at)),
    `<div class="tb-actions"><a class="ta-btn ta-btn-sm ta-btn-ghost" href="${rec(shop, `&edit=${Number(p.id)}`)}">Edit</a>${p.status === 'open' ? `<a class="ta-btn ta-btn-sm ta-btn-ghost" href="/jobs/${Number(p.id)}" target="_blank" rel="noopener">View post</a>` : ''}
      <form method="POST" action="/dashboard/shop/jobs/${Number(p.id)}/status">${csrfField(csrf)}${shopField(shop)}<input type="hidden" name="status" value="${p.status === 'open' ? 'closed' : 'open'}" /><button class="ta-btn ta-btn-sm ${p.status === 'open' ? 'ta-btn-ghost' : ''}" type="submit">${p.status === 'open' ? 'Close' : 'Open'}</button></form></div>`,
  ]), { caption: 'Openings' }) : ui.empty('No openings yet', 'Post your first opening. It appears on Tovara’s job board, where professionals can apply with their Tovara profile.', 'users') + `<p class="tb-center"><a class="ta-btn" href="${rec(shop, '&new=1')}">${icon('plus', 16)}<span>New opening</span></a></p>`;
  const filterPost = r.filterPost ? posts.find((p) => Number(p.id) === Number(r.filterPost)) : null;
  const status = r.filterStatus || '';
  const tabLink = (s) => rec(shop, `${filterPost ? `&post=${Number(filterPost.id)}` : ''}${s ? `&status=${s}` : ''}`);
  const tabs = `<nav class="ta-tabs" aria-label="Applicant status"><a class="ta-tab${!status ? ' is-active' : ''}" href="${tabLink('')}">All</a>${R.STATUSES.map((s) => `<a class="ta-tab${status === s ? ' is-active' : ''}" href="${tabLink(s)}">${R.STATUS_LABEL[s]}<small>${fmt(counts[s] || 0)}</small></a>`).join('')}</nav>`;
  const apps = r.apps || [];
  const appList = apps.length ? `<ul class="tb-people tr-apps">${apps.map((a) => `<li><span class="tb-mark tb-avatar" style="--s:40px">${e(a.initials || String(a.pro_name || '?').slice(0, 2).toUpperCase())}</span>
      <span class="tb-person"><a href="${rec(shop, `&app=${Number(a.id)}`)}"><strong>${e(a.pro_name)}</strong>${a.owner_unread ? ' <span class="tr-dot" aria-label="Unread"></span>' : ''}</a><small>${e([R.SPECIALTIES[a.pro_category] || '', [a.pro_city, a.pro_state].filter(Boolean).join(', '), a.post_title].filter(Boolean).join(' · '))}</small></span>
      <span class="tr-app-side">${statusBadge(a)}<small>${e(ui.ago(a.created_at))}</small></span></li>`).join('')}</ul>`
    : ui.empty(status ? `No ${R.STATUS_LABEL[status].toLowerCase()} applicants` : 'No applicants yet', 'Applications appear here as soon as a professional applies.', 'users');
  return `${kpis}${ui.card({ title: 'Openings', action: posts.length ? `<a class="ta-btn ta-btn-sm" href="${rec(shop, '&new=1')}">${icon('plus', 14)}<span>New opening</span></a>` : '', flush: Boolean(posts.length), body: postRows })}
    ${ui.card({ title: filterPost ? `Applicants · ${filterPost.title}` : 'Applicants', description: 'Newest first. Tovara never ranks, scores or rejects applicants; every decision is yours.', action: filterPost ? `<a href="${rec(shop)}">All openings</a>` : '', flush: true, body: tabs + appList })}
    <p class="ta-footnote">Make hiring decisions on job-related qualifications only. Don’t ask about or act on age, race, religion, sex, pregnancy, disability, national origin or other protected characteristics.</p>`;
}

// ---- professional pages --------------------------------------------------------------------------------------
function proShell(nav, title, description, body) {
  return `<link rel="stylesheet" href="/shop-dashboard.css?v=3"><link rel="stylesheet" href="/admin.css?v=4"><link rel="stylesheet" href="/business.css?v=5"><section class="section container"><div class="dash-layout">${nav}<div class="sd tr-pro">
    <header class="wp-head"><div><h1>${e(title)}</h1>${description ? `<p class="sd-help">${e(description)}</p>` : ''}</div></header>${body}</div></div></section>`;
}
function proJobs({ nav, apps, resumeReady, shareOn }) {
  const list = apps.length ? `<ul class="tb-people tr-apps">${apps.map((a) => `<li><span class="tb-person"><a href="/dashboard/pro/applications/${Number(a.id)}"><strong>${e(a.post_title)}</strong>${a.applicant_unread ? ' <span class="tr-dot" aria-label="Update"></span>' : ''}</a><small>${e([a.shop_name, [a.shop_city, a.shop_state].filter(Boolean).join(', ')].filter(Boolean).join(' · '))}${a.post_status === 'closed' ? ' · opening closed' : ''}</small></span>
      <span class="tr-app-side">${statusBadge(a)}<small>applied ${e(ui.date(a.created_at))}</small></span></li>`).join('')}</ul>` : '<p class="ta-note">You haven’t applied to any openings yet.</p>';
  return proShell(nav, 'Jobs & resume', 'Find openings at businesses on Tovara and follow your applications.', `
    <div class="ta-cols-even">${ui.card({ title: 'Find openings', description: 'Businesses on Tovara post openings for barbers, stylists, nail techs, estheticians and more.', body: `<a class="ta-btn" href="/jobs">${icon('search', 16)}<span>Browse job board</span></a>` })}
    ${ui.card({ title: 'Your resume', description: resumeReady ? 'Built from your Tovara profile plus what you added.' : 'Built from your Tovara profile. Add experience and certifications to stand out.', body: `<a class="ta-btn ta-btn-ghost" href="/dashboard/pro/resume">${resumeReady ? 'Edit resume' : 'Set up resume'}</a> ${shareOn ? ui.badge('Share link on', 'good') : ''}` })}</div>
    ${ui.card({ title: 'Your applications', flush: Boolean(apps.length), body: list })}`);
}
function proApplication({ nav, app, messages, csrf }) {
  const withdraw = app.withdrawn_at ? `<p>${ui.badge('You withdrew this application', 'neutral')}</p>` : `<form method="POST" action="/dashboard/pro/applications/${Number(app.id)}/withdraw">${csrfField(csrf)}<button class="ta-btn ta-btn-sm ta-btn-ghost" data-confirm="Withdraw your application? The business will see that you withdrew.">Withdraw application</button></form>`;
  return proShell(nav, app.post_title, `${app.shop_name} · ${[app.shop_city, app.shop_state].filter(Boolean).join(', ')}`, `
    <p class="tr-back"><a href="/dashboard/pro/jobs">${icon('chevronLeft', 16)} Jobs & resume</a></p>
    <div class="ta-cols-2"><div class="ta-stack">${ui.card({ title: 'Messages', body: thread({ messages, me: 'applicant', csrf, action: `/dashboard/pro/applications/${Number(app.id)}/messages`, disabled: app.withdrawn_at ? 'You withdrew this application, so messaging is closed.' : '' }) })}</div>
    <div class="ta-stack">${ui.card({ title: 'Status', body: `<p>${statusBadge(app)}</p><p class="ta-footnote">Applied ${e(ui.date(app.created_at))}. The business updates this status.</p>${withdraw}` })}
      ${ui.card({ title: 'What you sent', body: resumeHtml(app.resume_snapshot || {}, { heading: false }) + (app.cover_note ? `<h3 class="tr-h3">Your note</h3><p>${lines(app.cover_note)}</p>` : '') })}</div></div>`);
}
function proResume({ nav, resume, built, csrf, shareLink, shareOn }) {
  const r = resume || {};
  let exp = [];
  try { exp = Array.isArray(r.experience) ? r.experience : JSON.parse(r.experience || '[]'); } catch (_) { exp = []; }
  const rows = Array.from({ length: 4 }, (_, i) => exp[i] || {});
  const f = (label, input, help = '') => `<div class="tr-field"><label>${label}</label>${input}${help ? `<p class="ta-footnote">${help}</p>` : ''}</div>`;
  const form = `<form method="POST" action="/dashboard/pro/resume" class="tr-form">${csrfField(csrf)}
    ${f('Headline', `<input name="headline" value="${v(r.headline)}" maxlength="120" placeholder="Barber specializing in fades and beard work" />`)}
    ${f('Summary', `<textarea name="summary" rows="4" maxlength="1500">${e(r.summary || '')}</textarea>`, 'Leave blank to use your profile bio.')}
    <fieldset class="tr-field"><legend>Experience</legend>${rows.map((x, i) => `<div class="tr-grid tr-exp-row"><input name="exp_role_${i}" value="${v(x.role)}" maxlength="80" placeholder="Role" aria-label="Role ${i + 1}" /><input name="exp_place_${i}" value="${v(x.place)}" maxlength="100" placeholder="Business" aria-label="Business ${i + 1}" /><input name="exp_years_${i}" value="${v(x.years)}" maxlength="40" placeholder="2021 – present" aria-label="Dates ${i + 1}" /></div>`).join('')}</fieldset>
    ${f('Education', `<textarea name="education" rows="2" maxlength="1000">${e(r.education || '')}</textarea>`)}
    ${f('Certifications', `<textarea name="certifications" rows="2" maxlength="1000">${e(r.certifications || '')}</textarea>`, 'Shown as self-reported. Your license is marked verified only if Tovara verified it.')}
    ${f('Skills', `<input name="skills" value="${v(r.skills)}" maxlength="600" placeholder="Skin fades, hot towel shaves, color correction" />`)}
    <div class="tr-actions"><button class="ta-btn" type="submit">Save resume</button></div></form>`;
  const share = `${shareLink ? `<div class="gbd-copy"><input readonly value="${v(shareLink)}" aria-label="Resume share link" /><button type="button" class="ta-btn ta-btn-ghost ta-btn-sm" data-copy>Copy</button></div><p class="ta-footnote">Shown once. Anyone with the link can see your resume until you turn sharing off.</p>` : ''}
    <form method="POST" action="/dashboard/pro/resume/share">${csrfField(csrf)}<input type="hidden" name="on" value="${shareOn ? '0' : '1'}" /><button class="ta-btn ${shareOn ? 'ta-btn-ghost' : ''} ta-btn-sm" type="submit">${shareOn ? 'Turn off share link' : 'Create share link'}</button></form>
    <p class="ta-footnote">${shareOn ? 'Sharing is on. Creating a new link turns off the old one.' : 'Optional. When you apply to an opening on Tovara, the business sees your resume automatically.'}</p>`;
  return proShell(nav, 'Your resume', 'Built from your Tovara profile. Add what isn’t on your profile; nothing is written for you.', `
    <div class="ta-cols-even"><div class="ta-stack">${ui.card({ title: 'Add to your resume', body: form })}${ui.card({ title: 'Share link', body: share })}</div>
    <div class="ta-stack">${ui.card({ title: 'Preview', description: 'This is what businesses see.', body: resumeHtml(built) })}</div></div>`);
}

// ---- public job board --------------------------------------------------------------------------------------------
function jobBoard({ rows, more, specialty, state, page }) {
  const opts = `<option value="">All specialties</option>${Object.entries(R.SPECIALTIES).map(([k, l]) => `<option value="${k}"${specialty === k ? ' selected' : ''}>${e(l)}</option>`).join('')}`;
  const list = rows.length ? `<ul class="tr-board">${rows.map((p) => `<li><a href="/jobs/${Number(p.id)}"><strong>${e(p.title)}</strong><span>${e(p.shop_name)} · ${e([p.city, p.state].filter(Boolean).join(', '))}</span>
      <small>${e([(p.specialties || []).map((s) => R.SPECIALTIES[s] || s).join(', '), R.EMPLOYMENT[p.employment_type], p.compensation].filter(Boolean).join(' · '))}</small><small>Posted ${e(ui.date(p.created_at))}</small></a></li>`).join('')}</ul>`
    : '<div class="sd-empty"><p>No open positions match. Try another specialty or state.</p></div>';
  const qs = (n) => `/jobs?${new URLSearchParams({ ...(specialty ? { specialty } : {}), ...(state ? { state } : {}), page: String(n) })}`;
  return `<link rel="stylesheet" href="/admin.css?v=4"><link rel="stylesheet" href="/business.css?v=5"><section class="section container tr-public">
    <header class="tr-public-head"><h1>Jobs at beauty businesses</h1><p>Openings posted by businesses that have verified their Tovara page. Apply with your Tovara profile.</p></header>
    <form class="tr-filter" method="GET" action="/jobs"><label class="ta-sr" for="j-spec">Specialty</label><select id="j-spec" name="specialty">${opts}</select><label class="ta-sr" for="j-state">State</label><input id="j-state" name="state" value="${v(state)}" maxlength="2" placeholder="State (e.g. CO)" /><button class="btn" type="submit">Filter</button></form>
    ${list}<nav class="tr-pager">${page > 1 ? `<a class="btn secondary" href="${qs(page - 1)}">Previous</a>` : ''}${more ? `<a class="btn secondary" href="${qs(page + 1)}">Next</a>` : ''}</nav></section>`;
}
function jobPage({ post, user, applied, csrf, canApply, reason }) {
  const meta = [['Specialties', (post.specialties || []).map((s) => R.SPECIALTIES[s] || s).join(', ')], ['Employment', R.EMPLOYMENT[post.employment_type]], ['Compensation', post.compensation], ['Location', post.location || [post.city, post.state].filter(Boolean).join(', ')], ['Schedule', post.schedule]].filter(([, x]) => x);
  let action;
  if (applied) action = `<p>${ui.badge('You applied', 'good')} <a href="/dashboard/pro/applications/${Number(applied.id)}">Follow your application</a></p>`;
  else if (!user) action = `<a class="btn" href="/login?next=${encodeURIComponent('/jobs/' + post.id)}">Sign in to apply</a> <a class="btn secondary" href="/signup?role=pro&next=${encodeURIComponent('/jobs/' + post.id)}">Create a professional profile</a>`;
  else if (!canApply) action = `<p class="sd-help">${e(reason)}</p>`;
  else action = `<form method="POST" action="/jobs/${Number(post.id)}/apply" class="tr-form">${csrfField(csrf)}<div class="tr-field"><label for="cover">Note to the business <small>optional</small></label><textarea id="cover" name="cover_note" rows="4" maxlength="2000" placeholder="Why you’re a good fit"></textarea></div>
      <p class="ta-footnote">The business sees your resume (built from your Tovara profile and what you added on your resume page) and can message you on Tovara. They don’t see your email address. <a href="/dashboard/pro/resume">Review your resume</a></p><button class="btn" type="submit">Apply with my Tovara profile</button></form>`;
  return `<link rel="stylesheet" href="/admin.css?v=4"><link rel="stylesheet" href="/business.css?v=5"><section class="section container tr-public tr-job">
    <p class="tr-back"><a href="/jobs">${icon('chevronLeft', 16)} All jobs</a></p>
    <header class="tr-public-head"><h1>${e(post.title)}</h1><p><a href="/shop/${Number(post.shop_id)}">${e(post.shop_name)}</a> · ${e([post.city, post.state].filter(Boolean).join(', '))} · posted ${e(ui.date(post.created_at))}</p></header>
    <div class="ta-cols-2"><div class="ta-stack">${post.description ? ui.card({ title: 'About the role', body: `<p>${lines(post.description)}</p>` }) : ''}${post.qualifications ? ui.card({ title: 'Qualifications', body: `<p>${lines(post.qualifications)}</p>` }) : ''}${ui.card({ title: 'Apply', body: action })}</div>
    <div>${ui.card({ title: 'Details', body: `<dl class="ta-kv">${meta.map(([k, x]) => `<dt>${k}</dt><dd>${e(x)}</dd>`).join('')}</dl>` })}</div></div></section>`;
}
function sharedResume(resume) {
  return `<link rel="stylesheet" href="/admin.css?v=4"><link rel="stylesheet" href="/business.css?v=5"><section class="section container tr-public">${ui.card({ body: resumeHtml(resume) })}
    <p class="ta-footnote">Resume shared from Tovara. Facts marked “From Tovara profile” come from this professional’s profile; the rest they added themselves.</p></section>`;
}

module.exports = { resumeHtml, thread, ownerRecruiting, proJobs, proApplication, proResume, jobBoard, jobPage, sharedResume };
