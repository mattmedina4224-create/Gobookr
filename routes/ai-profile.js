'use strict';

// Tovara AI Profile Builder — professional dashboard pages.
// Flow: choose a source → Claude drafts → code grounds the draft → the professional edits and
// approves item by item → only approved items are saved. Nothing is published automatically.

const db = require('../db');
const { layout } = require('../lib/layout');
const { send, redirect, flashFromQuery } = require('../lib/http');
const { escapeHtml, money } = require('../lib/util');
const { dashboardNav, PRO_NAV_ITEMS } = require('../lib/pro-dashboard-view');
const ai = require('../lib/ai/anthropic');
const usage = require('../lib/ai/usage');
const builder = require('../lib/ai/profile-builder');
const { importPage, ImportError } = require('../lib/ai/page-import');

const FEATURE = 'profile_builder';
const e = escapeHtml;

function requirePro(ctx) {
  if (!ctx.currentUser || ctx.currentUser.role !== 'pro') { redirect(ctx.res, `/login?next=${encodeURIComponent('/dashboard/pro/ai')}`); return null; }
  const profile = db.prepare('SELECT * FROM pro_profiles WHERE user_id = ?').get(ctx.currentUser.id);
  if (!profile) { send(ctx.res, '<h1>500 — pro profile missing</h1>', 500); return null; }
  return profile;
}
const go = (ctx, path, kind, message) => redirect(ctx.res, `${path}?${kind}=${encodeURIComponent(message)}`);

function loadContext(profile) {
  const categories = db.prepare('SELECT category FROM pro_categories WHERE pro_id = ? ORDER BY category').all(profile.id).map((r) => r.category);
  if (!categories.length && profile.category) categories.push(profile.category);
  const services = db.prepare('SELECT id, name, price, duration_minutes, description FROM services WHERE pro_id = ? ORDER BY id').all(profile.id);
  const specialties = db.prepare('SELECT specialty FROM pro_specialties WHERE pro_id = ? ORDER BY specialty').all(profile.id).map((r) => r.specialty);
  const portfolioCount = Number((db.prepare('SELECT COUNT(*) AS n FROM portfolio_items WHERE pro_id = ?').get(profile.id) || {}).n) || 0;
  return { categories, services, specialties, portfolioCount };
}

function page(ctx, title, inner) {
  const body = `<link rel="stylesheet" href="/ai-builder.css"><section class="section container"><div class="dash-layout">${dashboardNav('ai', PRO_NAV_ITEMS)}<div class="aib">${inner}</div></div></section>`;
  send(ctx.res, layout({ title, currentUser: ctx.currentUser, session: ctx.session, flash: flashFromQuery(ctx.query), body }));
}
const csrf = (ctx) => `<input type="hidden" name="_csrf" value="${e(ctx.session.csrf_token)}" />`;

function modeNotice(mode) {
  if (mode === 'demo') return '<div class="aib-notice aib-demo" role="note"><strong>Demo mode.</strong> Suggestions are simulated from your profile so this screen can be reviewed. No AI service is connected yet.</div>';
  if (mode === 'off') return '<div class="aib-notice" role="note"><strong>AI suggestions aren’t switched on yet.</strong> The checklist below still shows what your profile is missing.</div>';
  return '';
}

module.exports = function (router) {
  router.get('/dashboard/pro/ai', async (ctx) => {
    const profile = requirePro(ctx); if (!profile) return;
    const c = loadContext(profile);
    const missing = builder.missingInfo({ profile, ...c });
    const mode = ai.providerMode();
    const allowance = mode === 'off' ? null : usage.checkAllowance({ userId: ctx.currentUser.id, proId: profile.id, feature: FEATURE });
    const pending = db.prepare(`SELECT id, source_kind, created_at FROM ai_profile_suggestions WHERE pro_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 3`).all(profile.id);
    const remaining = allowance ? Math.max(0, allowance.limit - allowance.used) : 0;
    const usageLine = allowance ? `<p class="aib-usage">${remaining} of ${allowance.limit} drafts left this month${allowance.plan === 'free' ? ` · <a href="/dashboard/pro/billing">Tovara Professional includes ${usage.LIMITS[FEATURE].proMonthly()}</a>` : ''}</p>` : '';
    const disabled = mode === 'off' || (allowance && !allowance.allowed);
    const sourceUrl = String(profile.website_url || profile.booking_url || '');
    const checklist = missing.length
      ? `<ul class="aib-checklist">${missing.map((m) => `<li><a href="${e(m.href)}">${e(m.label)}</a></li>`).join('')}</ul>`
      : '<p class="aib-complete">Your profile has everything customers look for.</p>';
    const inner = `<h1>AI profile builder</h1>
      <p class="aib-lede">Get a draft bio, specialties and service descriptions written from your own details. You review every suggestion, and nothing changes on your profile until you approve it.</p>
      ${modeNotice(mode)}
      <div class="aib-grid">
        <div class="panel">
          <h2>Draft suggestions</h2>
          ${usageLine}
          ${allowance && !allowance.allowed ? `<p class="aib-blocked" role="status">${e(allowance.reason)}</p>` : ''}
          <form method="POST" action="/dashboard/pro/ai/generate" class="aib-form" data-aib-generate>
            ${csrf(ctx)}
            <fieldset><legend>What should we draft from?</legend>
              <label class="aib-choice"><input type="radio" name="source" value="profile" checked /> <span><strong>My Tovara profile</strong><small>Uses the details you’ve already entered.</small></span></label>
              <label class="aib-choice"><input type="radio" name="source" value="website" /> <span><strong>My website or booking page</strong><small>We read that one page to find your services and prices.</small></span></label>
              <div class="field aib-indent"><label for="aib-url">Page address</label><input id="aib-url" name="url" type="url" inputmode="url" placeholder="https://" value="${e(sourceUrl)}" maxlength="500" />
                <label class="aib-check"><input type="checkbox" name="owns_page" value="1" /> This is my own page, and I’m allowed to use its content</label></div>
              <label class="aib-choice"><input type="radio" name="source" value="pasted" /> <span><strong>Text I paste</strong><small>Paste your service menu, prices or an “about me”.</small></span></label>
              <div class="field aib-indent"><label for="aib-text">Your text</label><textarea id="aib-text" name="pasted" rows="6" maxlength="8000"></textarea></div>
            </fieldset>
            <button class="btn" type="submit" ${disabled ? 'disabled' : ''}>Draft suggestions</button>
            <p class="helptext aib-wait" hidden role="status">Drafting your suggestions — this usually takes about 10 seconds.</p>
          </form>
          ${pending.length ? `<div class="aib-pending"><h3>Waiting for your review</h3><ul>${pending.map((p) => `<li><a href="/dashboard/pro/ai/suggestions/${Number(p.id)}">Suggestions from ${p.source_kind === 'website' ? 'your page' : p.source_kind === 'pasted' ? 'pasted text' : 'your profile'}</a></li>`).join('')}</ul></div>` : ''}
        </div>
        <div class="panel">
          <h2>What your profile is missing</h2>
          ${checklist}
          <p class="helptext">Tovara never adds licenses, experience, prices, reviews or availability for you. Those only come from you.</p>
        </div>
      </div>
      <script>(()=>{const f=document.querySelector('[data-aib-generate]');if(!f)return;f.addEventListener('submit',()=>{const b=f.querySelector('button[type=submit]');b.disabled=true;b.textContent='Drafting…';f.querySelector('.aib-wait').hidden=false;});})();</script>`;
    page(ctx, 'AI profile builder', inner);
  });

  router.post('/dashboard/pro/ai/generate', async (ctx) => {
    const profile = requirePro(ctx); if (!profile) return;
    const base = '/dashboard/pro/ai';
    const mode = ai.providerMode();
    if (mode === 'off') return go(ctx, base, 'error', 'AI suggestions aren’t switched on yet.');
    const userId = ctx.currentUser.id;
    const source = ['profile', 'website', 'pasted'].includes(ctx.body.source) ? ctx.body.source : 'profile';
    const allowance = usage.checkAllowance({ userId, proId: profile.id, feature: FEATURE });
    if (!allowance.allowed) { usage.record({ userId, proId: profile.id, feature: FEATURE, status: 'blocked', detail: allowance.budget ? 'daily_budget' : 'user_limit' }); return go(ctx, base, 'error', allowance.reason); }

    let sourceText = ''; let sourceUrl = '';
    if (source === 'website') {
      if (ctx.body.owns_page !== '1') return go(ctx, base, 'error', 'Please confirm the page is your own before importing it.');
      try { const pageResult = await importPage(ctx.body.url); sourceText = pageResult.text; sourceUrl = pageResult.url; }
      catch (err) { return go(ctx, base, 'error', err instanceof ImportError ? err.message : 'We couldn’t read that page.'); }
    } else if (source === 'pasted') {
      sourceText = String(ctx.body.pasted || '').replace(/\r/g, '').slice(0, 8000).trim();
      if (sourceText.length < 20) return go(ctx, base, 'error', 'Paste a little more text, like your service menu or an “about me”.');
    }

    const c = loadContext(profile);
    const factSheet = builder.facts({ profile, categories: c.categories, services: c.services });
    const vocab = builder.vocabulary(c.categories);
    let result;
    try {
      if (mode === 'demo') result = { output: builder.demoOutput({ factSheet, vocab, sourceText }), model: 'demo', inputTokens: 0, outputTokens: 0, costMicrousd: 0, latencyMs: 0 };
      else result = await ai.callTool({ system: builder.SYSTEM, prompt: builder.buildPrompt({ factSheet, vocab, sourceText, sourceKind: source }), toolName: 'profile_suggestions', toolDescription: 'Return profile suggestions for the professional to review.', schema: builder.SCHEMA, maxTokens: 1800 });
    } catch (err) {
      usage.record({ userId, proId: profile.id, feature: FEATURE, status: err.code === 'timeout' ? 'timeout' : err.code === 'invalid_output' ? 'invalid_output' : 'error', model: err.model || '', detail: err.detail || err.code || 'error', inputTokens: err.inputTokens, outputTokens: err.outputTokens, costMicrousd: err.costMicrousd, latencyMs: err.latencyMs });
      return go(ctx, base, 'error', err.code === 'timeout' ? 'The AI took too long. Please try again.' : 'We couldn’t draft suggestions right now. Please try again shortly.');
    }
    const grounded = builder.ground(result.output, { factSheet, vocab, sourceText, existingSpecialties: c.specialties });
    usage.record({ userId, proId: profile.id, feature: FEATURE, status: 'ok', model: result.model, inputTokens: result.inputTokens, outputTokens: result.outputTokens, costMicrousd: result.costMicrousd, latencyMs: result.latencyMs, detail: source });
    const payload = JSON.stringify({ ...grounded, demo: mode === 'demo' });
    const row = db.prepare(`INSERT INTO ai_profile_suggestions (pro_id, user_id, source_kind, source_url, payload_json) VALUES (?, ?, ?, ?, ?) RETURNING id`).get(profile.id, userId, source, sourceUrl.slice(0, 500), payload);
    redirect(ctx.res, `/dashboard/pro/ai/suggestions/${Number(row.id)}`);
  });

  function loadSuggestion(ctx, profile) {
    const id = Number(ctx.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return null;
    const row = db.prepare('SELECT * FROM ai_profile_suggestions WHERE id = ? AND pro_id = ?').get(id, profile.id);
    if (!row) return null;
    try { row.payload = JSON.parse(row.payload_json); } catch (_) { return null; }
    return row;
  }

  router.get('/dashboard/pro/ai/suggestions/:id', async (ctx) => {
    const profile = requirePro(ctx); if (!profile) return;
    const s = loadSuggestion(ctx, profile);
    if (!s) return go(ctx, '/dashboard/pro/ai', 'error', 'Those suggestions weren’t found.');
    if (s.status !== 'pending') return go(ctx, '/dashboard/pro/ai', 'error', 'Those suggestions were already handled.');
    const p = s.payload;
    const section = (title, help, inner) => `<section class="panel aib-review"><h2>${title}</h2>${help ? `<p class="helptext">${help}</p>` : ''}${inner}</section>`;
    const parts = [];
    if (p.bio) parts.push(section('Bio', 'Edit it until it sounds like you.', `<div class="aib-compare">${String(profile.bio || '').trim() ? `<details><summary>Your current bio</summary><p>${e(profile.bio)}</p></details>` : ''}<label class="field"><span class="aib-label">Suggested bio</span><textarea name="bio" rows="6" maxlength="3000">${e(p.bio)}</textarea></label><label class="aib-check"><input type="checkbox" name="use_bio" value="1" /> Use this bio</label></div>`));
    if (p.specialties && p.specialties.length) parts.push(section('Specialties', 'Customers searching for these will find you. Choose only what you really offer.', `<div class="aib-chips">${p.specialties.map((sp, i) => `<label class="aib-chip${sp.evidence === 'found' ? ' is-found' : ''}"><input type="checkbox" name="specialty_${i}" value="1" /> <span>${e(sp.label)}</span><small>${sp.evidence === 'found' ? 'Mentioned in your details' : 'Only add if you offer this'}</small></label>`).join('')}</div>`));
    if (p.serviceDescriptions && p.serviceDescriptions.length) parts.push(section('Service descriptions', 'A short line under each service on your profile.', p.serviceDescriptions.map((d, i) => `<div class="aib-item"><p class="aib-item-name">${e(d.name)}</p><textarea name="desc_${i}" rows="2" maxlength="300" aria-label="Description for ${e(d.name)}">${e(d.description)}</textarea><label class="aib-check"><input type="checkbox" name="use_desc_${i}" value="1" /> Use this description</label></div>`).join('')));
    if (p.newServices && p.newServices.length) parts.push(section('Services found on your page', 'Check each one. A blank price means we couldn’t confirm it — enter your real price to add the service.', p.newServices.map((n, i) => `<div class="aib-item aib-service"><label class="field"><span class="aib-label">Service</span><input name="new_name_${i}" value="${e(n.name)}" maxlength="120" /></label><label class="field"><span class="aib-label">Price ($)</span><input name="new_price_${i}" type="number" inputmode="numeric" min="1" max="100000" value="${n.price || ''}" /></label><label class="field"><span class="aib-label">Minutes</span><input name="new_duration_${i}" type="number" inputmode="numeric" min="5" max="1440" value="${n.duration || ''}" placeholder="30" /></label><label class="field aib-wide"><span class="aib-label">Description</span><input name="new_desc_${i}" value="${e(n.description || '')}" maxlength="300" /></label><label class="aib-check aib-wide"><input type="checkbox" name="use_new_${i}" value="1" /> Add this service</label></div>`).join('')));
    if (p.yearsExperience) parts.push(section('Years of experience', null, `<p>Your page says: “${e(p.yearsExperience.quote)}”</p><label class="aib-check"><input type="checkbox" name="use_years" value="1" /> Set my experience to ${Number(p.yearsExperience.value)} years</label>`));
    const notes = p.notes && p.notes.length ? `<div class="aib-notes"><h3>What we left out</h3><ul>${p.notes.map((n) => `<li>${e(n)}</li>`).join('')}</ul></div>` : '';
    const empty = parts.length ? '' : '<div class="panel"><p>We didn’t find anything new to suggest. Try importing your website or pasting your service menu.</p></div>';
    const inner = `<p class="aib-back"><a href="/dashboard/pro/ai">← AI profile builder</a></p><h1>Review your suggestions</h1>
      ${p.demo ? modeNotice('demo') : ''}
      <p class="aib-lede">Tick what you want to keep. Only the items you tick are saved.</p>
      ${notes}
      <form method="POST" action="/dashboard/pro/ai/suggestions/${Number(s.id)}/apply" class="aib-form">${csrf(ctx)}${parts.join('')}${empty}
        ${parts.length ? '<div class="aib-actions"><button class="btn" type="submit">Save selected to my profile</button></div>' : ''}
      </form>
      <form method="POST" action="/dashboard/pro/ai/suggestions/${Number(s.id)}/dismiss" class="aib-dismiss">${csrf(ctx)}<button class="btn ghost" type="submit">Discard these suggestions</button></form>`;
    page(ctx, 'Review suggestions', inner);
  });

  router.post('/dashboard/pro/ai/suggestions/:id/apply', async (ctx) => {
    const profile = requirePro(ctx); if (!profile) return;
    const s = loadSuggestion(ctx, profile);
    if (!s || s.status !== 'pending') return go(ctx, '/dashboard/pro/ai', 'error', 'Those suggestions were already handled.');
    const p = s.payload; const b = ctx.body || {};
    const c = loadContext(profile);
    const vocab = builder.vocabulary(c.categories);
    const done = [];

    // Validate new services first so a bad entry never leaves a half-saved profile.
    const toAdd = []; const skipped = [];
    (p.newServices || []).forEach((n, i) => {
      if (b[`use_new_${i}`] !== '1') return;
      const name = String(b[`new_name_${i}`] || '').replace(/\s+/g, ' ').trim().slice(0, 120);
      const price = Number(b[`new_price_${i}`]);
      const durationRaw = String(b[`new_duration_${i}`] || '').trim();
      const duration = durationRaw ? Number(durationRaw) : 30;
      if (!name || !Number.isInteger(price) || price < 1 || price > 100000 || !Number.isInteger(duration) || duration < 5 || duration > 1440) { skipped.push(name || 'a service'); return; }
      toAdd.push({ name, price, duration, description: String(b[`new_desc_${i}`] || '').replace(/\s+/g, ' ').trim().slice(0, 300) });
    });
    if (skipped.length) return go(ctx, `/dashboard/pro/ai/suggestions/${Number(s.id)}`, 'error', `Add a real price and length for: ${skipped.join(', ')}. Nothing was saved yet.`);
    const allowedSlugs = new Set(vocab.entries.map((e) => e.slug));
    const toSpecialties = (p.specialties || []).filter((sp, i) => b[`specialty_${i}`] === '1' && allowedSlugs.has(sp.slug)).map((sp) => sp.slug);

    if (b.use_bio === '1' && p.bio) {
      const bio = String(b.bio || '').replace(/\r/g, '').trim().slice(0, 3000);
      if (bio) { db.prepare('UPDATE pro_profiles SET bio = ? WHERE id = ?').run(bio, profile.id); done.push('bio'); }
    }
    let addedSpecialties = 0;
    for (const slug of toSpecialties) {
      const r = db.prepare('INSERT INTO pro_specialties (pro_id, specialty) VALUES (?, ?) ON CONFLICT DO NOTHING').run(profile.id, slug);
      addedSpecialties += Number(r.changes || r.rowCount || 0);
    }
    if (addedSpecialties) done.push(`${addedSpecialties} specialt${addedSpecialties === 1 ? 'y' : 'ies'}`);
    let descs = 0;
    (p.serviceDescriptions || []).forEach((d, i) => {
      if (b[`use_desc_${i}`] !== '1') return;
      const text = String(b[`desc_${i}`] || '').replace(/\s+/g, ' ').trim().slice(0, 300);
      const r = db.prepare('UPDATE services SET description = ? WHERE id = ? AND pro_id = ?').run(text, Number(d.serviceId), profile.id);
      descs += Number(r.changes || r.rowCount || 0);
    });
    if (descs) done.push(`${descs} service description${descs === 1 ? '' : 's'}`);
    for (const t of toAdd) db.prepare('INSERT INTO services (pro_id, name, price, duration_minutes, description) VALUES (?, ?, ?, ?, ?)').run(profile.id, t.name, t.price, t.duration, t.description);
    const added = toAdd.length;
    if (added) done.push(`${added} new service${added === 1 ? '' : 's'}`);
    if (b.use_years === '1' && p.yearsExperience && Number.isInteger(p.yearsExperience.value)) {
      db.prepare('UPDATE pro_profiles SET years_experience = ? WHERE id = ?').run(p.yearsExperience.value, profile.id); done.push('years of experience');
    }
    if (!done.length) return go(ctx, `/dashboard/pro/ai/suggestions/${Number(s.id)}`, 'error', 'Tick at least one suggestion to save, or discard them.');
    db.prepare(`UPDATE ai_profile_suggestions SET status = 'applied', decided_at = CURRENT_TIMESTAMP WHERE id = ? AND pro_id = ?`).run(s.id, profile.id);
    go(ctx, '/dashboard/pro/profile', 'success', `Saved ${done.join(', ')} to your profile.`);
  });

  router.post('/dashboard/pro/ai/suggestions/:id/dismiss', async (ctx) => {
    const profile = requirePro(ctx); if (!profile) return;
    const s = loadSuggestion(ctx, profile);
    if (s && s.status === 'pending') db.prepare(`UPDATE ai_profile_suggestions SET status = 'dismissed', decided_at = CURRENT_TIMESTAMP WHERE id = ? AND pro_id = ?`).run(s.id, profile.id);
    go(ctx, '/dashboard/pro/ai', 'success', 'Suggestions discarded. Nothing was changed.');
  });
};
