// My Business review run against the feat/my-business Vercel preview (preview database only).
// Env: PREVIEW_SHARE_URL, ACCOUNTS (JSON {owner2,ownerpro,staff,customer,other} each {email,pw}), OUT.
// Preview test data: shops 3 and 4 belong to owner2, 5 to ownerpro, 6 to another owner; staff is on shop 3's team.
const { chromium, devices } = require('playwright');
const fs = require('fs');
const path = require('path');
const SHARE = process.env.PREVIEW_SHARE_URL; const BASE = new URL(SHARE).origin;
const A = JSON.parse(process.env.ACCOUNTS);
const OUT = process.env.OUT || '/tmp/shots'; fs.mkdirSync(OUT, { recursive: true });
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + String(detail).slice(0, 300) : ''}`); };
const shot = (p, name, full = true) => p.screenshot({ path: path.join(OUT, name + '.jpg'), type: 'jpeg', quality: 70, fullPage: full });
const HUMAN_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const TABS = ['overview', 'profile', 'team', 'services', 'photos', 'reviews', 'analytics', 'ai', 'settings', 'account'];

async function newContext(browser, kind) {
  const opts = kind === 'phone' ? { ...devices['iPhone 15 Pro'] } : { viewport: { width: 1440, height: 900 } };
  const ctx = await browser.newContext(opts);
  const p = await ctx.newPage();
  await p.goto(SHARE, { waitUntil: 'domcontentloaded' });
  return { ctx, p };
}
async function login(p, who, next = '') {
  await p.goto(BASE + '/login' + (next ? '?next=' + encodeURIComponent(next) : ''), { waitUntil: 'domcontentloaded' });
  await p.fill('#account_email', A[who].email);
  await p.fill('#password', A[who].pw);
  await Promise.all([p.waitForNavigation({ waitUntil: 'domcontentloaded' }), p.click('form[action="/login"] button[type="submit"]')]);
  return new URL(p.url());
}
async function logout(p) {
  if (await p.locator('form[action="/logout"]').count()) {
    await Promise.all([p.waitForNavigation({ waitUntil: 'domcontentloaded' }).catch(() => {}), p.evaluate(() => document.querySelector('form[action="/logout"]').submit())]);
  }
  const still = (await p.context().cookies()).some((c) => c.name === 'gobookr_session' && c.value);
  if (still) throw new Error('sign-out did not finish');
}

async function ownerSweep(browser, kind) {
  const { ctx, p } = await newContext(browser, kind);
  const errors = []; p.on('pageerror', (e) => errors.push(String(e))); p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

  // Direct login lands on My Business.
  await p.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await shot(p, `login-${kind}`, false);
  const landed = await login(p, 'owner2');
  check(`[${kind}] owner signs in → My Business`, landed.pathname === '/dashboard/shop' && !landed.search, landed.href);
  check(`[${kind}] My Business overview shows the business`, await p.locator('.tb-hero h1').count() === 1, await p.locator('h1').first().innerText().catch(() => ''));
  await shot(p, `overview-${kind}`);

  const shop = Number(new URL(p.url()).searchParams.get('shop')) || Number(await p.locator('input[name="shop"]').first().getAttribute('value').catch(() => 0)) || 0;
  // Every section of the business that is shown, phone and desktop.
  const shopId = 3; // the published test business, with recorded test visits
  for (const tab of TABS) {
    const res = await p.goto(`${BASE}/dashboard/shop?shop=${shopId}${tab === 'overview' ? '' : '&tab=' + tab}`, { waitUntil: 'networkidle' });
    const text = await p.locator('main').innerText();
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    check(`[${kind}] ${tab} loads`, res.status() === 200, `status ${res.status()}`);
    check(`[${kind}] ${tab} has no broken values`, !/undefined|NaN|\[object Object\]/.test(text), text.match(/.{0,50}(undefined|NaN|\[object Object\]).{0,50}/)?.[0]);
    check(`[${kind}] ${tab} no sideways scrolling`, overflow <= 1, `${overflow}px`);
    check(`[${kind}] ${tab} marks one nav item`, (await p.locator('.ta-sidebar [aria-current="page"]').count()) === 1);
    await shot(p, `${tab}-${kind}`);
  }
  check(`[${kind}] no browser errors`, errors.length === 0, errors.slice(0, 3).join(' | '));

  // Every sidebar link works.
  const hrefs = await p.locator('.ta-sidebar a[href^="/dashboard"]').evaluateAll((as) => [...new Set(as.map((a) => a.getAttribute('href')))]);
  for (const href of hrefs) { const r = await ctx.request.get(BASE + href); check(`[${kind}] sidebar ${href}`, r.status() === 200, `status ${r.status()}`); }

  // Switch businesses: the switcher lists exactly the two the owner has and keeps the section.
  await p.goto(`${BASE}/dashboard/shop?shop=3&tab=team`, { waitUntil: 'domcontentloaded' });
  if (kind === 'phone') { /* switcher is in the top bar on phones too */ }
  await p.click('.tb-switch > summary');
  await p.waitForTimeout(200);
  const listed = await p.locator('.tb-switch-list a').allInnerTexts();
  check(`[${kind}] switcher lists only this owner's businesses`, listed.length === 2 && listed.some((t) => /Preview QA Barbers/.test(t)) && listed.some((t) => /Studio Littleton/.test(t)) && !listed.some((t) => /Other Owner|Nails/.test(t)), listed.join(' | '));
  await shot(p, `switcher-${kind}`, false);
  await Promise.all([p.waitForNavigation({ waitUntil: 'domcontentloaded' }), p.locator('.tb-switch-list a', { hasText: 'Studio Littleton' }).click()]);
  check(`[${kind}] switching keeps the current section`, /shop=4&tab=team/.test(p.url()), p.url());
  check(`[${kind}] switched business is shown`, /Studio Littleton/.test(await p.locator('.tb-switch summary').innerText()));
  await shot(p, `switched-${kind}`);

  if (kind === 'phone') {
    await p.goto(`${BASE}/dashboard/shop?shop=3`, { waitUntil: 'domcontentloaded' });
    await p.click('[data-ta-open]'); await p.waitForTimeout(400);
    check('[phone] menu opens the drawer', (await p.locator('#ta-sidebar').boundingBox()).x >= 0);
    await p.locator('#ta-sidebar summary', { hasText: 'My Business Profile' }).click(); await p.waitForTimeout(200);
    await shot(p, 'drawer-phone', false);
    await Promise.all([p.waitForNavigation({ waitUntil: 'domcontentloaded' }), p.locator('#ta-sidebar a', { hasText: 'Photos & branding' }).click()]);
    check('[phone] drawer link opens the section', /tab=photos/.test(p.url()), p.url());
  }

  // Unauthorized: another owner's business, and a write aimed at it.
  for (const id of [5, 6]) {
    const r = await ctx.request.get(`${BASE}/dashboard/shop?shop=${id}`, { maxRedirects: 0 });
    const body = await r.text();
    check(`[${kind}] another owner's business #${id} is refused`, r.status() === 403 && !/Preview QA Nails|Other Owner Salon|Private notes/.test(body), `status ${r.status()}`);
  }
  await p.goto(`${BASE}/dashboard/shop?shop=3&tab=profile`, { waitUntil: 'domcontentloaded' });
  const csrf = await p.locator('input[name="_csrf"]').first().getAttribute('value');
  const hijack = await ctx.request.post(`${BASE}/dashboard/shop/profile`, { form: { _csrf: csrf, shop: '6', section: 'about', description: 'Changed by another owner', specialties: '' }, maxRedirects: 0 });
  check(`[${kind}] writing to another owner's business is refused`, hijack.status() === 403, `status ${hijack.status()}`);
  await p.goto(`${BASE}/dashboard/shop?shop=6`, { waitUntil: 'domcontentloaded' });
  await shot(p, `refused-${kind}`, false).catch(() => {});

  if (kind === 'desktop') {
    // A real save through the form still works and stays on the same business.
    await p.goto(`${BASE}/dashboard/shop?shop=3&tab=services`, { waitUntil: 'domcontentloaded' });
    const form = p.locator('form[action="/dashboard/shop/services"]').first();
    if (await form.count()) {
      await form.locator('input[name="name"]').fill('Preview QA test service');
      await Promise.all([p.waitForNavigation({ waitUntil: 'domcontentloaded' }), form.locator('button[type="submit"]').first().click()]);
      check('[desktop] adding a service still works', /shop=3/.test(p.url()) && /Preview QA test service/.test(await p.locator('main').innerText()), p.url());
    } else check('[desktop] services form present', false);
    // Menus
    await p.goto(`${BASE}/dashboard/shop?shop=3`, { waitUntil: 'domcontentloaded' });
    await p.click('.ta-notify summary'); await p.waitForTimeout(150); await shot(p, 'notifications-desktop', false);
    await p.click('.ta-account summary'); await p.waitForTimeout(150);
    const menu = await p.locator('.ta-account .ta-menu-panel').innerText();
    check('[desktop] owner account menu: no admin or pro links', !/Admin console|Pro dashboard/.test(menu) && /Customer dashboard/.test(menu), menu.replace(/\s+/g, ' '));
    await shot(p, 'account-menu-desktop', false);
    // Header Dashboard link on the marketplace goes to My Business.
    await p.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
    check('[desktop] marketplace Dashboard link → My Business', (await p.locator('a.gb-nav-dashboard').getAttribute('href')) === '/dashboard/shop');
  }

  // Returning to a specific page after sign-in.
  await logout(p);
  await p.goto(`${BASE}/dashboard/shop?shop=4&tab=services`, { waitUntil: 'domcontentloaded' });
  check(`[${kind}] signed-out visit goes to sign in`, new URL(p.url()).pathname === '/login', p.url());
  await p.fill('#account_email', A.owner2.email); await p.fill('#password', A.owner2.pw);
  await Promise.all([p.waitForNavigation({ waitUntil: 'domcontentloaded' }), p.click('form[action="/login"] button[type="submit"]')]);
  check(`[${kind}] sign-in returns to the requested page`, /\/dashboard\/shop\?shop=4&tab=services/.test(p.url()), p.url());
  await logout(p);
  const evil = await login(p, 'owner2', '//evil.example/x');
  check(`[${kind}] off-site return path is ignored`, evil.origin === BASE && evil.pathname === '/dashboard/shop', evil.href);
  await logout(p);
  await ctx.close();
}

async function otherAccounts(browser) {
  // Owner who is also a professional
  let { ctx, p } = await newContext(browser, 'desktop');
  let at = await login(p, 'ownerpro');
  check('[ownerpro] owner + professional lands on My Business', at.pathname === '/dashboard/shop', at.href);
  check('[ownerpro] sidebar offers the pro dashboard', await p.locator('.ta-sidebar a[href="/dashboard/pro"]').count() === 1);
  const pro = await ctx.request.get(BASE + '/dashboard/pro', { maxRedirects: 0 });
  check('[ownerpro] pro dashboard still opens', [200, 302].includes(pro.status()), `status ${pro.status()}`);
  check('[ownerpro] cannot open owner2\'s business', (await ctx.request.get(BASE + '/dashboard/shop?shop=3', { maxRedirects: 0 })).status() === 403);
  await shot(p, 'ownerpro-overview', false);
  await ctx.close();

  // Staff (team member): pro dashboard, no business console, self-removal still offered.
  ({ ctx, p } = await newContext(browser, 'desktop'));
  at = await login(p, 'staff');
  check('[staff] team member lands on the pro dashboard', at.pathname.startsWith('/dashboard/pro'), at.href);
  check('[staff] has no business console', (await ctx.request.get(BASE + '/dashboard/shop', { maxRedirects: 0 })).status() === 403);
  check('[staff] cannot open the business they work at', (await ctx.request.get(BASE + '/dashboard/shop?shop=3', { maxRedirects: 0 })).status() === 403);
  await p.goto(BASE + '/dashboard/pro/businesses', { waitUntil: 'domcontentloaded' });
  const wp = await p.locator('main, body').first().innerText();
  check('[staff] can still leave the business themselves', /Preview QA Barbers/.test(wp) && /Leave business/.test(wp), wp.slice(0, 200));
  await shot(p, 'staff-workplaces', false);
  await ctx.close();

  // Customer
  ({ ctx, p } = await newContext(browser, 'phone'));
  at = await login(p, 'customer');
  check('[customer] lands on the customer dashboard', at.pathname === '/dashboard/customer', at.href);
  check('[customer] has no business console', (await ctx.request.get(BASE + '/dashboard/shop', { maxRedirects: 0 })).status() === 403);
  await shot(p, 'customer-phone', false);
  await ctx.close();

  // Signed out
  ({ ctx, p } = await newContext(browser, 'desktop'));
  const r = await ctx.request.get(BASE + '/dashboard/shop?shop=3', { maxRedirects: 0 });
  check('[signed out] My Business → sign in', [301, 302, 303].includes(r.status()) && /\/login\?next=/.test(r.headers().location || ''), `${r.status()} ${r.headers().location}`);
  await ctx.close();
}

// Real test visits to the published preview page, so the analytics card has recorded data to show.
async function visits(browser) {
  for (let i = 0; i < 6; i++) {
    const ctx = await browser.newContext({ userAgent: HUMAN_UA, viewport: { width: 1280, height: 800 } });
    const p = await ctx.newPage();
    await p.goto(SHARE, { waitUntil: 'domcontentloaded' });
    await p.goto(BASE + '/shop/3', { waitUntil: 'domcontentloaded' });
    if (i < 2) {
      const book = p.locator('a[href*="/shop/3/book"], a[data-booking], a:has-text("Book")').first();
      if (await book.count()) { await Promise.all([p.waitForEvent('popup').catch(() => null), book.click({ modifiers: [] }).catch(() => {})]); }
    }
    await ctx.close();
  }
}

(async () => {
  const browser = await chromium.launch();
  try {
    if (process.env.VISITS === '1') await visits(browser);
    await ownerSweep(browser, 'desktop');
    await ownerSweep(browser, 'phone');
    await otherAccounts(browser);
  } catch (err) { check('run finished', false, err.stack); }
  await browser.close();
  const failed = results.filter((r) => !r).length;
  console.log(`\nRESULT ${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})();
