'use strict';
// Tovara AI Guide routes.
//   GET  /guide/state      the signed-in account's walkthrough, checklist and recommendation (JSON)
//   POST /guide/progress   start / skip / pause / resume / replay / step changes / dismissals / choices (JSON)
//   POST /guide/ask        help question → FAQ, cached or AI answer, or fallback (JSON)
//   GET  /admin/ai-guide   admin: switches, usage and cost, completion, drop-off, common questions, wording
//   POST /admin/ai-guide/settings, /admin/ai-guide/content
//
// Authorization: every user route works only on the session's own account (no ids accepted from the browser);
// POSTs carry the session CSRF token (checked in server.js); admin routes call requireAdmin first.
const { send, redirect } = require('../lib/http');
const { escapeHtml: e } = require('../lib/util');
const { requireAdmin } = require('../lib/admin');
const flags = require('../lib/ai-guide/flags');
const store = require('../lib/ai-guide/store');
const account = require('../lib/ai-guide/account');
const tours = require('../lib/ai-guide/tours');
const assistant = require('../lib/ai-guide/assistant');
const { PROFESSIONAL_CATEGORIES } = require('../lib/pro-categories');

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin' });
  res.end(JSON.stringify(body));
}

// Everything the browser needs for this account, built server-side from the account's own records.
function stateFor(user) {
  const facts = account.loadFacts(user);
  const progress = store.getProgress(user.id);
  const who = account.audienceFor(facts, progress);
  const checklist = account.checklistFor(who.audience, facts, progress);
  const done = new Set(checklist.items.filter((i) => i.done).map((i) => i.key));
  const steps = tours.stepsFor(who.audience, { hasProfile: Boolean(facts.pro), hasShop: Boolean(facts.shopId), shopId: facts.shopId, features: flags.features(), overrides: store.contentOverrides() });
  // Steps whose checklist item is already done count as completed — the guide recognizes work done elsewhere.
  const completed = new Set((progress && progress.audience === who.audience ? progress.completed_steps : []) || []);
  for (const s of steps) if (s.check && done.has(s.check)) completed.add(s.key);
  return { facts, progress, who, checklist, steps, completed };
}

function publicState(user) {
  const s = stateFor(user);
  const p = s.progress || {};
  const sameAudience = p.audience === s.who.audience;
  return {
    enabled: true,
    audience: s.who.audience,
    needsChoice: s.who.needsChoice && !(p.audience_source === 'chosen'),
    status: sameAudience ? p.status || 'not_started' : 'not_started',
    currentStep: sameAudience ? p.current_step || '' : '',
    tourVersion: tours.TOUR_VERSION,
    steps: s.steps.map((x) => ({ ...x, done: s.completed.has(x.key) })),
    checklist: { percent: s.checklist.percent, doneCount: s.checklist.doneCount, total: s.checklist.total, next: s.checklist.next, items: s.checklist.items.map((i) => ({ ...i, dismissed: (p.dismissed || []).includes(i.key) })) },
    recommendation: account.recommendation(s.who.audience, s.checklist),
    ai: flags.aiMode() !== 'off',
    categories: s.who.audience === 'customer' ? PROFESSIONAL_CATEGORIES.filter((c) => c.kind === 'profession').map((c) => ({ value: c.value, label: c.label })) : [],
    preferences: { categories: account.validCategories((p.preferences || {}).categories) },
    name: String(user.name || '').split(' ')[0].slice(0, 40),
  };
}

const ACTIONS = new Set(['start', 'skip', 'pause', 'resume', 'replay', 'complete', 'step_view', 'step_done', 'dismiss', 'restore', 'choose_audience', 'set_categories', 'helpful', 'not_helpful']);

module.exports = function (router) {
  router.get('/guide/state', async (ctx) => {
    if (!ctx.currentUser) return json(ctx.res, 401, { ok: false, error: 'Sign in to use the guide.' });
    if (!flags.guideEnabled()) return json(ctx.res, 200, { enabled: false });
    try { json(ctx.res, 200, publicState(ctx.currentUser)); }
    catch (err) { console.error('[ai-guide] state failed', String(err && err.code || err && err.message || 'Error').slice(0, 120)); json(ctx.res, 200, { enabled: false, error: 'unavailable' }); }
  });

  router.post('/guide/progress', async (ctx) => {
    if (!ctx.currentUser) return json(ctx.res, 401, { ok: false, error: 'Sign in to use the guide.' });
    if (!flags.guideEnabled()) return json(ctx.res, 404, { ok: false, error: 'The guide is switched off.' });
    const b = ctx.body || {};
    const action = String(b.action || '');
    if (!ACTIONS.has(action)) return json(ctx.res, 400, { ok: false, error: 'Unknown action.' });
    const user = ctx.currentUser;
    const s = stateFor(user);
    const audience = s.who.audience;
    const stepKeys = new Set(s.steps.map((x) => x.key));
    const itemKeys = new Set(s.checklist.items.map((i) => i.key));
    const step = String(b.step || '');
    const prev = s.progress && s.progress.audience === audience ? s.progress : null;
    const completed = new Set(prev ? prev.completed_steps : []);
    const dismissed = new Set(prev ? prev.dismissed : []);
    const firstOpen = () => (s.steps.find((x) => !s.completed.has(x.key)) || s.steps[0] || { key: '' }).key;
    let patch = {};
    switch (action) {
      case 'start': patch = { status: 'active', current_step: firstOpen() }; break;
      case 'resume': patch = { status: 'active', current_step: prev && stepKeys.has(prev.current_step) ? prev.current_step : firstOpen() }; break;
      case 'replay': patch = { status: 'active', current_step: (s.steps[0] || { key: '' }).key }; break;
      case 'skip': patch = { status: 'skipped' }; break;
      case 'pause': patch = { status: 'paused', current_step: stepKeys.has(step) ? step : prev ? prev.current_step : '' }; break;
      case 'complete': patch = { status: 'completed', current_step: '' }; break;
      case 'step_view': if (!stepKeys.has(step)) return json(ctx.res, 400, { ok: false, error: 'Unknown step.' }); patch = { status: 'active', current_step: step }; break;
      case 'step_done': if (!stepKeys.has(step)) return json(ctx.res, 400, { ok: false, error: 'Unknown step.' }); completed.add(step); patch = { completed_steps: [...completed] }; break;
      case 'dismiss': if (!itemKeys.has(step)) return json(ctx.res, 400, { ok: false, error: 'Unknown item.' }); dismissed.add(step); patch = { dismissed: [...dismissed] }; break;
      case 'restore': if (!itemKeys.has(step)) return json(ctx.res, 400, { ok: false, error: 'Unknown item.' }); dismissed.delete(step); patch = { dismissed: [...dismissed] }; break;
      case 'choose_audience': {
        const chosen = String(b.audience || '');
        if (!account.AUDIENCES.includes(chosen)) return json(ctx.res, 400, { ok: false, error: 'Choose customer, professional or business.' });
        // A choice can't override what the account really is (a verified owner or a professional account).
        if (s.who.source === 'derived' && (s.facts.shopId || s.facts.role === 'pro')) return json(ctx.res, 409, { ok: false, error: 'Your account type is already set.' });
        store.saveProgress(user.id, chosen, { audience: chosen, audience_source: 'chosen', status: 'not_started', current_step: '', completed_steps: [], dismissed: [] });
        return json(ctx.res, 200, { ok: true, state: publicState(user) });
      }
      case 'set_categories': {
        if (audience !== 'customer') return json(ctx.res, 400, { ok: false, error: 'Only for customer accounts.' });
        const cats = account.validCategories(b.categories);
        patch = { preferences: { ...((prev && prev.preferences) || {}), categories: cats } };
        if (cats.length) { completed.add('c_categories'); patch.completed_steps = [...completed]; }
        break;
      }
      case 'helpful': case 'not_helpful': store.event(user.id, audience, action); return json(ctx.res, 200, { ok: true });
      default: break;
    }
    store.saveProgress(user.id, audience, { audience, ...patch });
    const eventName = { start: 'start', resume: 'resume', replay: 'replay', skip: 'skip', pause: 'pause', complete: 'complete', step_view: 'step_view', step_done: 'step_done', dismiss: 'dismiss' }[action];
    if (eventName) store.event(user.id, audience, eventName, step || patch.current_step || '');
    json(ctx.res, 200, { ok: true, state: publicState(user) });
  });

  router.post('/guide/ask', async (ctx) => {
    if (!ctx.currentUser) return json(ctx.res, 401, { ok: false, error: 'Sign in to ask the guide.' });
    if (!flags.guideEnabled()) return json(ctx.res, 404, { ok: false, error: 'The guide is switched off.' });
    try {
      const s = stateFor(ctx.currentUser);
      const out = await assistant.answer({ user: ctx.currentUser, audience: s.who.audience, facts: s.facts, checklist: s.checklist, question: (ctx.body || {}).question });
      json(ctx.res, 200, { ok: true, answer: out });
    } catch (err) {
      if (err instanceof assistant.GuideError) return json(ctx.res, err.status, { ok: false, error: err.message });
      console.error('[ai-guide] ask failed', String(err && err.code || err && err.message || 'Error').slice(0, 120));
      json(ctx.res, 200, { ok: true, answer: { source: 'fallback', text: 'Help isn’t available right now. Your checklist still shows your next step.', links: [] } });
    }
  });

  // ---- admin ----------------------------------------------------------------------------------------------------
  router.get('/admin/ai-guide', async (ctx) => {
    if (!requireAdmin(ctx)) return;
    const { adminLayout } = require('../lib/admin-shell');
    const ui = require('../lib/admin-ui');
    const st = flags.status();
    const r = store.adminReport(30);
    const overrides = store.contentOverrides();
    const csrf = ui.csrfField(ctx.session);
    const fmt = ui.fmt;
    const toggle = (key, on, label, note) => `<form method="POST" action="/admin/ai-guide/settings" class="ta-inline-form">${csrf}<input type="hidden" name="key" value="${key}"><input type="hidden" name="value" value="${on ? '0' : '1'}"><p><strong>${e(label)}</strong> ${on ? ui.badge('On', 'good') : ui.badge('Off', 'neutral')}</p><p class="ta-sub">${e(note)}</p><button class="ta-btn ta-btn-sm ${on ? 'ta-btn-ghost' : ''}" type="submit">${on ? 'Turn off' : 'Turn on'}</button></form>`;
    const modeLabel = { live: ['Live (Claude)', 'good'], demo: ['Preview sample answers', 'accent'], off: ['Off — FAQ answers only', 'neutral'] }[st.aiMode];
    const switches = ui.card({ title: 'Switches', body: `<div class="ta-stack">
      ${toggle('guide_enabled', st.adminGuide, 'AI Guide', 'Walkthroughs, setup checklists and FAQ answers for signed-in accounts. No AI calls.')}
      ${toggle('ai_answers_enabled', st.adminAi, 'AI answers', 'Lets Claude answer questions the FAQ can’t, within per-account and daily limits.')}
      <dl class="ta-kv"><dt>Guide right now</dt><dd>${st.guideEnabled ? ui.badge('Showing', 'good') : ui.badge('Hidden', 'neutral')}</dd>
      <dt>AI answers right now</dt><dd>${ui.badge(modeLabel[0], modeLabel[1])}</dd>
      <dt>Environment</dt><dd>${st.production ? 'Production' : 'Preview / development'}${st.production ? ` · AI approval variable ${st.productionApproved ? ui.badge('Set', 'good') : ui.badge('Not set — AI stays off', 'warn')}` : ''}</dd>
      <dt>API key</dt><dd>${st.keyConfigured ? ui.badge('Configured', 'good') : ui.badge('Not configured', 'neutral')}</dd></dl></div>` });
    const usageRows = r.usage || [];
    const totalCost = usageRows.reduce((a, x) => a + Number(x.cost_microusd || 0), 0);
    const totalReq = usageRows.reduce((a, x) => a + Number(x.requests || 0), 0);
    const usage = ui.card({ title: 'AI usage and cost (30 days)', flush: true, body: (r.usage === null ? ui.empty('Not available', 'Apply the AI Guide migration to start tracking.') : `<div class="ta-kpis">${ui.kpi({ label: 'AI requests', value: fmt(totalReq) })}${ui.kpi({ label: 'AI cost', value: '$' + (totalCost / 1e6).toFixed(2) })}</div>`
      + ui.table([{ label: 'Result' }, { label: 'Requests', className: 'ta-num' }, { label: 'Tokens in / out', className: 'ta-num' }, { label: 'Cost', className: 'ta-num' }, { label: 'Avg time', className: 'ta-num' }], usageRows.map((x) => [e(x.status), fmt(x.requests), `${fmt(x.input_tokens)} / ${fmt(x.output_tokens)}`, '$' + (Number(x.cost_microusd) / 1e6).toFixed(4), `${fmt(x.avg_latency_ms)} ms`]), { emptyTitle: 'No AI requests yet' })) });
    const statusTable = ui.card({ title: 'Onboarding completion', description: 'All accounts that have opened the guide.', flush: true, body: ui.table([{ label: 'Account type' }, { label: 'Status' }, { label: 'Accounts', className: 'ta-num' }], (r.byStatus || []).map((x) => [e(x.audience), e(String(x.status).replace('_', ' ')), fmt(x.n)]), { emptyTitle: 'Nobody has opened the guide yet' }) });
    // Drop-off: per step, how many viewed it vs. paused or skipped there.
    const agg = {};
    for (const x of r.dropOff || []) { const k = `${x.audience}:${x.step_key}`; agg[k] = agg[k] || { audience: x.audience, step: x.step_key, step_view: 0, step_done: 0, skip: 0, pause: 0 }; agg[k][x.event] = Number(x.n) || 0; }
    const drops = Object.values(agg).sort((a, b) => (b.skip + b.pause) - (a.skip + a.pause)).slice(0, 15);
    const dropTable = ui.card({ title: 'Where people stop (30 days)', description: 'Steps with the most pauses and skips first.', flush: true, body: ui.table([{ label: 'Step' }, { label: 'Viewed', className: 'ta-num' }, { label: 'Done', className: 'ta-num' }, { label: 'Paused', className: 'ta-num' }, { label: 'Skipped tour', className: 'ta-num' }], drops.map((x) => [`${e(x.step)}<span class="ta-sub">${e(x.audience)}</span>`, fmt(x.step_view), fmt(x.step_done), fmt(x.pause), fmt(x.skip)]), { emptyTitle: 'No walkthrough activity yet' }) });
    const outcomes = ui.card({ title: 'Does the guide help? (accounts created in the last 30 days)', description: 'Engaged = started the walkthrough. Correlation only: people who choose a tour may differ from people who don’t.', flush: true, body: ui.table([{ label: 'Group' }, { label: 'Accounts', className: 'ta-num' }, { label: 'Finished tour', className: 'ta-num' }, { label: 'Pros published', className: 'ta-num' }, { label: 'Pros paying', className: 'ta-num' }, { label: 'Business claims', className: 'ta-num' }, { label: 'Profile claims', className: 'ta-num' }], (r.outcomes || []).map((x) => [x.engaged ? 'Used the guide' : 'Didn’t use it', fmt(x.accounts), fmt(x.completed_tour), `${fmt(x.pros_published)} of ${fmt(x.pros)}`, `${fmt(x.pros_paying)} of ${fmt(x.pros)}`, fmt(x.business_claims), fmt(x.profile_claims)]), { emptyTitle: 'No new accounts in this window' }) });
    const qTable = ui.card({ title: 'Common questions (30 days)', description: 'Grouped by topic. Questions are stored without the account and with emails, phone numbers, links and long numbers removed.', flush: true, body: ui.table([{ label: 'Topic' }, { label: 'Account type' }, { label: 'Answered by' }, { label: 'Asked', className: 'ta-num' }], (r.questions || []).map((x) => [e(x.intent || '(no FAQ match)'), e(x.audience), e(x.source), fmt(x.n)]), { emptyTitle: 'No questions yet' })
      + ((r.unanswered || []).length ? `<div class="ta-pad"><p><strong>Recent questions without an FAQ answer</strong> — candidates for new FAQ entries:</p><ul>${r.unanswered.map((x) => `<li>${e(x.question_redacted)} <span class="ta-sub">${e(x.audience)} · ${e(ui.date(x.created_at))}</span></li>`).join('')}</ul></div>` : '') });
    const contentRows = tours.allSteps().map((s) => {
      const o = overrides[`${s.audience}:${s.key}`];
      return `<details class="ta-guide-step"><summary><strong>${e(o ? o.title : s.title)}</strong> <span class="ta-sub">${e(s.audience)} · ${e(s.key)}${o ? ' · edited' : ''}</span></summary>
        <form method="POST" action="/admin/ai-guide/content" class="ta-stack">${csrf}<input type="hidden" name="audience" value="${e(s.audience)}"><input type="hidden" name="step" value="${e(s.key)}">
        <label>Title<input name="title" maxlength="80" required value="${e(o ? o.title : s.title)}"></label>
        <label>Text<textarea name="body" maxlength="400" rows="3" required>${e(o ? o.body : s.body)}</textarea></label>
        <div><button class="ta-btn ta-btn-sm" type="submit" name="op" value="save">Save wording</button>${o ? ' <button class="ta-btn ta-btn-sm ta-btn-ghost" type="submit" name="op" value="reset">Restore original</button>' : ''}</div></form></details>`;
    }).join('');
    const content = ui.card({ title: 'Walkthrough wording', description: 'Edit what each step says. Steps, pages and highlights stay as built; only the words change.', body: contentRows });
    const body = ui.header({ title: 'AI Guide', description: 'Onboarding walkthroughs, setup checklists and the help assistant. Walkthroughs and checklists never use AI.' })
      + `<div class="ta-cols-2">${switches}${usage}</div>` + statusTable + dropTable + outcomes + qTable + content;
    send(ctx.res, adminLayout('ai-guide', { title: 'AI Guide', currentUser: ctx.currentUser, session: ctx.session, body, query: ctx.query }));
  });

  router.post('/admin/ai-guide/settings', async (ctx) => {
    if (!requireAdmin(ctx)) return;
    const key = String(ctx.body.key || '');
    if (!['guide_enabled', 'ai_answers_enabled'].includes(key)) return redirect(ctx.res, '/admin/ai-guide?error=' + encodeURIComponent('Unknown setting.'));
    try { store.setSetting(key, ctx.body.value === '1', ctx.currentUser.id); flags.clearCache(); }
    catch (err) { console.error('[ai-guide] setting failed', String(err && err.code || 'Error')); return redirect(ctx.res, '/admin/ai-guide?error=' + encodeURIComponent('Could not save. Is the AI Guide migration applied?')); }
    redirect(ctx.res, '/admin/ai-guide?success=' + encodeURIComponent('Saved. Other servers pick this up within 30 seconds.'));
  });

  router.post('/admin/ai-guide/content', async (ctx) => {
    if (!requireAdmin(ctx)) return;
    const audience = String(ctx.body.audience || ''); const step = String(ctx.body.step || '');
    if (!tours.allSteps().some((s) => s.audience === audience && s.key === step)) return redirect(ctx.res, '/admin/ai-guide?error=' + encodeURIComponent('Unknown step.'));
    const clean = (v, max) => String(v || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
    try {
      if (ctx.body.op === 'reset') store.resetContent(audience, step);
      else {
        const title = clean(ctx.body.title, 80); const text = clean(ctx.body.body, 400);
        if (!title || !text) return redirect(ctx.res, '/admin/ai-guide?error=' + encodeURIComponent('Title and text are both required.'));
        store.saveContent(audience, step, title, text, ctx.currentUser.id);
      }
    } catch (err) { console.error('[ai-guide] content failed', String(err && err.code || 'Error')); return redirect(ctx.res, '/admin/ai-guide?error=' + encodeURIComponent('Could not save the wording.')); }
    redirect(ctx.res, '/admin/ai-guide?success=' + encodeURIComponent('Wording saved.'));
  });
};

module.exports.publicState = publicState;
