// Phase 4 (AI Business Assistant, preview demo mode) checks. Loaded by preview-mb2.js.
module.exports = async function phase4({ browser, session, pageCheck, check, shot, BASE }) {
  const { ctx, p, errors } = await session(browser, 'desktop', 'owner2');
  const before = await (await ctx.request.get(`${BASE}/shop/3`)).text();
  let text = await pageCheck(p, 'desktop', '/dashboard/shop?shop=3&tab=ai', 'p4-ai-empty-desktop');
  check('[desktop] preview mode is labelled as sample output', /Preview mode/.test(text) && /not real AI output/.test(text));

  // Description draft: creating it changes nothing; applying it is the owner's choice.
  await Promise.all([p.waitForNavigation(), p.locator('form.tb-ai-run:has(input[value="description"]) button').click()]);
  check('[desktop] description draft created', /Draft ready/.test(await p.locator('body').innerText()));
  const after = await (await ctx.request.get(`${BASE}/shop/3`)).text();
  const desc = (h) => (h.match(/<p class="sp-about[^"]*">([\s\S]*?)<\/p>/) || [])[1] || '';
  check('[desktop] creating a draft leaves the public page unchanged', desc(before) === desc(after));
  await shot(p, 'p4-ai-draft-desktop');

  await p.waitForTimeout(16000); // cooldown, then reload so the buttons are enabled again
  await p.goto(BASE + '/dashboard/shop?shop=3&tab=ai', { waitUntil: 'domcontentloaded' });
  await p.fill('form.tb-ai-run:has(input[value="captions"]) input[name="topic"]', 'New Saturday hours');
  await Promise.all([p.waitForNavigation(), p.locator('form.tb-ai-run:has(input[value="captions"]) button').click()]);
  const cap = await p.locator('.tb-ai-copy textarea').first().inputValue().catch(() => '');
  check('[desktop] captions draft shows the public page link', /\/shop\/3\b/.test(cap) && !/\{\{LINK\}\}/.test(cap), cap);
  await shot(p, 'p4-ai-captions-desktop');

  // Apply an edited description.
  const form = p.locator('form[action$="/apply"]').first();
  const marker = `Owner-approved preview description ${Date.now()}.`;
  await form.locator('textarea[name="description"]').fill(marker);
  await Promise.all([p.waitForNavigation(), form.locator('button[type="submit"]').first().click()]);
  check('[desktop] apply confirms', /Description updated/.test(await p.locator('body').innerText()));
  const pub = await (await ctx.request.get(`${BASE}/shop/3`)).text();
  check('[desktop] applied description is on the public page', pub.includes(marker));
  check('[desktop] no browser errors', errors.length === 0, errors.join(' | '));
  await ctx.close();

  const ph = await session(browser, 'phone', 'owner2');
  await pageCheck(ph.p, 'phone', '/dashboard/shop?shop=3&tab=ai', 'p4-ai-phone');
  await ph.ctx.close();

  const o = await session(browser, 'desktop', 'other');
  check('[other owner] cannot open shop 3 AI Assistant', (await o.ctx.request.get(`${BASE}/dashboard/shop?shop=3&tab=ai`, { maxRedirects: 0 })).status() === 403);
  const csrf = await o.p.locator('input[name="_csrf"]').first().getAttribute('value').catch(() => '');
  const r = await o.ctx.request.post(`${BASE}/dashboard/shop/ai/run`, { form: { _csrf: csrf || '', shop: '3', kind: 'description' }, maxRedirects: 0 });
  check('[other owner] cannot run the assistant for shop 3', r.status() === 403, `status ${r.status()}`);
  await o.ctx.close();
};
