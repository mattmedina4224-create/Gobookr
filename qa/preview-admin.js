// Admin console review run against the feat/admin-dashboard Vercel preview (preview database only).
// Env: PREVIEW_SHARE_URL, ADMIN_SESSION, NONADMIN_SESSION, OUT (screenshot folder).
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const SHARE = process.env.PREVIEW_SHARE_URL; const BASE = new URL(SHARE).origin; const HOST = new URL(SHARE).hostname;
const OUT = process.env.OUT || '/tmp/shots'; fs.mkdirSync(OUT, { recursive: true });
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + String(detail).slice(0, 300) : ''}`); };
const shot = (p, name, full = true) => p.screenshot({ path: path.join(OUT, name + '.jpg'), type: 'jpeg', quality: 70, fullPage: full });

const PAGES = [
  ['/admin', 'overview'], ['/admin/professionals', 'professionals'], ['/admin/new-pros', 'new-pros'], ['/admin/licenses', 'licenses'],
  ['/admin/businesses', 'businesses'], ['/admin/outreach', 'outreach'], ['/admin/profile-claims', 'profile-claims'], ['/admin/shop-claims', 'shop-claims'],
  ['/admin/reports', 'reports'], ['/admin/subscriptions', 'subscriptions'], ['/admin/analytics', 'analytics'], ['/admin/ai', 'ai'],
  ['/admin/imports', 'imports'], ['/admin/shop-expansion', 'expansion'], ['/admin/imports/duplicates', 'duplicates'], ['/admin/settings', 'settings'],
  ['/admin/search?q=barber', 'search'],
];

async function context(browser, viewport, token) {
  const ctx = await browser.newContext(viewport);
  const p = await ctx.newPage();
  await p.goto(SHARE, { waitUntil: 'domcontentloaded' });
  if (token) await ctx.addCookies([{ name: 'gobookr_session', value: token, domain: HOST, path: '/', httpOnly: true, secure: true, sameSite: 'Lax' }]);
  return { ctx, p };
}

async function sweep(browser, viewport, label) {
  const { ctx, p } = await context(browser, viewport, process.env.ADMIN_SESSION);
  const errors = []; p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); }); p.on('pageerror', (e) => errors.push(String(e)));
  for (const [url, name] of PAGES) {
    const res = await p.goto(BASE + url, { waitUntil: 'networkidle' });
    const body = await p.locator('main').innerText().catch(() => '');
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    check(`[${label}] ${url} loads`, res.status() === 200 && /\S/.test(body), `status ${res.status()}`);
    check(`[${label}] ${url} has no broken values`, !/undefined|NaN|\[object Object\]/.test(body), body.match(/.{0,60}(undefined|NaN|\[object Object\]).{0,60}/)?.[0]);
    check(`[${label}] ${url} no sideways scrolling`, overflow <= 1, `overflow ${overflow}px`);
    check(`[${label}] ${url} marks its sidebar item`, (await p.locator('.ta-sidebar [aria-current="page"]').count()) === (name === 'search' ? 0 : 1));
    await shot(p, `${name}-${label}`);
  }
  check(`[${label}] no browser errors`, errors.length === 0, errors.slice(0, 3).join(' | '));

  // Every sidebar link, clicked from the overview.
  await p.goto(BASE + '/admin', { waitUntil: 'domcontentloaded' });
  const hrefs = await p.locator('.ta-sidebar a[href^="/admin"]').evaluateAll((as) => [...new Set(as.map((a) => a.getAttribute('href')))]);
  check(`[${label}] sidebar has every section`, hrefs.length >= 16, hrefs.join(' '));
  for (const href of hrefs) {
    const r = await ctx.request.get(BASE + href);
    check(`[${label}] sidebar link ${href}`, r.status() === 200, `status ${r.status()}`);
  }
  // Every KPI card link and in-page link under /admin
  const cardLinks = await p.locator('main a[href^="/admin"]').evaluateAll((as) => [...new Set(as.map((a) => a.getAttribute('href')))]);
  for (const href of cardLinks) {
    const r = await ctx.request.get(BASE + href);
    check(`[${label}] overview link ${href}`, r.status() === 200, `status ${r.status()}`);
  }

  if (label === 'phone') {
    await p.goto(BASE + '/admin', { waitUntil: 'domcontentloaded' });
    check('[phone] sidebar hidden until opened', !(await p.locator('#ta-sidebar').isVisible()) || (await p.locator('#ta-sidebar').boundingBox()).x < -10);
    await p.click('[data-ta-open]'); await p.waitForTimeout(400);
    check('[phone] menu button opens the drawer', (await p.locator('#ta-sidebar').boundingBox()).x >= 0);
    await p.locator('#ta-sidebar summary', { hasText: 'Claims' }).click(); await p.waitForTimeout(200);
    await shot(p, 'drawer-phone', false);
    await p.locator('#ta-sidebar a', { hasText: 'Business claims' }).click(); await p.waitForLoadState('domcontentloaded');
    check('[phone] drawer link navigates', p.url().endsWith('/admin/shop-claims'), p.url());
  } else {
    await p.goto(BASE + '/admin', { waitUntil: 'domcontentloaded' });
    await p.click('.ta-notify summary'); await p.waitForTimeout(150);
    check('[desktop] notifications open', await p.locator('.ta-notify .ta-menu-panel').isVisible());
    await shot(p, 'notifications-desktop', false);
    await p.click('.ta-account summary'); await p.waitForTimeout(150);
    check('[desktop] opening the account menu closes notifications', (await p.locator('.ta-account .ta-menu-panel').isVisible()) && !(await p.locator('.ta-notify .ta-menu-panel').isVisible()));
    check('[desktop] account menu has sign out', (await p.locator('.ta-account form[action="/logout"] input[name="_csrf"]').count()) === 1);
    await shot(p, 'account-menu-desktop', false);
    await p.keyboard.press('Escape');
    await p.keyboard.press('/');
    check('[desktop] "/" focuses search', await p.evaluate(() => document.activeElement?.id === 'ta-q'));
    await p.keyboard.type('#1'); await Promise.all([p.waitForNavigation(), p.keyboard.press('Enter')]);
    check('[desktop] search by ID', /\/admin\/search\?q=%231/.test(p.url()), p.url());
    await p.goto(BASE + '/admin/professionals?claim=unclaimed&booking=missing', { waitUntil: 'domcontentloaded' });
    check('[desktop] professional filters keep their values', (await p.inputValue('select[name="claim"]')) === 'unclaimed' && (await p.inputValue('select[name="booking"]')) === 'missing');
    await p.goto(BASE + '/admin/subscriptions?state=trialing', { waitUntil: 'domcontentloaded' });
    check('[desktop] subscription tab is selected', (await p.locator('.ta-tab.is-active').innerText()).startsWith('Free trial'));
  }
  await ctx.close();
}

async function permissions(browser) {
  const { ctx, p } = await context(browser, { viewport: { width: 1280, height: 800 } }, process.env.NONADMIN_SESSION);
  for (const [url] of PAGES) {
    const r = await ctx.request.get(BASE + url, { maxRedirects: 0 });
    check(`[signed-in customer] ${url} refused`, r.status() === 403, `status ${r.status()}`);
  }
  for (const action of ['/admin/shop-claims/1/approve', '/admin/profile-claims/1/approve', '/admin/licenses/1/verify', '/admin/outreach/1/status']) {
    const r = await ctx.request.post(BASE + action, { form: { _csrf: 'x' }, maxRedirects: 0 });
    check(`[signed-in customer] POST ${action} refused`, [403, 302, 303].includes(r.status()) && r.status() !== 200, `status ${r.status()}`);
  }
  await p.goto(BASE + '/admin', { waitUntil: 'domcontentloaded' });
  await shot(p, 'refused-customer', false);
  await ctx.close();
  const anon = await context(browser, { viewport: { width: 1280, height: 800 } }, null);
  for (const [url] of PAGES.slice(0, 6)) {
    const r = await anon.ctx.request.get(BASE + url, { maxRedirects: 0 });
    check(`[signed out] ${url} → sign in`, [302, 303].includes(r.status()) && /\/login/.test(r.headers().location || ''), `status ${r.status()} ${r.headers().location || ''}`);
  }
  await anon.ctx.close();
}

(async () => {
  const browser = await chromium.launch();
  try {
    await sweep(browser, { viewport: { width: 1440, height: 900 } }, 'desktop');
    await sweep(browser, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, 'phone');
    await permissions(browser);
  } catch (err) { check('run finished', false, err.stack); }
  await browser.close();
  const failed = results.filter((r) => !r).length;
  console.log(`\nRESULT ${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})();
