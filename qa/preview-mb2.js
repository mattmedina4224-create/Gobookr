// My Business 2.0 preview checks (preview database only). PHASE selects which checks run.
// Env: PREVIEW_SHARE_URL, ACCOUNTS (JSON {owner2,ownerpro,staff,customer,other}), OUT, PHASE (1..4, default all).
// Preview test data: shops 3,4 → owner2; 5 → ownerpro (pro 534); 6 → other; staff (pro 535) on shop 3; pro 536 unclaimed, works at shop 3.
const { chromium, devices } = require('playwright');
const fs = require('fs');
const path = require('path');
const SHARE = process.env.PREVIEW_SHARE_URL; const BASE = new URL(SHARE).origin;
const A = JSON.parse(process.env.ACCOUNTS);
const OUT = process.env.OUT || '/tmp/shots'; fs.mkdirSync(OUT, { recursive: true });
const PHASES = String(process.env.PHASE || '1,2,3,4').split(',').map(Number);
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + String(detail).slice(0, 300) : ''}`); };
const shot = (p, name, full = true) => p.screenshot({ path: path.join(OUT, name + '.jpg'), type: 'jpeg', quality: 70, fullPage: full });

async function session(browser, kind, who) {
  const ctx = await browser.newContext(kind === 'phone' ? { ...devices['iPhone 15 Pro'] } : { viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage();
  const errors = []; p.on('pageerror', (e) => errors.push(String(e)));
  await p.goto(SHARE, { waitUntil: 'domcontentloaded' });
  if (who) {
    await p.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
    await p.fill('#account_email', A[who].email); await p.fill('#password', A[who].pw);
    await Promise.all([p.waitForNavigation({ waitUntil: 'domcontentloaded' }), p.click('form[action="/login"] button[type="submit"]')]);
  }
  return { ctx, p, errors };
}
async function pageCheck(p, label, url, name) {
  const res = await p.goto(BASE + url, { waitUntil: 'networkidle' });
  const text = await p.locator('main').innerText().catch(() => '');
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check(`[${label}] ${url} loads`, res.status() === 200, `status ${res.status()}`);
  check(`[${label}] ${url} has no broken values`, !/undefined|NaN|\[object Object\]/.test(text), text.match(/.{0,50}(undefined|NaN|\[object Object\]).{0,50}/)?.[0]);
  check(`[${label}] ${url} no sideways scrolling`, overflow <= 1, `${overflow}px`);
  if (name) await shot(p, name);
  return text;
}
const csrfOf = (p) => p.locator('input[name="_csrf"]').first().getAttribute('value');

async function phase1(browser) {
  // Owner: pages on desktop and phone
  for (const kind of ['desktop', 'phone']) {
    const { ctx, p, errors } = await session(browser, kind, 'owner2');
    await pageCheck(p, kind, '/dashboard/shop?shop=3&tab=listing', `p1-listing-${kind}`);
    const team = await pageCheck(p, kind, '/dashboard/shop?shop=3&tab=team', `p1-team-${kind}`);
    check(`[${kind}] team shows the roster, history and listed profiles`, /Preview QA Staff Barber/.test(team) && /Preview QA Unclaimed Barber/.test(team) && /Not claimed yet/.test(team), team.slice(0, 200));
    check(`[${kind}] nav has the brief's sections`, (await p.locator('.ta-sidebar .ta-nav > li').allInnerTexts()).map((t) => t.split('\n')[0].trim()).join('|').startsWith('Overview|My Business Profile|My Team'));
    check(`[${kind}] no browser errors`, errors.length === 0, errors.join(' | '));
    await ctx.close();
  }

  // Owner invites an existing professional by name; their email never appears.
  let { ctx, p } = await session(browser, 'desktop', 'owner2');
  await p.goto(`${BASE}/dashboard/shop?shop=3&tab=team`, { waitUntil: 'domcontentloaded' });
  await p.fill('#pro-q', 'Preview QA Ownerpro');
  await Promise.all([p.waitForNavigation({ waitUntil: 'domcontentloaded' }), p.click('form.tb-search button[type="submit"]')]);
  let body = await p.content();
  check('[owner] search finds the professional by name', /Preview QA Ownerpro Nails/.test(body));
  check('[owner] search never shows a private email', !/qa-owner-pro@example\.com/.test(body));
  await shot(p, 'p1-search-desktop');
  const inviteBtn = p.locator('.tb-search ~ .tb-people li', { hasText: 'Ownerpro' }).locator('button');
  if (await inviteBtn.count()) {
    await Promise.all([p.waitForNavigation({ waitUntil: 'domcontentloaded' }), inviteBtn.first().click()]);
  }
  body = await p.content();
  check('[owner] invitation sent by name', /Invitation sent to Preview QA Ownerpro Nails/.test(body) || /already has an invitation/.test(body), (await p.locator('.ta-flash').innerText().catch(() => '')));
  check('[owner] the invited professional’s email is never shown', !/qa-owner-pro@example\.com/.test(body));
  const link = await p.locator('.tb-links input').first().inputValue().catch(() => '');
  await shot(p, 'p1-invited-desktop');

  // Title and order
  const staffTitle = p.locator('.tb-member', { hasText: 'Preview QA Staff Barber' }).locator('form.tb-title');
  await staffTitle.locator('input[name="title"]').fill('Lead barber');
  await Promise.all([p.waitForNavigation({ waitUntil: 'domcontentloaded' }), staffTitle.locator('button').click()]);
  check('[owner] title saved', /Title saved/.test(await p.locator('.ta-flash').innerText().catch(() => '')));
  const pub = await ctx.request.get(BASE + '/shop/3');
  check('[public] title shows on the business page', /Lead barber/.test(await pub.text()));

  // Owner can't edit another business's roster, or a professional's profile.
  const csrf = await csrfOf(p);
  const memberId = await p.locator('.tb-member form.tb-title').first().getAttribute('action').then((a) => a.match(/members\/(\d+)/)[1]);
  await ctx.close();

  ({ ctx, p } = await session(browser, 'desktop', 'other'));
  const otherCsrf = await (async () => { await p.goto(`${BASE}/dashboard/shop?shop=6&tab=team`, { waitUntil: 'domcontentloaded' }); return csrfOf(p); })();
  for (const [action, form] of [[`/dashboard/shop/members/${memberId}/title`, { shop: '3', title: 'Hijacked' }], [`/dashboard/shop/members/${memberId}/remove`, { shop: '3' }], ['/dashboard/shop/team/invite-pro', { shop: '3', pro_id: '536' }]]) {
    const r = await ctx.request.post(BASE + action, { form: { _csrf: otherCsrf, ...form }, maxRedirects: 0 });
    check(`[other owner] POST ${action.replace(/\d+/, ':id')} for shop 3 refused`, r.status() === 403, `status ${r.status()}`);
  }
  const viaOwn = await ctx.request.post(`${BASE}/dashboard/shop/members/${memberId}/title`, { form: { _csrf: otherCsrf, shop: '6', title: 'Hijacked' }, maxRedirects: 0 });
  check('[other owner] a member id from another business does nothing via their own shop', viaOwn.status() === 302 && /not%20found|not found/i.test(viaOwn.headers().location || ''), viaOwn.headers().location);
  check('[other owner] cannot open shop 3 team', (await ctx.request.get(`${BASE}/dashboard/shop?shop=3&tab=team`, { maxRedirects: 0 })).status() === 403);
  await ctx.close();

  // The invited professional accepts (consent), then leaves on their own.
  if (link) {
    ({ ctx, p } = await session(browser, 'phone', 'ownerpro'));
    await p.goto(BASE + new URL(link).pathname, { waitUntil: 'domcontentloaded' }); // links use the production address
    await shot(p, 'p1-invite-accept-phone', false);
    const accept = p.locator('form[action$="/accept"] button');
    if (await accept.count()) await Promise.all([p.waitForNavigation({ waitUntil: 'domcontentloaded' }), accept.first().click()]);
    await p.goto(BASE + '/dashboard/pro/businesses', { waitUntil: 'domcontentloaded' });
    const wp = await p.locator('body').innerText();
    check('[invited pro] joined only after accepting', /Preview QA Barbers/.test(wp) && /Leave business/.test(wp), wp.slice(0, 160));
    await shot(p, 'p1-workplaces-phone', false);
    const leaveAction = await p.locator('form[action*="/dashboard/pro/businesses/"][action$="/leave"]').first().getAttribute('action');
    const left = await ctx.request.post(BASE + leaveAction, { form: { _csrf: await csrfOf(p) }, maxRedirects: 0 });
    check('[invited pro] can leave the business themselves', [302, 303].includes(left.status()), `status ${left.status()}`);
    await ctx.close();
    ({ ctx, p } = await session(browser, 'desktop', 'owner2'));
    const team = await (await ctx.request.get(`${BASE}/dashboard/shop?shop=3&tab=team`)).text();
    check('[owner] sees that the professional left on their own', /Preview QA Ownerpro Nails/.test(team) && /Left your team on/.test(team));
    await ctx.close();
  } else check('[owner] invitation link available for the consent test', false);

  // Staff and customers still have no business console.
  ({ ctx } = await session(browser, 'desktop', 'staff'));
  check('[staff] no access to the business they work at', (await ctx.request.get(`${BASE}/dashboard/shop?shop=3&tab=team`, { maxRedirects: 0 })).status() === 403);
  await ctx.close();
}

(async () => {
  const browser = await chromium.launch();
  try {
    if (PHASES.includes(1)) await phase1(browser);
    if (PHASES.includes(2) && fs.existsSync(path.join(__dirname, 'preview-mb2-phase2.js'))) await require('./preview-mb2-phase2.js')({ browser, session, pageCheck, check, shot, csrfOf, BASE, A });
    if (PHASES.includes(3) && fs.existsSync(path.join(__dirname, 'preview-mb2-phase3.js'))) await require('./preview-mb2-phase3.js')({ browser, session, pageCheck, check, shot, csrfOf, BASE, A });
    if (PHASES.includes(4) && fs.existsSync(path.join(__dirname, 'preview-mb2-phase4.js'))) await require('./preview-mb2-phase4.js')({ browser, session, pageCheck, check, shot, csrfOf, BASE, A });
    if (PHASES.includes(5) && fs.existsSync(path.join(__dirname, 'preview-mb2-release.js'))) await require('./preview-mb2-release.js')({ browser, session, pageCheck, check, shot, csrfOf, BASE, A });
  } catch (err) { check('run finished', false, err.stack); }
  await browser.close();
  const failed = results.filter((r) => !r).length;
  console.log(`\nRESULT ${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})();
