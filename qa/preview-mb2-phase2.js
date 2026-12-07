// Phase 2 (Recruiting) preview checks. Loaded by preview-mb2.js.
module.exports = async function phase2({ browser, session, pageCheck, check, shot, csrfOf, BASE }) {
  const stamp = new Date().toISOString().slice(11, 19).replace(/:/g, '');
  const title = `Preview QA barber opening ${stamp}`;

  // Owner posts an opening.
  let { ctx, p } = await session(browser, 'desktop', 'owner2');
  await pageCheck(p, 'owner', '/dashboard/shop?shop=3&tab=recruiting', 'p2-recruiting-before-desktop');
  await pageCheck(p, 'owner', '/dashboard/shop?shop=3&tab=recruiting&new=1', 'p2-new-opening-desktop');
  await p.fill('input[name="title"]', title);
  await p.locator('.tr-chip', { hasText: 'Barber' }).first().click();
  await p.selectOption('select[name="employment_type"]', 'commission');
  await p.fill('input[name="compensation"]', '60% commission (preview test)');
  await p.fill('input[name="schedule"]', 'Tue–Sat');
  await p.fill('textarea[name="qualifications"]', 'Colorado barber license (preview test opening)');
  await p.fill('textarea[name="description"]', 'Preview test opening used to check the Recruiting Center. Not a real job.');
  await Promise.all([p.waitForNavigation({ waitUntil: 'domcontentloaded' }), p.click('form.tr-form button[type="submit"]')]);
  check('[owner] opening posted', /Opening posted/.test(await p.locator('.ta-flash').innerText().catch(() => '')), p.url());
  const postId = Number(new URL(p.url()).searchParams.get('post'));
  check('[owner] opening id returned', postId > 0, p.url());
  await ctx.close();

  // Public board and job page.
  ({ ctx, p } = await session(browser, 'phone', null));
  const board = await pageCheck(p, 'public', '/jobs', 'p2-jobs-phone');
  check('[public] job board lists the opening', board.includes(title));
  await pageCheck(p, 'public', `/jobs/${postId}`, 'p2-job-phone');
  await ctx.close();

  // A customer can't apply; the owner can't apply to their own business.
  ({ ctx, p } = await session(browser, 'desktop', 'customer'));
  await p.goto(`${BASE}/jobs/${postId}`, { waitUntil: 'domcontentloaded' });
  const r1 = await ctx.request.post(`${BASE}/jobs/${postId}/apply`, { form: { _csrf: await csrfOf(p).catch(() => ''), cover_note: 'x' }, maxRedirects: 0 });
  check('[customer] cannot apply', r1.status() === 403, `status ${r1.status()}`);
  await ctx.close();

  // A professional (staff, pro 535) applies on iPhone, edits their resume and shares it.
  ({ ctx, p } = await session(browser, 'phone', 'staff'));
  await p.goto(`${BASE}/dashboard/pro/resume`, { waitUntil: 'domcontentloaded' });
  await p.fill('input[name="headline"]', 'Barber focused on fades (preview test)');
  await p.fill('input[name="exp_role_0"]', 'Barber'); await p.fill('input[name="exp_place_0"]', 'Preview QA Barbers'); await p.fill('input[name="exp_years_0"]', '2025 – present');
  await p.fill('textarea[name="certifications"]', 'Straight razor course (preview test)');
  await Promise.all([p.waitForNavigation({ waitUntil: 'domcontentloaded' }), p.click('form[action="/dashboard/pro/resume"] button[type="submit"]')]);
  const resumeText = await pageCheck(p, 'staff', '/dashboard/pro/resume', 'p2-resume-phone');
  check('[staff] resume shows profile facts and additions, labelled', /From Tovara profile/.test(resumeText) && /Added by the professional/.test(resumeText) && /Self-reported/.test(resumeText));
  await Promise.all([p.waitForNavigation({ waitUntil: 'domcontentloaded' }), p.click('form[action="/dashboard/pro/resume/share"] button')]);
  const shareLink = await p.locator('.gbd-copy input').first().inputValue().catch(() => '');
  check('[staff] share link created', /\/resume\//.test(shareLink), shareLink);
  await p.goto(`${BASE}/jobs/${postId}`, { waitUntil: 'domcontentloaded' });
  await p.fill('#cover', 'I already work nearby and would love more chair time. (preview test)');
  await Promise.all([p.waitForNavigation({ waitUntil: 'domcontentloaded' }), p.click(`form[action="/jobs/${postId}/apply"] button[type="submit"]`)]);
  check('[staff] application sent', /\/dashboard\/pro\/applications\/\d+/.test(p.url()), p.url());
  const appId = Number((p.url().match(/applications\/(\d+)/) || [])[1]);
  await shot(p, 'p2-applied-phone');
  const dup = await ctx.request.post(`${BASE}/jobs/${postId}/apply`, { form: { _csrf: await csrfOf(p), cover_note: 'again' }, maxRedirects: 0 });
  check('[staff] cannot apply twice', /already%20applied|already applied/.test(dup.headers().location || ''), dup.headers().location);
  await ctx.close();

  if (shareLink) {
    ({ ctx, p } = await session(browser, 'desktop', null));
    const shared = await pageCheck(p, 'public', new URL(shareLink).pathname, 'p2-shared-resume-desktop');
    check('[public] shared resume opens without an account and shows no email', /Barber focused on fades/.test(shared) && !/@example\.com/.test(shared));
    await ctx.close();
  }

  // Owner reviews, messages and moves the applicant to Interviewing.
  ({ ctx, p } = await session(browser, 'desktop', 'owner2'));
  const list = await pageCheck(p, 'owner', `/dashboard/shop?shop=3&tab=recruiting&post=${postId}`, 'p2-applicants-desktop');
  check('[owner] applicant listed by name, no email', /Preview QA Staff Barber/.test(list) && !/qa-staff@example\.com/.test(list));
  check('[owner] sidebar shows unread applicants', (await p.locator('.ta-sidebar a[href*="tab=recruiting"] .ta-nav-count').count()) === 1);
  const detail = await pageCheck(p, 'owner', `/dashboard/shop?shop=3&tab=recruiting&app=${appId}`, null);
  check('[owner] application shows resume, note and labels', /I already work nearby/.test(detail) && /From Tovara profile/.test(detail));
  await p.fill('#msg-body', 'Thanks for applying! Could you come by Tuesday at 10? (preview test)');
  await Promise.all([p.waitForNavigation({ waitUntil: 'domcontentloaded' }), p.click('form.tr-compose button[type="submit"]')]);
  await p.selectOption('#app-status', 'interviewing');
  await Promise.all([p.waitForNavigation({ waitUntil: 'domcontentloaded' }), p.click('form.tr-status button')]);
  check('[owner] status updated', /Status updated/.test(await p.locator('.ta-flash').innerText().catch(() => '')));
  await shot(p, 'p2-application-desktop');
  await ctx.close();
  ({ ctx, p } = await session(browser, 'phone', 'owner2'));
  await pageCheck(p, 'owner-phone', `/dashboard/shop?shop=3&tab=recruiting&app=${appId}`, 'p2-application-phone');
  await pageCheck(p, 'owner-phone', `/dashboard/shop?shop=3&tab=recruiting`, 'p2-recruiting-phone');
  await ctx.close();

  // Applicant sees the message and status, and replies.
  ({ ctx, p } = await session(browser, 'phone', 'staff'));
  const mine = await pageCheck(p, 'staff', `/dashboard/pro/applications/${appId}`, null);
  check('[staff] sees the owner message and the new status', /Could you come by Tuesday/.test(mine) && /Interviewing/.test(mine));
  await p.fill('#msg-body', 'Tuesday at 10 works. See you then! (preview test)');
  await Promise.all([p.waitForNavigation({ waitUntil: 'domcontentloaded' }), p.click('form.tr-compose button[type="submit"]')]);
  await shot(p, 'p2-thread-phone');
  await pageCheck(p, 'staff', '/dashboard/pro/jobs', 'p2-pro-jobs-phone');
  await ctx.close();

  // Nobody else can read or act on this application.
  ({ ctx, p } = await session(browser, 'desktop', 'other'));
  await p.goto(`${BASE}/dashboard/shop?shop=6&tab=recruiting`, { waitUntil: 'domcontentloaded' });
  const oc = await csrfOf(p);
  check('[other owner] cannot open the application', (await ctx.request.get(`${BASE}/dashboard/shop?shop=3&tab=recruiting&app=${appId}`, { maxRedirects: 0 })).status() === 403);
  const viaOwn = await (await ctx.request.get(`${BASE}/dashboard/shop?shop=6&tab=recruiting&app=${appId}`)).text();
  check('[other owner] app id through their own business shows nothing of it', !/I already work nearby|Preview QA Staff Barber/.test(viaOwn));
  for (const [action, form] of [[`/dashboard/shop/applications/${appId}/status`, { shop: '6', status: 'closed' }], [`/dashboard/shop/applications/${appId}/messages`, { shop: '6', body: 'hijack' }], [`/dashboard/shop/jobs/${postId}/status`, { shop: '6', status: 'closed' }]]) {
    const r = await ctx.request.post(BASE + action, { form: { _csrf: oc, ...form }, maxRedirects: 0 });
    check(`[other owner] ${action.replace(/\d+/, ':id')} via own business does nothing`, r.status() === 302 && /not%20found/i.test(r.headers().location || ''), r.headers().location);
    const r2 = await ctx.request.post(BASE + action, { form: { _csrf: oc, ...form, shop: '3' }, maxRedirects: 0 });
    check(`[other owner] ${action.replace(/\d+/, ':id')} naming shop 3 is refused`, r2.status() === 403, `status ${r2.status()}`);
  }
  await ctx.close();
  ({ ctx, p } = await session(browser, 'desktop', 'ownerpro'));
  check('[another professional] cannot read the thread', (await ctx.request.get(`${BASE}/dashboard/pro/applications/${appId}`, { maxRedirects: 0 })).status() === 404);
  await ctx.close();
};
