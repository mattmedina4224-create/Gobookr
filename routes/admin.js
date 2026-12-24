'use strict';

const db = require('../db');
const { layout } = require('../lib/layout');
const { send, redirect } = require('../lib/http');
const { escapeHtml } = require('../lib/util');

const { requireAdmin } = require('../lib/admin');
const { adminLayout } = require('../lib/admin-shell');
const ui = require('../lib/admin-ui');

// Facts that help an administrator judge who is asking. None of them decides anything on its own.
const FREE_MAIL = /^(gmail|yahoo|hotmail|outlook|live|msn|icloud|me|mac|aol|proton|protonmail|gmx|comcast)\./;
function claimSignals(x) {
  const domain = String(x.claimant_email || '').split('@')[1] || '';
  let host = ''; try { host = new URL(/^https?:/i.test(x.website_url || '') ? x.website_url : 'https://' + (x.website_url || '')).hostname.replace(/^www\./, ''); } catch (_) {}
  const days = Math.floor((Date.now() - new Date(x.claimant_since).getTime()) / 86400000);
  const notes = [];
  if (domain && host && !FREE_MAIL.test(domain) && (host === domain || host.endsWith('.' + domain))) notes.push(ui.badge('Email matches website', 'good'));
  if (Number(x.rivals) > 0) notes.push(ui.badge(`${Number(x.rivals)} other claim${Number(x.rivals) === 1 ? '' : 's'} for this page`, 'warn'));
  if (Number(x.waiting) > 1) notes.push(ui.badge(`${Number(x.waiting)} claims waiting from this account`, 'warn'));
  if (Number.isFinite(days) && days >= 0) notes.push(`<span class="ta-sub">Account ${days < 1 ? 'created today' : days + ' day' + (days === 1 ? '' : 's') + ' old'}</span>`);
  return notes.join(' ');
}

module.exports = function (router) {
  router.get('/admin/licenses', async (ctx) => {
    if (!requireAdmin(ctx)) return;
    const status = ctx.query.status === 'verified' ? 'verified' : 'pending';
    const pros = db.prepare(`
      SELECT id, business_name, city, state,
             license_number, license_state, license_verified
      FROM pro_profiles
      WHERE license_number IS NOT NULL AND trim(license_number) != '' AND COALESCE(license_verified, 0) = ?
      ORDER BY business_name ASC LIMIT 200
    `).all(status === 'verified' ? 1 : 0);
    const csrf = ui.csrfField(ctx.session);
    const rows = pros.map((pro) => [
      `<a href="/pro/${Number(pro.id)}" target="_blank" rel="noopener">${escapeHtml(pro.business_name)}</a><span class="ta-sub">#${Number(pro.id)}</span>`,
      `${escapeHtml(pro.city || '')}, ${escapeHtml(pro.state || '')}`,
      escapeHtml(pro.license_number || ''),
      escapeHtml(pro.license_state || ''),
      pro.license_verified ? ui.badge('Verified', 'good') : ui.badge('Pending', 'warn'),
      `${String(pro.license_state || '').toUpperCase() === 'CO' ? `<a class="ta-btn ta-btn-sm ta-btn-ghost" href="https://www.colorado.gov/myverification/" target="_blank" rel="noopener noreferrer">Open DORA</a> ` : ''}${pro.license_verified ? '' : `<form method="POST" action="/admin/licenses/${pro.id}/verify">${csrf}<button class="ta-btn ta-btn-sm" type="submit">Mark verified</button></form>`}`,
    ]);
    const tabs = `<nav class="ta-tabs" aria-label="License status"><a class="ta-tab${status === 'pending' ? ' is-active' : ''}" href="/admin/licenses">Waiting for review</a><a class="ta-tab${status === 'verified' ? ' is-active' : ''}" href="/admin/licenses?status=verified">Verified</a></nav>`;
    const body = ui.header({ title: 'Credentials', description: 'License numbers professionals submitted. Check each one with the state board before marking it verified.' })
      + ui.card({ flush: true, body: tabs + ui.table([{ label: 'Professional' }, { label: 'Location' }, { label: 'License #' }, { label: 'State' }, { label: 'Status' }, { label: 'Action', className: 'ta-actions' }], rows, { emptyTitle: status === 'pending' ? 'No licenses are waiting for review' : 'No verified licenses yet', caption: 'Licenses' }) });
    send(ctx.res, adminLayout('licenses', { title: 'Credentials', currentUser: ctx.currentUser, session: ctx.session, body, query: ctx.query }));
  });
  router.post('/admin/licenses/:id/verify', async (ctx) => {
    if (!requireAdmin(ctx)) return;
    const proId = Number(ctx.params.id);
    if (!Number.isInteger(proId) || proId <= 0) return redirect(ctx.res, '/admin/licenses');
    db.prepare('UPDATE pro_profiles SET license_verified = 1 WHERE id = ?').run(proId);
    redirect(ctx.res, '/admin/licenses');
  });
  router.get('/admin/shop-claims', async (ctx) => {
    if (!requireAdmin(ctx)) return;
    const claims = db.prepare(`SELECT sc.id, sc.shop_id, sc.claimant_user_id, sc.status, sc.requested_at, sc.verification_note,
      s.name AS shop_name, s.city, s.state, s.website_url, u.name AS claimant_name, u.email AS claimant_email, u.created_at AS claimant_since,
      (SELECT COUNT(*) FROM shop_claims o WHERE o.shop_id=sc.shop_id AND o.id<>sc.id AND o.status='pending') AS rivals,
      (SELECT COUNT(*) FROM shop_claims o WHERE o.claimant_user_id=sc.claimant_user_id AND o.status='pending') AS waiting
      FROM shop_claims sc JOIN shops s ON s.id=sc.shop_id JOIN users u ON u.id=sc.claimant_user_id
      WHERE sc.status='pending' ORDER BY sc.requested_at ASC LIMIT 200`).all();
    const csrf = ui.csrfField(ctx.session);
    const rows = claims.map((x) => [
      `<a href="/shop/${x.shop_id}" target="_blank" rel="noopener">${escapeHtml(x.shop_name)}</a><span class="ta-sub">${escapeHtml(x.city)}, ${escapeHtml(x.state)}</span>`,
      `${escapeHtml(x.claimant_name || '')}<span class="ta-sub">${escapeHtml(x.claimant_email || '')}</span>${claimSignals(x)}`,
      x.verification_note ? `<span class="ta-evidence">${escapeHtml(x.verification_note)}</span>` : '<span class="ta-sub">No note</span>',
      `${escapeHtml(ui.date(x.requested_at, true))}<span class="ta-sub">${escapeHtml(ui.ago(x.requested_at))}</span>`,
      `<form method="POST" action="/admin/shop-claims/${x.id}/approve">${csrf}<button class="ta-btn ta-btn-sm" type="submit">Approve</button></form> <form method="POST" action="/admin/shop-claims/${x.id}/reject">${csrf}<button class="ta-btn ta-btn-sm ta-btn-danger" type="submit">Reject</button></form>`,
    ]);
    const body = ui.header({ title: 'Business claims', description: 'Verify business ownership before approving. Approving gives the claimant control of the business page; other pending claims for it are rejected.' })
      + ui.card({ flush: true, body: ui.table([{ label: 'Business' }, { label: 'Claimant' }, { label: 'Ownership note' }, { label: 'Requested' }, { label: 'Decision', className: 'ta-actions' }], rows, { emptyTitle: 'No business claims are waiting', emptyText: 'New claims appear here as soon as an owner submits one.', caption: 'Pending business claims' }) });
    send(ctx.res, adminLayout('shop-claims', { title: 'Business claims', currentUser: ctx.currentUser, session: ctx.session, body, query: ctx.query }));
  });
  router.post('/admin/shop-claims/:id/approve', async (ctx) => {
    if (!requireAdmin(ctx)) return;
    const id=Number(ctx.params.id); if(!Number.isInteger(id)||id<=0) return redirect(ctx.res,'/admin/shop-claims');
    // Same safeguards as professional claims: lock the rows, transfer only a page nobody owns, and change everything or nothing.
    try {
      db.exec('BEGIN');
      const claim=db.prepare(`WITH locked_claim AS (
        SELECT sc.id, sc.shop_id, sc.claimant_user_id FROM shop_claims sc JOIN shops s ON s.id=sc.shop_id JOIN users u ON u.id=sc.claimant_user_id
        WHERE sc.id=? AND sc.status='pending' FOR UPDATE OF s, u, sc
      ) SELECT * FROM locked_claim`).get(id);
      if(!claim) { db.exec('ROLLBACK'); return redirect(ctx.res,'/admin/shop-claims'); }
      const existing=db.prepare("WITH owned AS (SELECT id FROM shops WHERE owner_user_id=? AND claim_status='claimed' AND id != ? LIMIT 1) SELECT id FROM owned").get(claim.claimant_user_id,claim.shop_id);
      if(existing) { db.exec('ROLLBACK'); return redirect(ctx.res,'/admin/shop-claims?error='+encodeURIComponent('That account already owns a claimed business.')); }
      const attached=db.prepare("UPDATE shops SET owner_user_id=?, claim_status='claimed', updated_at=CURRENT_TIMESTAMP WHERE id=? AND owner_user_id IS NULL AND claim_status IN ('unclaimed','pending')").run(claim.claimant_user_id,claim.shop_id);
      if(!attached.changes) { db.exec('ROLLBACK'); return redirect(ctx.res,'/admin/shop-claims?error='+encodeURIComponent('That business already has an owner. No ownership change was made.')); }
      db.prepare("UPDATE shop_claims SET status='approved', reviewed_at=CURRENT_TIMESTAMP WHERE id=? AND status='pending'").run(id);
      // Older duplicate decisions by the same person are left as they are, so one of them cannot block this approval.
      db.prepare(`UPDATE shop_claims c SET status='rejected', reviewed_at=CURRENT_TIMESTAMP WHERE c.shop_id=? AND c.id != ? AND c.status='pending'
        AND NOT EXISTS (SELECT 1 FROM shop_claims r WHERE r.shop_id=c.shop_id AND r.claimant_user_id=c.claimant_user_id AND r.status='rejected')`).run(claim.shop_id,id);
      db.exec('COMMIT');
    } catch(err) {
      try { db.exec('ROLLBACK'); } catch(_) {}
      console.error('Business claim approval failed',err);
      return redirect(ctx.res,'/admin/shop-claims?error='+encodeURIComponent('Could not approve that claim. No ownership change was completed.'));
    }
    redirect(ctx.res,'/admin/shop-claims');
  });

  router.post('/admin/shop-claims/:id/reject', async (ctx) => {
    if (!requireAdmin(ctx)) return;
    const id=Number(ctx.params.id); if(Number.isInteger(id)&&id>0) {
      const claim=db.prepare("SELECT shop_id FROM shop_claims WHERE id=? AND status='pending'").get(id);
      db.prepare("UPDATE shop_claims SET status='rejected', reviewed_at=CURRENT_TIMESTAMP WHERE id=? AND status='pending'").run(id);
      if(claim){ const remaining=db.prepare("SELECT id FROM shop_claims WHERE shop_id=? AND status='pending' LIMIT 1").get(claim.shop_id); if(!remaining) db.prepare("UPDATE shops SET claim_status='unclaimed', updated_at=CURRENT_TIMESTAMP WHERE id=? AND claim_status='pending'").run(claim.shop_id); }
    }
    redirect(ctx.res,'/admin/shop-claims');
  });

  router.get('/admin/profile-claims', async (ctx) => {
    if (!requireAdmin(ctx)) return;
    const claims = db.prepare(`SELECT pc.id, pc.pro_id, pc.claimant_user_id, pc.status, pc.verification_method,
      pc.verification_evidence, pc.requested_at, p.business_name, p.workplace_name, p.city, p.state,
      p.booking_url AS website_url, u.name AS claimant_name, u.email AS claimant_email, u.created_at AS claimant_since,
      (SELECT COUNT(*) FROM profile_claims o WHERE o.pro_id=pc.pro_id AND o.id<>pc.id AND o.status='pending') AS rivals,
      (SELECT COUNT(*) FROM profile_claims o WHERE o.claimant_user_id=pc.claimant_user_id AND o.status='pending') AS waiting
      FROM profile_claims pc JOIN pro_profiles p ON p.id=pc.pro_id JOIN users u ON u.id=pc.claimant_user_id
      WHERE pc.status='pending' ORDER BY pc.requested_at ASC LIMIT 200`).all();
    const csrf = ui.csrfField(ctx.session);
    const METHOD = { booking_profile: 'Booking profile or website', social_account: 'Professional social account', business_contact: 'Business contact', license: 'License', other: 'Other' };
    const rows = claims.map((x) => [
      `<a href="/pro/${x.pro_id}" target="_blank" rel="noopener">${escapeHtml(x.business_name)}</a>${x.workplace_name ? `<span class="ta-sub">${escapeHtml(x.workplace_name)}</span>` : ''}<span class="ta-sub">${escapeHtml(x.city || '')}${x.state ? ', ' + escapeHtml(x.state) : ''}</span>`,
      `${escapeHtml(x.claimant_name || '')}<span class="ta-sub">${escapeHtml(x.claimant_email || '')}</span>${claimSignals(x)}`,
      `<strong>${escapeHtml(METHOD[x.verification_method] || x.verification_method || '')}</strong><span class="ta-sub ta-evidence">${escapeHtml(x.verification_evidence || '')}</span>`,
      `${escapeHtml(ui.date(x.requested_at, true))}<span class="ta-sub">${escapeHtml(ui.ago(x.requested_at))}</span>`,
      `<form method="POST" action="/admin/profile-claims/${x.id}/approve">${csrf}<button class="ta-btn ta-btn-sm" type="submit">Approve</button></form> <form method="POST" action="/admin/profile-claims/${x.id}/reject">${csrf}<button class="ta-btn ta-btn-sm ta-btn-danger" type="submit">Reject</button></form>`,
    ]);
    const body = ui.header({ title: 'Professional claims', description: 'Review ownership evidence before approving. Approving links the profile to the claimant’s account and starts their 30-day free trial.' })
      + ui.card({ flush: true, body: ui.table([{ label: 'Profile' }, { label: 'Claimant' }, { label: 'Evidence' }, { label: 'Requested' }, { label: 'Decision', className: 'ta-actions' }], rows, { emptyTitle: 'No professional claims are waiting', emptyText: 'New claims appear here as soon as a professional submits one.', caption: 'Pending professional claims' }) });
    send(ctx.res, adminLayout('profile-claims', { title: 'Professional claims', currentUser: ctx.currentUser, session: ctx.session, body, query: ctx.query }));
  });
  router.post('/admin/profile-claims/:id/approve', async (ctx) => {
    if (!requireAdmin(ctx)) return;
    const id = Number(ctx.params.id);
    if (!Number.isInteger(id) || id <= 0) return redirect(ctx.res, '/admin/profile-claims');
    try {
      db.exec('BEGIN');
      // Lock fresh claim, profile and claimant state before deciding ownership.
      const claim = db.prepare(`WITH locked_claim AS (
        SELECT pc.* FROM profile_claims pc
        JOIN pro_profiles p ON p.id = pc.pro_id
        JOIN users u ON u.id = pc.claimant_user_id
        WHERE pc.id = ? AND pc.status = 'pending'
        FOR UPDATE OF p, u, pc
      ) SELECT * FROM locked_claim`).get(id);
      if (!claim) { db.exec('ROLLBACK'); return redirect(ctx.res, '/admin/profile-claims'); }
      const existing = db.prepare('WITH owned AS (SELECT id FROM pro_profiles WHERE user_id=? AND id != ? LIMIT 1) SELECT id FROM owned').get(claim.claimant_user_id, claim.pro_id);
      if (existing) { db.exec('ROLLBACK'); return redirect(ctx.res, '/admin/profile-claims?error=' + encodeURIComponent('That account already owns another professional profile.')); }
      const attached = db.prepare("UPDATE pro_profiles SET user_id=?, claim_status='claimed', claimed_at=CURRENT_TIMESTAMP WHERE id=? AND user_id IS NULL AND claim_status IN ('unclaimed','claim_pending')").run(claim.claimant_user_id, claim.pro_id);
      if (!attached.changes) throw new Error('Profile is no longer available to claim.');
      db.prepare("UPDATE users SET role='pro' WHERE id=?").run(claim.claimant_user_id);
      const reviewed = db.prepare("UPDATE profile_claims SET status='approved', reviewed_at=CURRENT_TIMESTAMP, reviewer_user_id=? WHERE id=? AND status='pending'").run(ctx.currentUser.id, id);
      if (!reviewed.changes) throw new Error('Claim is no longer pending.');
      db.prepare("UPDATE profile_claims SET status='rejected', reviewed_at=CURRENT_TIMESTAMP, reviewer_user_id=? WHERE pro_id=? AND id != ? AND status='pending'").run(ctx.currentUser.id, claim.pro_id, id);
      db.prepare("INSERT INTO subscriptions (pro_id, status, trial_started_at, trial_ends_at) SELECT ?, 'trialing', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP + INTERVAL '30 days' WHERE NOT EXISTS (SELECT 1 FROM subscriptions WHERE pro_id = ?)").run(claim.pro_id, claim.pro_id);
      db.exec('COMMIT');
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch (_) {}
      console.error('Professional claim approval failed', err);
      return redirect(ctx.res, '/admin/profile-claims?error=' + encodeURIComponent('Could not approve that claim. No ownership change was completed.'));
    }
    redirect(ctx.res, '/admin/profile-claims?success=' + encodeURIComponent('Professional claim approved. The 30-day trial has started.'));
  });

  router.post('/admin/profile-claims/:id/reject', async (ctx) => {
    if (!requireAdmin(ctx)) return;
    const id = Number(ctx.params.id);
    if (Number.isInteger(id) && id > 0) {
      try {
        db.exec('BEGIN');
        const claim = db.prepare(`WITH locked_claim AS (
          SELECT pc.pro_id FROM profile_claims pc JOIN pro_profiles p ON p.id=pc.pro_id
          WHERE pc.id=? AND pc.status='pending' FOR UPDATE OF p, pc
        ) SELECT pro_id FROM locked_claim`).get(id);
        if (claim) {
          db.prepare("UPDATE profile_claims SET status='rejected', reviewed_at=CURRENT_TIMESTAMP, reviewer_user_id=? WHERE id=? AND status='pending'").run(ctx.currentUser.id, id);
          const remaining = db.prepare("SELECT id FROM profile_claims WHERE pro_id=? AND status='pending' LIMIT 1").get(claim.pro_id);
          if (!remaining) db.prepare("UPDATE pro_profiles SET claim_status='unclaimed' WHERE id=? AND user_id IS NULL AND claim_status='claim_pending'").run(claim.pro_id);
        }
        db.exec('COMMIT');
      } catch (err) {
        try { db.exec('ROLLBACK'); } catch (_) {}
        console.error('Professional claim rejection failed', err);
        return redirect(ctx.res, '/admin/profile-claims?error=' + encodeURIComponent('Could not reject that claim. No change was completed.'));
      }
    }
    redirect(ctx.res, '/admin/profile-claims');
  });

  router.get('/admin/outreach', async (ctx) => {
    if (!requireAdmin(ctx)) return;
    const allowed = new Set(['not_contacted','contacted','replied','claimed','do_not_contact']);
    const status = allowed.has(String(ctx.query.status || '')) ? String(ctx.query.status) : '';
    const q = String(ctx.query.q || '').trim().slice(0, 100);
    const page = Math.max(1, Math.min(10000, Number.parseInt(ctx.query.page, 10) || 1));
    const PER = 50;
    // Paginated: this table holds every business page (tens of thousands), so only one page is read.
    let where = ' WHERE 1=1'; const args = [];
    if (status) { where += ' AND outreach_status = ?'; args.push(status); }
    if (q) { where += " AND (name ILIKE ? ESCAPE '\\' OR city ILIKE ? ESCAPE '\\' OR contact_email ILIKE ? ESCAPE '\\')"; const like = '%' + q.replace(/[\\%_]/g, '\\$&') + '%'; args.push(like, like, like); }
    const order = ' ORDER BY CASE outreach_status WHEN \'replied\' THEN 1 WHEN \'not_contacted\' THEN 2 WHEN \'contacted\' THEN 3 WHEN \'claimed\' THEN 4 ELSE 5 END, name ASC';
    let businesses = []; let total = 0;
    try {
      total = Number((db.prepare('SELECT COUNT(*)::int AS n FROM shops' + where).get(...args) || {}).n) || 0;
      businesses = db.prepare(`SELECT id, name, city, state, contact_email, contact_email_source_url, contact_email_checked_at,
        outreach_status, outreach_last_contacted_at, outreach_notes, claim_status FROM shops` + where + order + ` LIMIT ${PER} OFFSET ${(page - 1) * PER}`).all(...args);
    } catch (err) { console.error('Outreach list unavailable', err); }
    const counts = {};
    try { db.prepare('SELECT outreach_status, COUNT(*) AS total FROM shops GROUP BY outreach_status').all().forEach(x => { counts[x.outreach_status] = Number(x.total) || 0; }); } catch {}
    const labels = {not_contacted:'Not contacted',contacted:'Contacted',replied:'Replied',claimed:'Claimed',do_not_contact:'Do not contact'};
    const all = Object.values(counts).reduce((a, b) => a + b, 0);
    const tabs = `<nav class="ta-tabs" aria-label="Outreach status">${['', ...allowed].map((s) => `<a class="ta-tab${status === s ? ' is-active' : ''}" href="/admin/outreach${s ? '?status=' + s : ''}">${s ? labels[s] : 'All'}<small>${ui.fmt(s ? counts[s] || 0 : all)}</small></a>`).join('')}</nav>`;
    const csrf = ui.csrfField(ctx.session);
    const rows = businesses.map((x) => [
      `<a href="/shop/${x.id}" target="_blank" rel="noopener">${escapeHtml(x.name)}</a><span class="ta-sub">${escapeHtml(x.city || '')}, ${escapeHtml(x.state || '')}</span>`,
      `${x.contact_email ? '<a href="mailto:' + escapeHtml(x.contact_email) + '">' + escapeHtml(x.contact_email) + '</a>' : '<span class="ta-sub">Not found</span>'}${x.contact_email_source_url ? '<span class="ta-sub"><a target="_blank" rel="noopener noreferrer" href="' + escapeHtml(x.contact_email_source_url) + '">Public source</a></span>' : ''}`,
      `${ui.badge(labels[x.outreach_status] || x.outreach_status || 'Unknown', x.outreach_status === 'replied' ? 'accent' : x.outreach_status === 'claimed' ? 'good' : x.outreach_status === 'do_not_contact' ? 'bad' : 'neutral')}${x.outreach_last_contacted_at ? '<span class="ta-sub">Contacted ' + escapeHtml(ui.date(x.outreach_last_contacted_at)) + '</span>' : ''}`,
      `<form method="POST" action="/admin/outreach/${x.id}/status">${csrf}<label class="ta-sr" for="os-${x.id}">Status</label><select class="ta-select" id="os-${x.id}" name="status">${Object.entries(labels).map(([v, l]) => '<option value="' + v + '"' + (x.outreach_status === v ? ' selected' : '') + '>' + l + '</option>').join('')}</select><button class="ta-btn ta-btn-sm ta-btn-ghost" type="submit">Save</button></form>`,
    ]);
    const filterBar = `<form class="ta-filters" method="GET" action="/admin/outreach">${status ? '<input type="hidden" name="status" value="' + escapeHtml(status) + '">' : ''}<label class="ta-field ta-field-grow"><span>Search</span><input type="search" name="q" value="${escapeHtml(q)}" maxlength="100" placeholder="Business, city or email"></label><div class="ta-filter-actions"><button class="ta-btn" type="submit">Search</button><a class="ta-btn ta-btn-ghost" href="/admin/outreach">Reset</a></div></form>`;
    const query = {}; if (status) query.status = status; if (q) query.q = q;
    const body = ui.header({ title: 'Business outreach', description: 'Public business contact emails and Tovara outreach progress. Emails are only shown when a public source lists them.' })
      + ui.card({ flush: true, body: tabs + filterBar + ui.table([{ label: 'Business' }, { label: 'Public email' }, { label: 'Status' }, { label: 'Update', className: 'ta-actions' }], rows, { emptyTitle: 'No businesses match', caption: 'Business outreach' }) + ui.pager('/admin/outreach', query, page, PER, total) });
    send(ctx.res, adminLayout('outreach', { title: 'Business outreach', currentUser: ctx.currentUser, session: ctx.session, body, query: ctx.query }));
  });
  router.post('/admin/outreach/:id/status', async (ctx) => {
    if (!requireAdmin(ctx)) return;
    const id = Number(ctx.params.id); const status = String(ctx.body.status || '');
    const allowed = new Set(['not_contacted','contacted','replied','claimed','do_not_contact']);
    if (Number.isInteger(id) && id > 0 && allowed.has(status)) {
      db.prepare(`UPDATE shops SET outreach_status=?, outreach_last_contacted_at=CASE WHEN ?='contacted' THEN CURRENT_TIMESTAMP ELSE outreach_last_contacted_at END, updated_at=CURRENT_TIMESTAMP WHERE id=?`).run(status,status,id);
    }
    redirect(ctx.res,'/admin/outreach');
  });

  router.get('/admin/new-pros', async (ctx) => {
    if (!requireAdmin(ctx)) return;
    const allowed = new Set(['not_contacted','contacted','replied','claimed','do_not_contact']);
    const status = allowed.has(String(ctx.query.status || '')) ? String(ctx.query.status) : '';
    const q = String(ctx.query.q || '').trim().slice(0, 100);
    const page = Math.max(1, Math.min(10000, Number.parseInt(ctx.query.page, 10) || 1));
    const PER = 50;
    let where = ' WHERE p.user_id IS NULL'; const args = [];
    if (status) { where += ' AND p.outreach_status = ?'; args.push(status); }
    if (q) {
      where += " AND (p.business_name ILIKE ? ESCAPE '\\' OR p.workplace_name ILIKE ? ESCAPE '\\' OR p.city ILIKE ? ESCAPE '\\' OR p.contact_email ILIKE ? ESCAPE '\\' OR p.contact_phone ILIKE ? ESCAPE '\\')";
      const like = '%' + q.replace(/[\\%_]/g, '\\$&') + '%';
      args.push(like, like, like, like, like);
    }
    let pros = []; let total = 0;
    try {
      total = Number((db.prepare('SELECT COUNT(*)::int AS n FROM pro_profiles p' + where).get(...args) || {}).n) || 0;
      pros = db.prepare(`SELECT p.id, p.business_name, p.workplace_name, p.city, p.state, p.created_at,
        p.contact_email, p.contact_phone, p.contact_email_source_url, p.contact_phone_source_url,
        p.contact_checked_at, p.outreach_status, p.outreach_last_contacted_at, p.claim_status,
        COALESCE((SELECT string_agg(pc.category, ', ' ORDER BY pc.category) FROM pro_categories pc WHERE pc.pro_id = p.id), '') AS categories
        FROM pro_profiles p` + where + ` ORDER BY p.created_at DESC, p.id DESC LIMIT ${PER} OFFSET ${(page - 1) * PER}`).all(...args);
    } catch (err) { console.error('New professional outreach list unavailable', err); }
    const labels = {not_contacted:'Not contacted',contacted:'Contacted',replied:'Replied',claimed:'Claimed',do_not_contact:'Do not contact'};
    const csrf = ui.csrfField(ctx.session);
    const rows = pros.map((x) => [
      `<a href="/pro/${x.id}" target="_blank" rel="noopener">${escapeHtml(x.business_name)}</a>${x.workplace_name && x.workplace_name !== x.business_name ? '<span class="ta-sub">' + escapeHtml(x.workplace_name) + '</span>' : ''}<span class="ta-sub">${escapeHtml(String(x.categories || '').split(', ').filter(Boolean).map((c) => ui.CATEGORY_LABELS[c] || c).join(', '))}</span>`,
      `${escapeHtml(x.city || '')}, ${escapeHtml(x.state || '')}<span class="ta-sub">Added ${escapeHtml(ui.date(x.created_at))}</span>`,
      `${x.contact_email ? '<a href="mailto:' + escapeHtml(x.contact_email) + '">' + escapeHtml(x.contact_email) + '</a>' : '<span class="ta-sub">No public email found</span>'}${x.contact_email_source_url ? '<span class="ta-sub"><a target="_blank" rel="noopener noreferrer" href="' + escapeHtml(x.contact_email_source_url) + '">Email source</a></span>' : ''}`,
      `${x.contact_phone ? '<a href="tel:' + escapeHtml(x.contact_phone) + '">' + escapeHtml(x.contact_phone) + '</a>' : '<span class="ta-sub">No public phone found</span>'}${x.contact_phone_source_url ? '<span class="ta-sub"><a target="_blank" rel="noopener noreferrer" href="' + escapeHtml(x.contact_phone_source_url) + '">Phone source</a></span>' : ''}`,
      `<form method="POST" action="/admin/new-pros/${x.id}/status">${csrf}<label class="ta-sr" for="ps-${x.id}">Status</label><select class="ta-select" id="ps-${x.id}" name="status">${Object.entries(labels).map(([v, l]) => '<option value="' + v + '"' + (x.outreach_status === v ? ' selected' : '') + '>' + l + '</option>').join('')}</select><button class="ta-btn ta-btn-sm ta-btn-ghost" type="submit">Save</button></form>`,
    ]);
    const filterBar = ui.filters('/admin/new-pros', [
      { type: 'search', name: 'q', label: 'Search', value: q, placeholder: 'Name, workplace, city, email or phone' },
      { type: 'select', name: 'status', label: 'Outreach', value: status, options: [['', 'Any'], ...Object.entries(labels)] },
    ]);
    const query = {}; if (status) query.status = status; if (q) query.q = q;
    const body = ui.header({ title: 'Unclaimed outreach', description: 'Unclaimed professionals, newest first, with publicly listed contact details. Email and phone are only shown when a public source provides them.' })
      + ui.card({ flush: true, body: filterBar + ui.table([{ label: 'Professional' }, { label: 'Location' }, { label: 'Public email' }, { label: 'Public phone' }, { label: 'Outreach', className: 'ta-actions' }], rows, { emptyTitle: 'No unclaimed professionals match', caption: 'Unclaimed professionals' }) + ui.pager('/admin/new-pros', query, page, PER, total) });
    send(ctx.res, adminLayout('new-pros', { title: 'Unclaimed outreach', currentUser: ctx.currentUser, session: ctx.session, body, query: ctx.query }));
  });
  router.post('/admin/new-pros/:id/status', async (ctx) => {
    if (!requireAdmin(ctx)) return;
    const id=Number(ctx.params.id); const status=String(ctx.body.status||'');
    const allowed=new Set(['not_contacted','contacted','replied','claimed','do_not_contact']);
    if(Number.isInteger(id)&&id>0&&allowed.has(status)) db.prepare(`UPDATE pro_profiles SET outreach_status=?, outreach_last_contacted_at=CASE WHEN ?='contacted' THEN CURRENT_TIMESTAMP ELSE outreach_last_contacted_at END WHERE id=?`).run(status,status,id);
    redirect(ctx.res,'/admin/new-pros');
  });

};
