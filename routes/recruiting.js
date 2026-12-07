'use strict';
// Recruiting Center, professional and public side: the job board, applying, the professional's applications
// and message threads, and their resume. Owner-side routes live in routes/shop-profile-routes.js.

const db = require('../db');
const { send, redirect, flashFromQuery } = require('../lib/http');
const { layout } = require('../lib/layout');
const R = require('../lib/recruiting');
const V = require('../lib/recruiting-view');

const origin = (ctx) => process.env.APP_URL || (ctx.req?.headers?.host ? `https://${ctx.req.headers.host}` : 'https://gobookr.com');
const csrf = (ctx) => ctx.session?.csrf_token || '';
const proNav = (active) => { try { const { dashboardNav, PRO_NAV_ITEMS } = require('../lib/pro-dashboard-view'); return dashboardNav(active, PRO_NAV_ITEMS); } catch (_) { return ''; } };
const page = (ctx, title, body, { status = 200, robots = 'noindex,nofollow', description = '' } = {}) =>
  send(ctx.res, layout({ title, description, currentUser: ctx.currentUser, session: ctx.session, robots, flash: flashFromQuery(ctx.query), body }), status);
const notFound = (ctx, text = 'This page isn’t available.') => page(ctx, 'Not found', `<section class="section container"><div class="panel"><h1>Not found</h1><p>${text}</p><a class="btn" href="/jobs">All jobs</a></div></section>`, { status: 404 });
const unavailable = (ctx) => page(ctx, 'Jobs', '<section class="section container"><div class="panel"><h1>Jobs aren’t available yet</h1><p>The job board is being set up. Please check back soon.</p></div></section>', { status: 503 });

// Professionals only (pro role with a claimed profile).
function proOnly(ctx, next) {
  if (!ctx.currentUser) { redirect(ctx.res, '/login?next=' + encodeURIComponent(next)); return null; }
  if (ctx.currentUser.role !== 'pro') { page(ctx, 'Professionals only', '<section class="section container"><div class="panel"><h1>For professionals</h1><p>Jobs and resumes are for Tovara professional accounts.</p></div></section>', { status: 403 }); return null; }
  return R.proForUser(ctx.currentUser) || { id: null };
}
const safe = (ctx, fn) => { try { return fn(); } catch (err) { if (err instanceof R.InputError) throw err; console.error('[recruiting]', String(err && err.code || err && err.name || 'Error')); unavailable(ctx); return undefined; } };

module.exports = function (router) {
  // ---- public job board ----
  router.get('/jobs', async (ctx) => {
    const specialty = R.SPECIALTIES[ctx.query.specialty] ? ctx.query.specialty : '';
    const state = /^[A-Za-z]{2}$/.test(String(ctx.query.state || '')) ? String(ctx.query.state).toUpperCase() : '';
    const pageNo = Math.max(1, Math.min(200, Number(ctx.query.page) || 1));
    const data = safe(ctx, () => R.openPosts({ specialty, state, page: pageNo })); if (!data) return;
    page(ctx, 'Beauty and barber jobs · Tovara', V.jobBoard({ ...data, specialty, state, page: pageNo }), { robots: '', description: 'Openings for barbers, stylists, nail technicians, estheticians and more, posted by verified businesses on Tovara.' });
  });
  router.get('/jobs/:id', async (ctx) => {
    const post = safe(ctx, () => R.openPost(ctx.params.id)); if (post === undefined) return;
    if (!post) return notFound(ctx, 'This opening is closed or no longer available.');
    let applied = null, canApply = false, reason = '';
    const user = ctx.currentUser;
    if (user) {
      const pro = user.role === 'pro' ? R.proForUser(user) : null;
      applied = pro ? db.prepare('SELECT id FROM job_applications WHERE post_id = ? AND pro_id = ?').get(post.id, pro.id) || null : null;
      if (Number(post.owner_user_id) === Number(user.id)) reason = 'This is your business’s opening.';
      else if (!pro) reason = 'Applying needs a claimed Tovara professional profile. Set one up from your account.';
      else canApply = true;
    }
    page(ctx, `${post.title} · ${post.shop_name}`, V.jobPage({ post, user, applied, csrf: csrf(ctx), canApply, reason }), { robots: '', description: `${post.title} at ${post.shop_name}, ${post.city}, ${post.state}.` });
  });
  router.post('/jobs/:id/apply', async (ctx) => {
    const pro = proOnly(ctx, '/jobs/' + Number(ctx.params.id)); if (!pro) return;
    const post = R.openPost(ctx.params.id);
    if (!post) return redirect(ctx.res, '/jobs?error=' + encodeURIComponent('That opening is closed.'));
    try {
      const { id } = R.apply({ post, user: ctx.currentUser, coverNote: ctx.body.cover_note });
      await R.notify({ toUserId: post.owner_user_id, subject: `New applicant for ${post.title}`, lines: [`${pro.business_name || 'A professional'} applied to “${post.title}” at ${post.shop_name}.`], link: `${origin(ctx)}/dashboard/shop?shop=${Number(post.shop_id)}&tab=recruiting&app=${id}` });
      redirect(ctx.res, `/dashboard/pro/applications/${id}?success=` + encodeURIComponent('Application sent. You’ll get an email when the business replies.'));
    } catch (err) {
      if (!(err instanceof R.InputError)) throw err;
      redirect(ctx.res, `/jobs/${Number(post.id)}?error=` + encodeURIComponent(err.message));
    }
  });

  // ---- professional: applications ----
  router.get('/dashboard/pro/jobs', async (ctx) => {
    const pro = proOnly(ctx, '/dashboard/pro/jobs'); if (!pro) return;
    const data = safe(ctx, () => ({ apps: R.applicationsForApplicant(ctx.currentUser.id), resume: pro.id ? R.getResume(pro.id) : null })); if (!data) return;
    page(ctx, 'Jobs & resume', V.proJobs({ nav: proNav('jobs'), apps: data.apps, resumeReady: Boolean(data.resume && data.resume.updated_at), shareOn: Boolean(data.resume && data.resume.share_token_hash) }));
  });
  router.get('/dashboard/pro/applications/:id', async (ctx) => {
    const pro = proOnly(ctx, '/dashboard/pro/applications/' + Number(ctx.params.id)); if (!pro) return;
    const app = safe(ctx, () => R.applicationForApplicant(ctx.currentUser.id, ctx.params.id)); if (app === undefined) return;
    if (!app) return notFound(ctx, 'That application isn’t yours or no longer exists.');
    if (app.applicant_unread) R.markRead(app.id, 'applicant');
    page(ctx, app.post_title, V.proApplication({ nav: proNav('jobs'), app, messages: R.messagesFor(app.id), csrf: csrf(ctx) }));
  });
  router.post('/dashboard/pro/applications/:id/messages', async (ctx) => {
    const pro = proOnly(ctx, '/dashboard/pro/jobs'); if (!pro) return;
    const app = R.applicationForApplicant(ctx.currentUser.id, ctx.params.id);
    if (!app) return notFound(ctx, 'That application isn’t yours or no longer exists.');
    try {
      R.sendMessage({ application: app, userId: ctx.currentUser.id, role: 'applicant', body: ctx.body.body });
      const shop = db.prepare('SELECT owner_user_id FROM shops WHERE id = ?').get(app.shop_id);
      if (shop) await R.notify({ toUserId: shop.owner_user_id, subject: `New message from ${app.pro_name}`, lines: [`${app.pro_name} sent a message about “${app.post_title}”.`], link: `${origin(ctx)}/dashboard/shop?shop=${Number(app.shop_id)}&tab=recruiting&app=${app.id}` });
      redirect(ctx.res, `/dashboard/pro/applications/${app.id}?success=` + encodeURIComponent('Message sent.'));
    } catch (err) {
      if (!(err instanceof R.InputError)) throw err;
      redirect(ctx.res, `/dashboard/pro/applications/${app.id}?error=` + encodeURIComponent(err.message));
    }
  });
  router.post('/dashboard/pro/applications/:id/withdraw', async (ctx) => {
    const pro = proOnly(ctx, '/dashboard/pro/jobs'); if (!pro) return;
    const row = R.withdraw(ctx.currentUser.id, ctx.params.id);
    redirect(ctx.res, `/dashboard/pro/applications/${Number(ctx.params.id)}?${row ? 'success' : 'error'}=` + encodeURIComponent(row ? 'Application withdrawn.' : 'That application was already withdrawn.'));
  });

  // ---- professional: resume ----
  router.get('/dashboard/pro/resume', async (ctx) => {
    const pro = proOnly(ctx, '/dashboard/pro/resume'); if (!pro) return;
    if (!pro.id) return page(ctx, 'Your resume', '<section class="section container"><div class="panel"><h1>Set up your profile first</h1><p>Your resume is built from your Tovara profile.</p><a class="btn" href="/dashboard/pro/profile">Set up profile</a></div></section>');
    const data = safe(ctx, () => ({ resume: R.getResume(pro.id), built: R.buildResume(pro.id) })); if (!data) return;
    page(ctx, 'Your resume', V.proResume({ nav: proNav('jobs'), ...data, csrf: csrf(ctx), shareOn: Boolean(data.resume && data.resume.share_token_hash), shareLink: '' }));
  });
  router.post('/dashboard/pro/resume', async (ctx) => {
    const pro = proOnly(ctx, '/dashboard/pro/resume'); if (!pro || !pro.id) return;
    R.saveResume(pro.id, ctx.body);
    redirect(ctx.res, '/dashboard/pro/resume?success=' + encodeURIComponent('Resume saved.'));
  });
  router.post('/dashboard/pro/resume/share', async (ctx) => {
    const pro = proOnly(ctx, '/dashboard/pro/resume'); if (!pro || !pro.id) return;
    const on = ctx.body.on === '1';
    const token = R.shareResume(pro.id, on);
    const data = { resume: R.getResume(pro.id), built: R.buildResume(pro.id) };
    send(ctx.res, layout({ title: 'Your resume', currentUser: ctx.currentUser, session: ctx.session, robots: 'noindex,nofollow', flash: { type: 'success', message: on ? 'Share link created. Copy it now; it’s shown once.' : 'Share link turned off. The old link no longer works.' },
      body: V.proResume({ nav: proNav('jobs'), ...data, csrf: csrf(ctx), shareOn: on, shareLink: token ? `${origin(ctx)}/resume/${token}` : '' }) }));
  });
  router.get('/resume/:token', async (ctx) => {
    const resume = safe(ctx, () => R.resumeByToken(ctx.params.token)); if (resume === undefined) return;
    if (!resume) return notFound(ctx, 'This resume link was turned off or doesn’t exist.');
    page(ctx, `${resume.name} · Resume`, V.sharedResume(resume));
  });
};
