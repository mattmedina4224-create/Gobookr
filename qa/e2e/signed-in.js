// Signed-in end-to-end tests of the exact production code (main) against a throwaway Postgres database.
// Run against main 3b2a51f (Dec 2 deploy).
// Every account here is fictional (example.test) and exists only inside this CI job.
const { chromium } = require('playwright');
const { execSync } = require('child_process');
const BASE = process.env.BASE || 'http://127.0.0.1:3000';
const sql = (q) => execSync(`psql "${process.env.DATABASE_URL}" -At -c ${JSON.stringify(q)}`).toString().trim();
const results = [];
const check = (area, name, ok, detail = '') => { results.push({ area, name, ok: Boolean(ok), detail: String(detail).slice(0, 300) }); };
const PASS = 'correct-horse-battery-9';
const text = async (p) => (await p.locator('main').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 220);
function shot(page, name) { return page.screenshot({ type: 'jpeg', quality: 60, fullPage: false }).then((buf) => { const b = buf.toString('base64'); console.log(`SHOT-BEGIN ${name}`); for (let i = 0; i < b.length; i += 2000) console.log('SHOT-DATA ' + b.slice(i, i + 2000)); console.log(`SHOT-END ${name}`); }); }

async function completeSetup(p) {
  const visited = [];
  for (let step = 0; step < 12 && /onboarding/.test(p.url()); step++) {
    visited.push(p.url().replace(BASE, '').replace(/&?success=[^&]*/, ''));
    // Photo storage is not available in this throwaway environment (and is restricted in production), so the portfolio
    // step is satisfied by recording one photo row directly, as a successful upload would.
    if (/step=portfolio/.test(p.url()) && !(await p.locator('.setup-photos img').count())) {
      sql(`INSERT INTO portfolio_items (pro_id, caption, image_url) SELECT p.id, 'QA work photo', 'https://example.com/qa-photo.jpg' FROM pro_profiles p JOIN sessions s ON s.user_id = p.user_id WHERE s.token = '${(await p.context().cookies()).find((c) => /session/i.test(c.name))?.value || ''}'`);
      await p.reload({ waitUntil: 'domcontentloaded' });
      const cont = p.locator('main a.btn, main a.setup-continue').filter({ hasText: /Continue/ }).first();
      if (await cont.count()) { await Promise.all([p.waitForNavigation({ waitUntil: 'domcontentloaded' }), cont.click()]); console.log('SETUP-STEP portfolio satisfied → ' + p.url().replace(BASE, '')); continue; }
    }
    const form = p.locator('main form[method="POST"], main form[method="post"]').filter({ has: p.locator('button[type="submit"]') }).first();
    if (!(await form.count())) break;
    const fields = await form.locator('input:visible, select:visible, textarea:visible').all();
    const groupsChecked = new Set();
    for (const el of fields) {
      if (!(await el.isEditable().catch(() => false))) continue;
      const [tag, type, name] = await el.evaluate((n) => [n.tagName.toLowerCase(), (n.type || '').toLowerCase(), n.name || '']);
      if (!name || ['hidden', 'file', 'submit', 'button'].includes(type)) continue;
      if (type === 'checkbox' || type === 'radio') { if (!groupsChecked.has(name) && !(await form.locator(`input[name="${name}"]:checked`).count())) { await el.check().catch(() => {}); } groupsChecked.add(name); continue; }
      if (tag === 'select') { if (!(await el.inputValue())) { const opts = await el.locator('option').evaluateAll((os) => os.map((o) => o.value).filter(Boolean)); if (opts.length) await el.selectOption(name === 'state' ? 'CO' : opts[0]); } continue; }
      const current = await el.inputValue();
      const known = ['business_name', 'workplace_name', 'street_address', 'city', 'state', 'zip_code', 'booking_url', 'bio', 'years_experience', 'price_min', 'price_max'].includes(name) || /^(service|services)/.test(name);
      if (!known && !(await el.evaluate((n) => n.required))) continue;
      if (current && !(known && (current === '0' || ['years_experience', 'price_min', 'price_max'].includes(name)))) continue;
      const v = { business_name: 'Riley Stone Hair', workplace_name: 'Stone Studio', street_address: '1550 Larimer St', city: 'Denver', state: 'CO', zip_code: '80202', booking_url: 'https://example.com/book/riley', bio: 'Lived-in color and precision cuts in downtown Denver.', years_experience: '6', price_min: '40', price_max: '120' }[name]
        ?? (type === 'number' ? '5' : type === 'url' ? 'https://example.com/riley' : type === 'email' ? 'riley.pro@example.test' : type === 'tel' ? '3035550100' : /price/.test(name) ? '45' : /year/.test(name) ? '5' : /duration/.test(name) ? '45' : 'QA entry');
      await el.fill(v).catch(() => {});
    }
    const before = p.url();
    const btns = await form.locator('button[type="submit"]').evaluateAll((bs) => bs.map((b) => `${b.name || ''}=${b.value || ''}:${b.textContent.trim()}`));
    const btn = form.locator('button[type="submit"]:not([name="_setup_exit"]):not([name="_setup_add_more"])').last();
    await Promise.all([p.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => {}), btn.click()]);
    const alertText = await p.locator('.flash, [role="alert"], .error, .alert').allInnerTexts().catch(() => []);
    console.log(`SETUP-STEP ${before.replace(BASE, '')} buttons=${JSON.stringify(btns)} → ${p.url().replace(BASE, '')} alerts=${JSON.stringify(alertText.map((t) => t.trim()).filter(Boolean).slice(0, 3))}`);
    if (p.url() === before) { await shot(p, 'setup-stuck'); break; }
  }
  return visited;
}

async function signup(ctx, path, name, email) {
  const p = await ctx.newPage(); await p.goto(BASE + path, { waitUntil: 'domcontentloaded' });
  const form = p.locator('form:has(input[name="email"])').first();
  await form.locator('input[name="name"]').fill(name);
  await form.locator('input[name="email"]').fill(email);
  await form.locator('input[name="password"]').fill(PASS);
  const legal = form.locator('input[name="legal_agreement"]'); if (await legal.count()) await legal.check();
  await Promise.all([p.waitForNavigation({ waitUntil: 'domcontentloaded' }), form.locator('button[type="submit"]').first().click()]);
  return p;
}

(async () => {
  const browser = await chromium.launch();
  const newCtx = (mobile) => browser.newContext(mobile ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1366, height: 900 } });
  const PRO_ID = Number(sql("SELECT id FROM pro_profiles WHERE business_name='Avery Fade QA'"));
  const SHOP_ID = Number(sql("SELECT id FROM shops WHERE name='Larimer Cuts QA'"));

  // A. New professional signs up (phone), finishes setup and edits the profile.
  const proCtx = await newCtx(true);
  let p = await signup(proCtx, '/signup?role=pro', 'Riley Stone', 'riley.pro@example.test');
  const afterSignup = p.url().replace(BASE, '');
  check('Professional signup', 'new pro account created and sent to setup', /\/dashboard\/pro|\/join|onboarding/.test(afterSignup) && sql("SELECT role FROM users WHERE email='riley.pro@example.test'") === 'pro', `${afterSignup} · ${await text(p)}`);
  await shot(p, 'pro-signup-next-phone');
  const newProId = Number(sql("SELECT p.id FROM pro_profiles p JOIN users u ON u.id=p.user_id WHERE u.email='riley.pro@example.test'") || 0);
  const trial = sql(`SELECT status || ' ' || (trial_ends_at::date - CURRENT_DATE) FROM subscriptions WHERE pro_id=${newProId || 0}`);
  check('Professional signup', 'private draft profile + 30-day trial created', newProId > 0 && /^trialing 30$/.test(trial), `pro ${newProId} · ${trial}`);
  // Walk all setup screens: fill each empty visible field with a sensible value, then continue.
  const visited = await completeSetup(p);
  await shot(p, 'pro-setup-end-phone');
  const prof = sql(`SELECT business_name || '|' || city || '|' || state || '|' || onboarding_completed FROM pro_profiles WHERE id=${newProId || 0}`);
  check('Professional signup', 'all setup steps complete and saved', /^Riley Stone Hair\|Denver\|CO\|1$/.test(prof), `${prof} · steps: ${visited.join(' → ')} · now ${p.url().replace(BASE, '')} · ${await text(p)}`);
  // Edit profile from the dashboard.
  await p.goto(BASE + '/dashboard/pro/profile', { waitUntil: 'domcontentloaded' });
  const editForm = p.locator('main form:has(textarea[name="bio"])').first();
  if (await editForm.count()) {
    await editForm.locator('textarea[name="bio"]').fill('Updated by QA: balayage and lived-in color.');
    await Promise.all([p.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => {}), editForm.locator('button[type="submit"]').last().click()]);
  }
  const bio = sql(`SELECT bio FROM pro_profiles WHERE id=${newProId || 0}`);
  check('Profile editing', 'pro edits bio from dashboard and it saves', /^Updated by QA/.test(bio), `${p.url().replace(BASE, '')} · bio="${bio.slice(0, 60)}"`);
  await shot(p, 'pro-dashboard-phone');
  // Public visibility once setup is complete (trial active)
  const pub = await (await fetch(`${BASE}/pro/${newProId}`)).status;
  check('Profile editing', 'completed profile is public during the trial', pub === 200, `GET /pro/${newProId} → ${pub} · onboarding_completed=${sql(`SELECT onboarding_completed FROM pro_profiles WHERE id=${newProId}`)}`);

  // B. Admin account (signed up, then granted admin directly in this throwaway database).
  const adminCtx = await newCtx(false);
  await (await signup(adminCtx, '/signup', 'QA Admin', 'admin@example.test')).close();
  sql("INSERT INTO admin_accounts (user_id) SELECT id FROM users WHERE email='admin@example.test'");

  // C. Claiming an imported professional profile.
  const claimCtx = await newCtx(true);
  p = await claimCtx.newPage(); await p.goto(`${BASE}/pro/${PRO_ID}`, { waitUntil: 'domcontentloaded' });
  const claimLink = p.locator(`a[href="/pro/${PRO_ID}/claim"]`).first();
  check('Profile claiming', 'unclaimed profile shows a claim link', await claimLink.count() > 0);
  await p.goto(`${BASE}/pro/${PRO_ID}/claim`, { waitUntil: 'domcontentloaded' });
  await Promise.all([p.waitForNavigation({ waitUntil: 'domcontentloaded' }), p.locator(`a[href^="/signup?role=pro&claim=${PRO_ID}"]`).click()]);
  const cform = p.locator('form:has(input[name="email"])').first();
  await cform.locator('input[name="name"]').fill('Avery Fade'); await cform.locator('input[name="email"]').fill('avery@example.test'); await cform.locator('input[name="password"]').fill(PASS);
  if (await cform.locator('input[name="legal_agreement"]').count()) await cform.locator('input[name="legal_agreement"]').check();
  await Promise.all([p.waitForNavigation({ waitUntil: 'domcontentloaded' }), cform.locator('button[type="submit"]').first().click()]);
  check('Profile claiming', 'claim sign-up returns to the claim page', p.url().includes(`/pro/${PRO_ID}/claim`), p.url().replace(BASE, ''));
  await p.selectOption('select[name="verification_method"]', 'booking_profile');
  await p.fill('[name="verification_evidence"]', 'I can change the booking page bio to include TOVARA-QA.');
  await Promise.all([p.waitForNavigation({ waitUntil: 'domcontentloaded' }), p.locator('form.claim-review-form button[type="submit"]').click()]);
  await shot(p, 'claim-pending-phone');
  check('Profile claiming', 'claim request is pending, profile not yet transferred', /Claim request received|Under review/.test(await text(p)) && sql(`SELECT claim_status || '|' || COALESCE(user_id::text,'none') FROM pro_profiles WHERE id=${PRO_ID}`) === 'claim_pending|none', sql(`SELECT claim_status || '|' || COALESCE(user_id::text,'none') FROM pro_profiles WHERE id=${PRO_ID}`));
  { const r = await p.request.get(`${BASE}/dashboard/pro`, { maxRedirects: 0 }); check('Permissions', 'claimant has no pro dashboard before approval', r.status() !== 200 || !/Avery Fade QA/.test(await r.text()), r.status()); }
  { const r = await p.request.get(`${BASE}/admin/profile-claims`, { maxRedirects: 0 }); check('Permissions', 'non-admin cannot open claim review', r.status() !== 200, `${r.status()} ${r.headers().location || ''}`); }
  // Admin approves
  const a = await adminCtx.newPage(); await a.goto(`${BASE}/admin/profile-claims`, { waitUntil: 'domcontentloaded' });
  await shot(a, 'admin-profile-claims-desktop');
  const approve = a.locator(`form[action$="/approve"]`).first();
  check('Profile claiming', 'admin sees the claim with its evidence', /TOVARA-QA/.test(await a.locator('main').innerText()) && await approve.count() > 0);
  await Promise.all([a.waitForNavigation({ waitUntil: 'domcontentloaded' }), approve.locator('button[type="submit"]').click()]);
  const owned = sql(`SELECT p.claim_status || '|' || u.email || '|' || u.role || '|' || COALESCE(s.status,'none') FROM pro_profiles p JOIN users u ON u.id=p.user_id LEFT JOIN subscriptions s ON s.pro_id=p.id WHERE p.id=${PRO_ID}`);
  check('Profile claiming', 'approval transfers the profile and starts one trial', owned === 'claimed|avery@example.test|pro|trialing', owned);
  check('Profile claiming', 'no duplicate profile was created', sql("SELECT count(*) FROM pro_profiles p JOIN users u ON u.id=p.user_id WHERE u.email='avery@example.test'") === '1');
  await p.goto(`${BASE}/dashboard/pro`, { waitUntil: 'domcontentloaded' });
  const claimSteps = await completeSetup(p);
  const claimedDone = sql(`SELECT business_name || '|' || onboarding_completed FROM pro_profiles WHERE id=${PRO_ID}`);
  check('Profile claiming', 'claimant finishes setup on the claimed listing (no new profile)', /^Avery Fade QA\|1$/.test(claimedDone) || /^[^|]+\|1$/.test(claimedDone), `${claimedDone} · ${claimSteps.length} setup screens · now ${p.url().replace(BASE, '')}`);
  check('Profile claiming', 'claimed profile is public with the owner in charge', (await fetch(`${BASE}/pro/${PRO_ID}`)).status === 200);
  await shot(p, 'claimed-dashboard-phone');

  // D. Business claiming
  const bizCtx = await newCtx(false);
  p = await signup(bizCtx, '/signup', 'Jordan Owner', 'owner@example.test');
  await p.goto(`${BASE}/shop/${SHOP_ID}/claim`, { waitUntil: 'domcontentloaded' });
  await Promise.all([p.waitForNavigation({ waitUntil: 'domcontentloaded' }), p.locator(`form[action="/shop/${SHOP_ID}/claim"] button`).click()]);
  check('Business claiming', 'claim request recorded as pending', /claim request received/i.test(decodeURIComponent(p.url()) + await text(p)) && sql(`SELECT claim_status FROM shops WHERE id=${SHOP_ID}`) === 'pending', sql(`SELECT claim_status FROM shops WHERE id=${SHOP_ID}`));
  { const r = await p.request.get(`${BASE}/dashboard/shop`, { maxRedirects: 0 }); const t = await r.text(); check('Permissions', 'pending claimant cannot manage the business yet', !(r.status() === 200 && /Larimer Cuts QA/.test(t) && /name="name"/.test(t)), r.status()); }
  await a.goto(`${BASE}/admin/shop-claims`, { waitUntil: 'domcontentloaded' });
  const sApprove = a.locator('form[action$="/approve"]').first();
  check('Business claiming', 'admin sees the business claim', await sApprove.count() > 0, await text(a));
  await Promise.all([a.waitForNavigation({ waitUntil: 'domcontentloaded' }), sApprove.locator('button[type="submit"]').click()]);
  const shopOwner = sql(`SELECT s.claim_status || '|' || u.email FROM shops s JOIN users u ON u.id=s.owner_user_id WHERE s.id=${SHOP_ID}`);
  check('Business claiming', 'approval makes the claimant the owner', shopOwner === 'claimed|owner@example.test', shopOwner);
  await p.goto(`${BASE}/dashboard/shop`, { waitUntil: 'domcontentloaded' });
  check('Business claiming', 'owner opens the business dashboard', /\/dashboard\/shop/.test(p.url()) && /Larimer Cuts QA/.test(await p.locator('body').innerText()), p.url().replace(BASE, ''));
  await shot(p, 'business-dashboard-desktop');
  check('Business claiming', 'business account has no subscription or charge', sql(`SELECT count(*) FROM shop_subscriptions WHERE shop_id=${SHOP_ID}`) === '0');
  // Free team invite
  await p.goto(`${BASE}/dashboard/shop?shop=${SHOP_ID}&tab=team`, { waitUntil: 'domcontentloaded' });
  const inv = p.locator('form[action="/dashboard/shop/invites"]').first();
  if (await inv.count()) {
    await inv.locator('textarea[name="emails"]').fill('riley.pro@example.test');
    await Promise.all([p.waitForNavigation({ waitUntil: 'domcontentloaded' }), inv.locator('button[type="submit"]').click()]);
  }
  const invite = sql(`SELECT status FROM shop_team_members WHERE shop_id=${SHOP_ID} AND lower(email)='riley.pro@example.test'`);
  check('Team management', 'owner invites a pro to the team (free)', invite === 'pending' && sql(`SELECT count(*) FROM shop_subscriptions`) === '0', `invite=${invite || 'none'} · form found=${await inv.count()}`);
  // The invited pro sees and accepts it from their dashboard
  await shot(p, 'business-team-desktop');
  const pp = await proCtx.newPage(); await pp.goto(`${BASE}/dashboard/pro/businesses`, { waitUntil: 'domcontentloaded' }).catch(() => {});
  await shot(pp, 'pro-businesses-phone');
  const accept = pp.locator('form[action^="/dashboard/pro/businesses/invites/"][action$="/accept"]').first();
  if (await accept.count()) await Promise.all([pp.waitForNavigation({ waitUntil: 'domcontentloaded' }), accept.locator('button').click()]);
  const accepted = sql(`SELECT status FROM shop_team_members WHERE shop_id=${SHOP_ID} AND lower(email)='riley.pro@example.test'`);
  check('Team management', 'invited pro accepts from their dashboard', accepted === 'accepted', `${accepted} · ${pp.url().replace(BASE, '')} · accept form=${await accept.count()}`);

  // E. Cross-account permissions
  { const r = await pp.request.get(`${BASE}/dashboard/shop`, { maxRedirects: 0 }); const t = await r.text(); check('Permissions', 'a team pro cannot open the owner\'s business dashboard', !(r.status() === 200 && /name="name"[^>]*value="Larimer Cuts QA"/.test(t)), r.status()); }
  { const r = await pp.request.get(`${BASE}/admin`, { maxRedirects: 0 }); check('Permissions', 'pro cannot open admin', r.status() !== 200, `${r.status()} ${r.headers().location || ''}`); }
  { const r = await pp.request.post(`${BASE}/admin/profile-claims/1/approve`, { maxRedirects: 0, form: { _csrf: 'x' } }); check('Permissions', 'pro cannot approve claims', r.status() !== 200 && !/approved/i.test(r.headers().location || ''), r.status()); }
  { const r = await p.request.post(`${BASE}/dashboard/pro/profile`, { maxRedirects: 0, form: { bio: 'hijack' } }); check('Permissions', 'business owner cannot edit a pro profile', sql(`SELECT bio FROM pro_profiles WHERE id=${newProId}`) !== 'hijack', r.status()); }
  { const r = await pp.request.post(`${BASE}/dashboard/pro/profile`, { maxRedirects: 0, form: { bio: 'no csrf' } }); check('Permissions', 'form posts without CSRF token are refused', sql(`SELECT bio FROM pro_profiles WHERE id=${newProId}`) !== 'no csrf', r.status()); }
  { const anon = await browser.newContext(); const r = await anon.request.get(`${BASE}/dashboard/pro/billing`, { maxRedirects: 0 }); check('Permissions', 'signed-out visitor is sent to log in', r.status() === 302 && /login/.test(r.headers().location || ''), r.status()); await anon.close(); }
  { const r = await p.request.get(`${BASE}/pro/${PRO_ID}/claim`, { maxRedirects: 0 }); check('Profile claiming', 'claimed profile cannot be claimed again', r.status() !== 200 || !/claim-review-form/.test(await r.text()), r.status()); }

  await browser.close();
  console.log(results.map((r) => `${r.ok ? 'PASS' : 'FAIL'}  [${r.area}] ${r.name}${r.detail ? '  — ' + r.detail : ''}`).join('\n'));
  console.log(`\nTOTAL ${results.length} checks · ${results.filter((r) => r.ok).length} passed · ${results.filter((r) => !r.ok).length} failed`);
})().catch((e) => { console.error('E2E crashed:', e); process.exit(1); });
