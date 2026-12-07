// Phase 3 (Analytics) preview checks. Loaded by preview-mb2.js.
const HUMAN_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
module.exports = async function phase3({ browser, session, pageCheck, check, shot, BASE }) {
  // A visitor opens the business page, then a team member's profile from it, then that member's Book button.
  const share = process.env.PREVIEW_SHARE_URL;
  for (let i = 0; i < 2; i++) {
    const ctx = await browser.newContext({ userAgent: HUMAN_UA, viewport: { width: 1280, height: 800 } });
    const p = await ctx.newPage();
    await p.goto(share, { waitUntil: 'domcontentloaded' });
    await p.goto(BASE + '/shop/3', { waitUntil: 'domcontentloaded' });
    const member = p.locator('a.sp-member-main').first();
    const href = await member.getAttribute('href').catch(() => '');
    check('[visitor] team link on the business page carries the source tag', /\?source=shop-3$/.test(href || ''), href);
    if (href) await p.goto(BASE + href, { waitUntil: 'domcontentloaded' });
    if (i === 0) {
      const book = p.locator('a[href^="/book/"]').first();
      const bh = await book.getAttribute('href').catch(() => '');
      check('[visitor] booking link keeps the source', /source=shop-3/.test(bh || ''), bh);
      if (bh) await ctx.request.get(BASE + bh, { maxRedirects: 0, headers: { 'user-agent': HUMAN_UA } });
    }
    await ctx.close();
  }

  for (const kind of ['desktop', 'phone']) {
    const { ctx, p, errors } = await session(browser, kind, 'owner2');
    for (const range of [7, 30, 90]) {
      const text = await pageCheck(p, kind, `/dashboard/shop?shop=3&tab=analytics&range=${range}`, range === 30 || kind === 'desktop' ? `p3-analytics-${range}-${kind}` : null);
      check(`[${kind}] ${range}-day view selected`, (await p.locator('.tb-range .is-active').innerText()).includes(String(range)));
      if (range === 7) {
        check(`[${kind}] team visits from the business page are counted`, /Team profile visits from your page\s*\n?\s*[1-9]/.test(text), text.slice(0, 400).replace(/\n/g, ' | '));
        check(`[${kind}] no appointment or revenue claims`, /not confirmed appointments/.test(text) && /Tovara never sees what customers pay you/.test(text));
      }
    }
    check(`[${kind}] no browser errors`, errors.length === 0, errors.join(' | '));
    await ctx.close();
  }
  const { ctx } = await session(browser, 'desktop', 'other');
  check('[other owner] cannot open shop 3 analytics', (await ctx.request.get(`${BASE}/dashboard/shop?shop=3&tab=analytics`, { maxRedirects: 0 })).status() === 403);
  await ctx.close();
};
