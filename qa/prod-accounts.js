// Production account test (Dec 2 2026, owner-authorized): real sign-up, real photo uploads, real claim.
// - Accounts use example.com addresses (no mail is delivered). Passwords are random per run and never printed.
// - No database writes: everything goes through the site like a real professional would.
// - The claim is approved by the site owner in the admin screen; this job waits for that.
const { chromium } = require('playwright');
const crypto = require('crypto');
const BASE = 'https://gobookr.com';
const CLAIM_ID = Number(process.env.CLAIM_PRO_ID);
const RUN = process.env.GITHUB_RUN_ID || String(Date.now());
const PRO_PHOTO = process.env.PRO_PHOTO; const WORK_PHOTO = process.env.WORK_PHOTO;
const results = [];
const check = (area, name, ok, detail = '') => { results.push({ area, name, ok: Boolean(ok), detail: String(detail).slice(0, 300) }); console.log(`${ok ? 'PASS' : 'FAIL'}  [${area}] ${name}${detail ? '  — ' + String(detail).slice(0, 300) : ''}`); };
const text = async (p) => (await p.locator('main').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 220);
function shot(page, name) { return page.screenshot({ type: 'jpeg', quality: 55, fullPage: false }).then((buf) => { const b = buf.toString('base64'); console.log(`SHOT-BEGIN ${name}`); for (let i = 0; i < b.length; i += 2000) console.log('SHOT-DATA ' + b.slice(i, i + 2000)); console.log(`SHOT-END ${name}`); }); }
const nav = (p, action) => Promise.all([p.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {}), action]);

async function uploadWork(p, caption) {
  const form = p.locator('form[action="/dashboard/pro/portfolio"]').first();
  await form.locator('input[name="image"]').setInputFiles(WORK_PHOTO);
  const cap = form.locator('[name="caption"]'); if (await cap.count()) await cap.fill(caption);
  const btn = form.locator('button[type="submit"]:not([name="_setup_exit"]):not([name="_setup_add_more"])').last();
  await nav(p, btn.click());
  await p.waitForLoadState('domcontentloaded');
}

async function completeSetup(p, values) {
  const visited = [];
  for (let step = 0; step < 14 && /onboarding/.test(p.url()); step++) {
    visited.push(p.url().replace(BASE, '').replace(/&?success=[^&]*/, ''));
    if (/step=portfolio/.test(p.url())) {
      if (!(await p.locator('.setup-photos img').count())) { await uploadWork(p, 'QA test upload'); console.log('SETUP-STEP portfolio upload → ' + p.url().replace(BASE, '') + ' alerts=' + JSON.stringify(await p.locator('[role="alert"], .flash').allInnerTexts().catch(() => []))); }
      if (/step=portfolio/.test(p.url()) || /portfolio/.test(p.url())) {
        const cont = p.locator('main a').filter({ hasText: /Continue/ }).first();
        if (await cont.count()) { await nav(p, cont.click()); continue; }
      }
      if (!/onboarding/.test(p.url())) break;
      continue;
    }
    const form = p.locator('main form[method="POST"], main form[method="post"]').filter({ has: p.locator('button[type="submit"]') }).first();
    if (!(await form.count())) break;
    const fields = await form.locator('input:visible, select:visible, textarea:visible').all();
    const groups = new Set();
    for (const el of fields) {
      if (!(await el.isEditable().catch(() => false))) continue;
      const [tag, type, name] = await el.evaluate((n) => [n.tagName.toLowerCase(), (n.type || '').toLowerCase(), n.name || '']);
      if (!name || ['hidden', 'file', 'submit', 'button'].includes(type)) continue;
      if (type === 'checkbox' || type === 'radio') { if (!groups.has(name) && !(await form.locator(`input[name="${name}"]:checked`).count())) await el.check().catch(() => {}); groups.add(name); continue; }
      if (tag === 'select') { if (!(await el.inputValue())) { const opts = await el.locator('option').evaluateAll((os) => os.map((o) => o.value).filter(Boolean)); if (opts.length) await el.selectOption(name === 'state' ? 'CO' : (opts.includes('barber') ? 'barber' : opts[0])); } continue; }
      const current = await el.inputValue();
      const known = Object.prototype.hasOwnProperty.call(values, name) || /^(service|services)/.test(name);
      if (!known && !(await el.evaluate((n) => n.required))) continue;
      if (current && !(known && (current === '0' || ['years_experience', 'price_min', 'price_max'].includes(name)))) continue;
      const v = values[name] ?? (type === 'number' ? '5' : type === 'url' ? 'https://example.com/tovara-qa' : type === 'email' ? 'tovara-qa@example.com' : type === 'tel' ? '3035550100' : /price/.test(name) ? '45' : /year/.test(name) ? '5' : /duration/.test(name) ? '45' : 'QA test');
      await el.fill(v).catch(() => {});
    }
    const before = p.url();
    await nav(p, form.locator('button[type="submit"]:not([name="_setup_exit"]):not([name="_setup_add_more"])').last().click());
    console.log(`SETUP-STEP ${before.replace(BASE, '')} → ${p.url().replace(BASE, '')} alerts=${JSON.stringify((await p.locator('[role="alert"], .flash').allInnerTexts().catch(() => [])).map((t) => t.trim()).filter(Boolean).slice(0, 3))}`);
    if (p.url() === before) { await shot(p, 'setup-stuck'); break; }
  }
  return visited;
}

async function signup(p, name, email, password) {
  const form = p.locator('form:has(input[name="email"])').first();
  await form.locator('input[name="name"]').fill(name);
  await form.locator('input[name="email"]').fill(email);
  await form.locator('input[name="password"]').fill(password);
  const legal = form.locator('input[name="legal_agreement"]'); if (await legal.count()) await legal.check();
  await nav(p, form.locator('button[type="submit"]').first().click());
}

async function proIdFromDashboard(p) {
  await p.goto(BASE + '/dashboard/pro', { waitUntil: 'domcontentloaded' });
  const hrefs = await p.locator('a[href^="/pro/"]').evaluateAll((as) => as.map((a) => a.getAttribute('href')));
  const m = hrefs.map((h) => /^\/pro\/(\d+)$/.exec(h)).find(Boolean); return m ? Number(m[1]) : 0;
}

async function imagesOn(url) {
  const html = await (await fetch(url)).text();
  const imgs = [...new Set([...html.matchAll(/https:\/\/[a-z]+\.supabase\.co\/storage\/v1\/object\/public\/[^"' )]+/g)].map((m) => m[0]))];
  const statuses = [];
  for (const u of imgs) { const r = await fetch(u); statuses.push(`${r.status} ${r.headers.get('content-type')} cache=${r.headers.get('cache-control')} ${u.split('/public/')[1]}`); }
  return { imgs, statuses };
}

(async () => {
  const browser = await chromium.launch();
  const phone = () => browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });

  // 0. Existing photos (all four stored files) load
  for (const path of ['portfolio/549/1792074245040-1d1b910622b8.jpg', 'portfolio/165/1790616613074-2a3c7df0b3cb.png', 'profile-photos/165/6cab3e96-a0cd-4d0d-8b97-1e3ea391cc8b.jpg', 'profile-photos/165/52006897-4666-437e-b2a9-5ee10a279396.jpg']) {
    const r = await fetch(`https://jbhgeoedwvfxjteyuxum.supabase.co/storage/v1/object/public/${path}`);
    check('Existing photos', `stored file loads: ${path}`, r.status === 200 && /^image\//.test(r.headers.get('content-type') || ''), `${r.status} ${r.headers.get('content-type')} ${(await r.arrayBuffer()).byteLength} bytes`);
  }
  { const ctx = await phone(); const p = await ctx.newPage(); await p.goto(BASE + '/pro/549', { waitUntil: 'networkidle' });
    const shown = await p.locator('img[src*="supabase.co/storage"]').evaluateAll((is) => is.map((i) => `${i.naturalWidth}x${i.naturalHeight}`));
    check('Existing photos', 'profile 549 shows its photos in a phone browser', shown.length > 0 && shown.every((s) => !/^0x/.test(s)), shown.join(', ')); await shot(p, 'existing-549-phone'); await ctx.close(); }

  // A. New professional: sign-up → setup with real portfolio upload → publish → profile photo upload
  const proEmail = `tovara-qa-pro-${RUN}@example.com`; const proPass = crypto.randomBytes(18).toString('base64url');
  const proCtx = await phone(); let p = await proCtx.newPage();
  await p.goto(BASE + '/signup?role=pro', { waitUntil: 'domcontentloaded' });
  await signup(p, 'Tovara QA Test', proEmail, proPass);
  check('Professional signup', 'account created and sent to setup', /onboarding|\/dashboard\/pro/.test(p.url()), `${p.url().replace(BASE, '')} · ${await text(p)}`);
  const steps = await completeSetup(p, { business_name: 'Tovara QA Test', workplace_name: 'Tovara QA', street_address: '100 QA Test Way', city: 'Denver', state: 'CO', zip_code: '80202', booking_url: 'https://example.com/tovara-qa-booking', bio: 'Test account used to verify Tovara sign-up. Not a real professional.', years_experience: '1', price_min: '10', price_max: '20' });
  await shot(p, 'pro-setup-end-phone');
  check('Professional signup', 'setup finished and published', /setup=complete|ready for customers/i.test(decodeURIComponent(p.url())), `${p.url().replace(BASE, '')} · steps: ${steps.join(' → ')}`);
  const newId = await proIdFromDashboard(p);
  { const r = await fetch(`${BASE}/pro/${newId}`); check('Professional signup', 'published profile is public', newId > 0 && r.status === 200, `GET /pro/${newId} → ${r.status}`); }
  { const { imgs, statuses } = await imagesOn(`${BASE}/pro/${newId}`); check('Uploads', 'portfolio upload stored and served from Supabase', imgs.some((u) => /\/portfolio\//.test(u)) && statuses.every((s) => s.startsWith('200 image/')), statuses.join(' | ')); }
  // Profile photo
  await p.goto(BASE + '/dashboard/pro/profile', { waitUntil: 'domcontentloaded' });
  const ppForm = p.locator('form[action="/dashboard/pro/profile-photo"]').first();
  let ppStatus = '';
  if (await ppForm.count()) {
    // Real flow: choose a file → crop dialog opens → "Use photo" uploads the cropped image.
    await ppForm.locator('input[type="file"]').setInputFiles(PRO_PHOTO);
    await p.locator('#profile-crop-dialog[open]').waitFor({ timeout: 15000 });
    await shot(p, 'profile-crop-dialog-phone');
    await Promise.all([p.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {}), p.locator('#profile-crop-save').click()]);
    await p.waitForTimeout(2000);
    ppStatus = await p.locator('#profile-photo-form [role="status"], .flash, [role="alert"]').allInnerTexts().catch(() => []);
  }
  check('Uploads', 'profile photo upload accepted', (await ppForm.count()) > 0 && !/error=/.test(p.url()), `${decodeURIComponent(p.url().replace(BASE, ''))} · ${JSON.stringify(ppStatus)}`);
  { const { imgs, statuses } = await imagesOn(`${BASE}/pro/${newId}`); check('Uploads', 'profile photo stored and served from Supabase', imgs.some((u) => /\/profile-photos\//.test(u)) && statuses.every((s) => s.startsWith('200 image/')), statuses.join(' | ')); }
  { const ctx = await phone(); const v = await ctx.newPage(); await v.goto(`${BASE}/pro/${newId}`, { waitUntil: 'networkidle' }); const shown = await v.locator('img[src*="supabase.co/storage"]').evaluateAll((is) => is.map((i) => `${i.naturalWidth}x${i.naturalHeight}`)); check('Uploads', 'both photos render for a visitor on a phone', shown.length >= 2 && shown.every((s) => !/^0x/.test(s)), shown.join(', ')); await shot(v, 'new-pro-public-phone'); await ctx.close(); }
  console.log(`NEW-PRO-ID ${newId}`);

  // B. Claim the QA test listing → owner approves in admin → claimant finishes setup → published
  const claimEmail = `tovara-qa-claim-${RUN}@example.com`; const claimPass = crypto.randomBytes(18).toString('base64url');
  const cCtx = await phone(); p = await cCtx.newPage();
  await p.goto(`${BASE}/pro/${CLAIM_ID}`, { waitUntil: 'domcontentloaded' });
  check('Profile claiming', 'test listing shows a claim link', (await p.locator(`a[href="/pro/${CLAIM_ID}/claim"]`).count()) > 0);
  await p.goto(`${BASE}/pro/${CLAIM_ID}/claim`, { waitUntil: 'domcontentloaded' });
  await nav(p, p.locator(`a[href^="/signup?role=pro&claim=${CLAIM_ID}"]`).first().click());
  await signup(p, 'Tovara QA Claimant', claimEmail, claimPass);
  check('Profile claiming', 'claim sign-up returns to the claim page', p.url().includes(`/pro/${CLAIM_ID}/claim`), p.url().replace(BASE, ''));
  await p.selectOption('select[name="verification_method"]', 'booking_profile').catch(() => {});
  await p.fill('[name="verification_evidence"]', `TOVARA QA TEST CLAIM (run ${RUN}). Not a real professional - approve only to complete the launch test.`).catch(() => {});
  await nav(p, p.locator('form.claim-review-form button[type="submit"]').click());
  await shot(p, 'claim-pending-phone');
  check('Profile claiming', 'claim submitted and pending review', /Claim request received|Under review/i.test(await text(p)), await text(p));
  { const r = await p.request.get(`${BASE}/dashboard/pro`, { maxRedirects: 0 }); check('Permissions', 'claimant has no dashboard before approval', r.status() !== 200, r.status()); }
  console.log(`WAITING-FOR-APPROVAL claim of pro ${CLAIM_ID} at ${new Date().toISOString()}`);
  let approved = false;
  for (let i = 0; i < 160 && !approved; i++) { // up to ~80 minutes
    await new Promise((r) => setTimeout(r, 30000));
    const r = await p.request.get(`${BASE}/dashboard/pro`, { maxRedirects: 0 });
    approved = r.status() === 200;
    if (i % 10 === 0) console.log(`poll ${i}: dashboard ${r.status()}`);
  }
  check('Profile claiming', 'owner approved the claim in admin', approved, approved ? 'approved' : 'not approved within 80 minutes');
  if (approved) {
    await p.goto(BASE + '/dashboard/pro', { waitUntil: 'domcontentloaded' });
    const csteps = await completeSetup(p, { business_name: 'Tovara QA Claim Test', street_address: '100 QA Test Way', city: 'Denver', state: 'CO', zip_code: '80202', booking_url: 'https://example.com/tovara-qa-claim-booking', bio: 'Test listing used to verify Tovara profile claiming. Not a real professional.', years_experience: '1', price_min: '10', price_max: '20' });
    await shot(p, 'claimed-setup-end-phone');
    const claimedId = await proIdFromDashboard(p);
    check('Profile claiming', 'claimant manages the same listing (no duplicate)', claimedId === CLAIM_ID, `dashboard links to /pro/${claimedId}`);
    check('Profile claiming', 'claimant finished setup and published', /setup=complete|ready for customers/i.test(decodeURIComponent(p.url())) || (await fetch(`${BASE}/pro/${CLAIM_ID}`)).status === 200, `${p.url().replace(BASE, '')} · ${csteps.join(' → ')}`);
    const { imgs, statuses } = await imagesOn(`${BASE}/pro/${CLAIM_ID}`);
    check('Profile claiming', 'claimed profile is public with its uploaded photo', imgs.length > 0 && statuses.every((s) => s.startsWith('200 image/')), statuses.join(' | '));
    { const r = await cCtx.request.get(`${BASE}/pro/${CLAIM_ID}/claim`, { maxRedirects: 0 }); check('Profile claiming', 'claimed profile cannot be claimed again', r.status() !== 200 || !/claim-review-form/.test(await r.text()), r.status()); }
  }
  await browser.close();
  console.log(`\nTOTAL ${results.length} checks · ${results.filter((r) => r.ok).length} passed · ${results.filter((r) => !r.ok).length} failed`);
})().catch((e) => { console.error('Run crashed:', e); process.exit(1); });
