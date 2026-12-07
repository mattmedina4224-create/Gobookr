// Release-candidate checks (phase 5): AI stays off, subscriptions/billing pages, claims, admin permissions.
// Env: ADMIN_SESSION, NONADMIN_SESSION (preview-only sessions), plus preview-mb2.js's env.
module.exports = async function release({ browser, session, pageCheck, check, shot, BASE }) {
  const HOST = new URL(BASE).hostname;
  const withToken = async (token) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.addCookies([{ name: 'gobookr_session', value: token, domain: HOST, path: '/', httpOnly: true, secure: true, sameSite: 'Lax' }]);
    return ctx;
  };

  // AI stays off without a key (as in production).
  {
    const { ctx, p } = await session(browser, 'desktop', 'owner2');
    const text = await pageCheck(p, 'owner', '/dashboard/shop?shop=3&tab=ai', 'rel-ai-off-business');
    check('[owner] business AI Assistant says it is not switched on', /isn’t switched on yet/.test(text));
    check('[owner] no AI request forms when off', (await p.locator('form[action="/dashboard/shop/ai/run"]').count()) === 0);
    const csrf = await p.locator('input[name="_csrf"]').first().getAttribute('value');
    const r = await ctx.request.post(`${BASE}/dashboard/shop/ai/run`, { form: { _csrf: csrf, shop: '3', kind: 'description' }, maxRedirects: 0 });
    check('[owner] posting an AI request is refused while off', r.status() === 302 && /error=/.test(r.headers().location || ''), `${r.status()} ${r.headers().location}`);
    await ctx.close();
  }
  {
    const { ctx, p } = await session(browser, 'desktop', 'staff');
    const text = await pageCheck(p, 'pro', '/dashboard/pro/ai', 'rel-ai-off-pro');
    check('[pro] AI profile builder says suggestions are not switched on', /aren’t switched on yet/.test(text));
    // Subscription page for a professional.
    const bill = await pageCheck(p, 'pro', '/dashboard/pro/billing', 'rel-billing-pro');
    check('[pro] billing page shows the $20/month plan', /\$20/.test(bill), bill.slice(0, 200));
    check('[pro] billing page did not leave Tovara', new URL(p.url()).hostname === HOST, p.url());
    await ctx.close();
  }

  // Claims (signed out): business and professional claim entry points still lead to sign-in.
  {
    const { ctx, p } = await session(browser, 'desktop', null);
    await p.goto(BASE + '/shop/1', { waitUntil: 'domcontentloaded' });
    check('[visitor] unclaimed business page offers a claim', (await p.locator('a[href="/shop/1/claim"]').count()) > 0);
    await p.goto(BASE + '/shop/1/claim', { waitUntil: 'domcontentloaded' });
    check('[visitor] business claim asks to sign in', /\/login|\/signup/.test(p.url()) || /sign in|log in|create an account/i.test(await p.locator('main').innerText()), p.url());
    await p.goto(BASE + '/pro/521', { waitUntil: 'domcontentloaded' });
    check('[visitor] unclaimed professional page offers a claim', (await p.locator('a[href="/pro/521/claim"]').count()) > 0);
    await p.goto(BASE + '/pro/521/claim', { waitUntil: 'domcontentloaded' });
    check('[visitor] professional claim asks to sign in', /\/login|\/signup|\/become-pro/.test(p.url()) || /sign in|log in|create an account/i.test(await p.locator('main').innerText()), p.url());
    const jobs = await ctx.request.get(`${BASE}/jobs`);
    check('[visitor] public jobs board loads', jobs.status() === 200);
    await ctx.close();
  }
  {
    const { ctx, p } = await session(browser, 'desktop', 'customer');
    const res = await p.goto(BASE + '/shop/1/claim', { waitUntil: 'domcontentloaded' });
    check('[customer] business claim form opens (not submitted)', res.status() === 200 && (await p.locator('form').count()) > 0, `${res.status()} ${p.url()}`);
    await shot(p, 'rel-claim-business');
    await ctx.close();
  }

  // Admin permissions.
  {
    const ctx = await withToken(process.env.ADMIN_SESSION); const p = await ctx.newPage();
    await p.goto(process.env.PREVIEW_SHARE_URL, { waitUntil: 'domcontentloaded' });
    for (const url of ['/admin', '/admin/professionals']) {
      const res = await p.goto(BASE + url, { waitUntil: 'domcontentloaded' });
      check(`[admin] ${url} opens`, res.status() === 200 && !/administrator access required/.test(await p.content()), `${res.status()}`);
    }
    await shot(p, 'rel-admin');
    await ctx.close();
  }
  for (const [label, make] of [['customer', () => withToken(process.env.NONADMIN_SESSION)], ['business owner', async () => (await session(browser, 'desktop', 'owner2')).ctx]]) {
    const ctx = await make(); const p = ctx.pages()[0] || await ctx.newPage();
    if (!ctx.pages().length || p.url() === 'about:blank') await p.goto(process.env.PREVIEW_SHARE_URL, { waitUntil: 'domcontentloaded' });
    const r = await ctx.request.get(`${BASE}/admin`, { maxRedirects: 0 });
    check(`[${label}] cannot open the admin console`, r.status() === 403 || (r.status() === 302 && !/^\/admin/.test(r.headers().location || '')), `${r.status()} ${r.headers().location || ''}`);
    await ctx.close();
  }
};
