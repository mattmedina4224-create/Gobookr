'use strict';
// Admin → Tovara Guide: switches, walkthrough text, completion and drop-off, AI usage and cost, common questions,
// and how guided accounts compare on profile completion, business pages and subscriptions.
// Admin only. Reports are aggregates; questions are shown without any account details (they were already
// scrubbed of emails, phone numbers and links when saved).
const db = require('../db');
const { send, redirect } = require('../lib/http');
const { escapeHtml: e } = require('../lib/util');
const { requireAdmin } = require('../lib/admin');
const { adminLayout } = require('../lib/admin-shell');
const ui = require('../lib/admin-ui');
const Guide = require('../lib/guide');
const GuideAI = require('../lib/guide-ai');

const FRESH = 'WITH fresh_read AS (SELECT 1) ';
const { fmt } = ui;
const safe = (fn, fallback) => { try { return fn(); } catch (err) { console.error('[admin-guide]', String(err && err.code || err && err.name || 'Error')); return fallback; } };
// Fresh (uncached) reads; a query that already starts with a WITH clause gets the marker CTE added to it.
const fresh = (sql) => (/^\s*WITH\s/i.test(sql) ? sql.replace(/^\s*WITH\s/i, 'WITH fresh_read AS (SELECT 1), ') : FRESH + sql);
const all = (sql, ...a) => safe(() => db.prepare(fresh(sql)).all(...a), []);
const one = (sql, ...a) => safe(() => db.prepare(fresh(sql)).get(...a) || {}, {});
const pct = (a, b) => (Number(b) ? `${Math.round((100 * Number(a)) / Number(b))}%` : '—');
const render = (ctx, body) => send(ctx.res, adminLayout('guide', { title: 'Tovara Guide', currentUser: ctx.currentUser, session: ctx.session, body, query: ctx.query }));
const back = (ctx, msg, type = 'success') => redirect(ctx.res, `/admin/guide?${type === 'error' ? 'error' : 'success'}=${encodeURIComponent(msg)}`);

function funnel(days) {
  const rows = all(`SELECT account_type, event, COUNT(DISTINCT user_id)::int AS people FROM guide_events WHERE created_at > CURRENT_TIMESTAMP - make_interval(days => ?) GROUP BY 1, 2`, days);
  const by = {};
  for (const r of rows) (by[r.account_type] ||= {})[r.event] = Number(r.people) || 0;
  return by;
}
function dropOff() {
  return all(`SELECT account_type, NULLIF(current_step, '') AS step, status, COUNT(*)::int AS people FROM onboarding_progress
    WHERE status IN ('active', 'paused', 'skipped') AND updated_at < CURRENT_TIMESTAMP - INTERVAL '1 day' GROUP BY 1, 2, 3 ORDER BY people DESC LIMIT 15`);
}
function stepDone(days) {
  return all(`SELECT account_type, step, COUNT(DISTINCT user_id)::int AS people FROM guide_events WHERE event = 'step_done' AND step <> '' AND created_at > CURRENT_TIMESTAMP - make_interval(days => ?) GROUP BY 1, 2 ORDER BY 1, people DESC`, days);
}
// Accounts created in the window: those who used the guide vs those who didn't. Correlation, not proof of cause.
function outcomes(days) {
  return {
    pro: one(`WITH c AS (SELECT u.id, p.id AS pro_id, p.onboarding_completed, s.status AS sub, (g.user_id IS NOT NULL AND g.status IN ('active', 'paused', 'completed')) AS guided
        FROM users u JOIN pro_profiles p ON p.user_id = u.id LEFT JOIN subscriptions s ON s.pro_id = p.id LEFT JOIN onboarding_progress g ON g.user_id = u.id
        WHERE u.created_at > CURRENT_TIMESTAMP - make_interval(days => ?))
      SELECT COUNT(*) FILTER (WHERE guided)::int AS g, COUNT(*) FILTER (WHERE guided AND onboarding_completed = 1)::int AS g_done, COUNT(*) FILTER (WHERE guided AND sub IN ('active', 'trialing'))::int AS g_sub,
        COUNT(*) FILTER (WHERE NOT guided)::int AS n, COUNT(*) FILTER (WHERE NOT guided AND onboarding_completed = 1)::int AS n_done, COUNT(*) FILTER (WHERE NOT guided AND sub IN ('active', 'trialing'))::int AS n_sub FROM c`, days),
    business: one(`WITH c AS (SELECT DISTINCT ON (u.id) u.id, s.profile_published_at, (g.user_id IS NOT NULL AND g.status IN ('active', 'paused', 'completed')) AS guided
        FROM users u JOIN shops s ON s.owner_user_id = u.id AND s.claim_status = 'claimed' LEFT JOIN onboarding_progress g ON g.user_id = u.id
        WHERE u.created_at > CURRENT_TIMESTAMP - make_interval(days => ?) ORDER BY u.id, s.id)
      SELECT COUNT(*) FILTER (WHERE guided)::int AS g, COUNT(*) FILTER (WHERE guided AND profile_published_at IS NOT NULL)::int AS g_done,
        COUNT(*) FILTER (WHERE NOT guided)::int AS n, COUNT(*) FILTER (WHERE NOT guided AND profile_published_at IS NOT NULL)::int AS n_done FROM c`, days),
    claims: one(`SELECT COUNT(*) FILTER (WHERE g.user_id IS NOT NULL)::int AS g, COUNT(*) FILTER (WHERE g.user_id IS NULL)::int AS n FROM shop_claims c LEFT JOIN onboarding_progress g ON g.user_id = c.claimant_user_id
      WHERE c.requested_at > CURRENT_TIMESTAMP - make_interval(days => ?)`, days),
  };
}

module.exports = function (router) {
  router.get('/admin/guide', async (ctx) => {
    if (!requireAdmin(ctx)) return;
    const days = [7, 30, 90].includes(Number(ctx.query.days)) ? Number(ctx.query.days) : 30;
    const s = Guide.settings();
    if (!s.available) {
      return render(ctx, ui.header({ title: 'Tovara Guide', description: 'Onboarding and in-product help for customers, professionals and business owners.' })
        + ui.card({ title: 'Not set up yet', body: ui.empty('Database migration needed', 'Run db/migrations/20261209_tovara_guide.sql in Supabase to turn on the guide. Until then it stays hidden and nothing else changes.', 'settings') }));
    }
    const csrf = ctx.session ? ctx.session.csrf_token : '';
    const aiMode = GuideAI.mode(s);
    const keySet = Boolean(String(process.env.ANTHROPIC_API_KEY || '').trim());
    const prodBlocked = process.env.VERCEL_ENV === 'production' && process.env.GUIDE_AI_PRODUCTION_APPROVED !== '1';
    const toggle = (key, on, label) => `<form method="POST" action="/admin/guide/settings" class="ta-inline-form">${ui.csrfField(csrf)}<input type="hidden" name="key" value="${key}" /><input type="hidden" name="value" value="${on ? '0' : '1'}" /><button class="ta-btn ${on ? 'ta-btn-ghost' : ''}" type="submit">${on ? 'Turn off' : 'Turn on'} ${e(label)}</button></form>`;
    const switches = ui.card({ title: 'Switches', body: `<dl class="ta-kv">
        <dt>Setup guide</dt><dd>${s.guide ? ui.badge('On', 'good') : ui.badge('Off', 'neutral')} ${toggle('guide_enabled', s.guide, 'guide')}</dd>
        <dt>AI answers</dt><dd>${aiMode === 'live' ? ui.badge('Live', 'good') : aiMode === 'demo' ? ui.badge('Preview samples', 'accent') : ui.badge('Off', 'neutral')} ${toggle('ai_enabled', s.ai, 'AI answers')}</dd>
        <dt>GUIDE_AI_ENABLED</dt><dd>${process.env.GUIDE_AI_ENABLED === '1' ? ui.badge('Set', 'good') : ui.badge('Not set', 'neutral')}</dd>
        <dt>API key in this environment</dt><dd>${keySet ? ui.badge('Configured', 'good') : ui.badge('Not configured', 'neutral')}</dd>
        <dt>Production approval</dt><dd>${prodBlocked ? ui.badge('Not approved: AI stays off in production', 'warn') : process.env.VERCEL_ENV === 'production' ? ui.badge('Approved', 'good') : ui.badge('Not production', 'neutral')}</dd>
      </dl><p class="ta-muted">Common questions are always answered from fixed help text with no AI. AI only phrases answers to other questions, from the same help text, within the limits below.</p>` });

    const f = funnel(days);
    const funnelRows = Guide.TYPES.map((t) => { const x = f[t] || {}; const shown = x.welcome_shown || 0; return [
      `<strong>${e(Guide.TYPE_LABELS[t])}</strong>`, fmt(shown), `${fmt(x.started || 0)} <span class="ta-muted">${pct(x.started || 0, shown)}</span>`, `${fmt(x.skipped || 0)} <span class="ta-muted">${pct(x.skipped || 0, shown)}</span>`,
      `${fmt(x.completed || 0)} <span class="ta-muted">${pct(x.completed || 0, x.started || 0)}</span>`, fmt(x.question || 0)]; });
    const funnelCard = ui.card({ title: 'Onboarding funnel', description: `People in the last ${days} days. Completion is out of people who started.`, flush: true,
      body: ui.table([{ label: 'Account type' }, { label: 'Welcome shown', className: 'ta-num' }, { label: 'Started', className: 'ta-num' }, { label: 'Skipped', className: 'ta-num' }, { label: 'Completed', className: 'ta-num' }, { label: 'Asked a question', className: 'ta-num' }], funnelRows) });

    const stepTitle = (t, id) => ((Guide.STEPS[t] || []).find((x) => x.id === id) || {}).title || id || 'Before the first step';
    const drop = dropOff();
    const dropCard = ui.card({ title: 'Where people stop', description: 'Unfinished guides with no activity for a day, by the step they were on.', flush: true,
      body: ui.table([{ label: 'Account type' }, { label: 'Step' }, { label: 'Status' }, { label: 'People', className: 'ta-num' }], drop.map((r) => [e(Guide.TYPE_LABELS[r.account_type] || r.account_type), e(stepTitle(r.account_type, r.step)), e(r.status), fmt(r.people)]), { emptyTitle: 'No drop-offs yet' }) });
    const steps = stepDone(days);
    const stepsCard = ui.card({ title: 'Steps completed in the guide', description: 'Field steps also count when people complete them outside the tour; this shows completions made during the guide.', flush: true,
      body: ui.table([{ label: 'Account type' }, { label: 'Step' }, { label: 'People', className: 'ta-num' }], steps.map((r) => [e(Guide.TYPE_LABELS[r.account_type] || r.account_type), e(stepTitle(r.account_type, r.step)), fmt(r.people)]), { emptyTitle: 'Nothing yet' }) });

    const o = outcomes(days);
    const outCard = ui.card({ title: 'Guided vs not guided', description: `Accounts created in the last ${days} days. This shows correlation, not proof that the guide caused the difference.`, flush: true,
      body: ui.table([{ label: 'Measure' }, { label: 'Used the guide', className: 'ta-num' }, { label: 'Didn’t', className: 'ta-num' }], [
        ['Professionals who finished setup', `${pct(o.pro.g_done, o.pro.g)} <span class="ta-muted">of ${fmt(o.pro.g || 0)}</span>`, `${pct(o.pro.n_done, o.pro.n)} <span class="ta-muted">of ${fmt(o.pro.n || 0)}</span>`],
        ['Professionals on a trial or paid plan', `${pct(o.pro.g_sub, o.pro.g)}`, `${pct(o.pro.n_sub, o.pro.n)}`],
        ['Business owners who published their page', `${pct(o.business.g_done, o.business.g)} <span class="ta-muted">of ${fmt(o.business.g || 0)}</span>`, `${pct(o.business.n_done, o.business.n)} <span class="ta-muted">of ${fmt(o.business.n || 0)}</span>`],
        ['Business claims submitted', fmt(o.claims.g || 0), fmt(o.claims.n || 0)],
      ]) });

    const usage = one(`SELECT COUNT(*) FILTER (WHERE status = 'ok')::int AS ok, COUNT(*) FILTER (WHERE status = 'blocked')::int AS blocked, COUNT(*) FILTER (WHERE status IN ('error', 'timeout', 'invalid_output'))::int AS failed,
      COALESCE(SUM(cost_microusd), 0)::bigint AS cost, COALESCE(SUM(input_tokens), 0)::bigint AS tin, COALESCE(SUM(output_tokens), 0)::bigint AS tout FROM ai_usage WHERE feature = 'guide_assistant' AND created_at > CURRENT_TIMESTAMP - make_interval(days => ?)`, days);
    const asked = one(`SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE answered_by = 'faq')::int AS faq, COUNT(*) FILTER (WHERE answered_by = 'ai')::int AS ai FROM guide_questions WHERE created_at > CURRENT_TIMESTAMP - make_interval(days => ?)`, days);
    const L = GuideAI.LIMITS;
    const usageCard = `<div class="ta-kpis">${[
      ui.kpi({ label: 'Questions asked', value: fmt(asked.total || 0), note: `${pct(asked.faq, asked.total)} answered from help text, ${pct(asked.ai, asked.total)} by AI` }),
      ui.kpi({ label: 'AI requests', value: fmt(usage.ok || 0), note: `${fmt(usage.blocked || 0)} stopped by limits · ${fmt(usage.failed || 0)} failed` }),
      ui.kpi({ label: 'AI cost', value: '$' + (Number(usage.cost || 0) / 1e6).toFixed(2), note: usage.ok ? `about $${(Number(usage.cost) / 1e6 / Number(usage.ok)).toFixed(5)} per answer` : `Last ${days} days` }),
    ].join('')}</div>` + ui.card({ title: 'AI limits', body: `<dl class="ta-kv"><dt>Per person</dt><dd>${L.perHour()} an hour, ${L.perDay()} a day, ${L.cooldownSeconds()} seconds apart</dd><dt>Guide budget</dt><dd>$${(L.guideDailyMicrousd() / 1e6).toFixed(2)} a day</dd><dt>All AI features</dt><dd>$${(L.siteDailyMicrousd() / 1e6).toFixed(2)} a day</dd><dt>Answer length</dt><dd>Up to 350 tokens</dd></dl><p class="ta-muted">Change limits with the GUIDE_AI_* environment variables in Vercel.</p>` });

    const topics = all(`SELECT intent, COUNT(*)::int AS n FROM guide_questions WHERE intent <> '' AND intent <> 'cached' AND created_at > CURRENT_TIMESTAMP - make_interval(days => ?) GROUP BY 1 ORDER BY n DESC LIMIT 10`, days);
    const unmatched = all(`SELECT account_type, question, answered_by, created_at FROM guide_questions WHERE answered_by <> 'faq' AND created_at > CURRENT_TIMESTAMP - make_interval(days => ?) ORDER BY created_at DESC LIMIT 15`, days);
    const qCard = ui.card({ title: 'Common questions', description: 'Topics answered from help text, and recent questions it didn’t cover. Questions are stored without names and with emails, phone numbers and links removed, for 90 days.', flush: true,
      body: ui.table([{ label: 'Help topic' }, { label: 'Times asked', className: 'ta-num' }], topics.map((r) => [e(r.intent), fmt(r.n)]), { emptyTitle: 'No questions yet' })
        + ui.table([{ label: 'Not covered by help text' }, { label: 'Account type' }, { label: 'Answered by' }, { label: 'When' }], unmatched.map((r) => [e(r.question), e(Guide.TYPE_LABELS[r.account_type] || ''), e(r.answered_by === 'ai' ? 'AI' : 'Fallback'), e(ui.ago ? ui.ago(r.created_at) : '')]), { emptyTitle: 'Every question matched the help text' }) });

    const content = Object.fromEntries(Guide.TYPES.map((t) => [t, safe(() => Object.fromEntries(db.prepare('SELECT step, title, body, hidden FROM guide_content WHERE account_type = ?').all(t).map((r) => [r.step, r])), {})]));
    const editor = ui.card({ title: 'Walkthrough text', description: 'Edit a step’s title or text, or hide it. Leave a field blank to use the default. Order, links and completion rules are fixed in code.', body: Guide.TYPES.map((t) => `<details style="border-top:1px solid var(--gb-line);padding:10px 0"><summary><strong>${e(Guide.TYPE_LABELS[t])}</strong> <span class="ta-muted">${Guide.STEPS[t].length} steps${Object.keys(content[t]).length ? `, ${Object.keys(content[t]).length} edited` : ''}</span></summary>` +
      Guide.STEPS[t].map((st) => { const o = content[t][st.id] || {}; return `<form method="POST" action="/admin/guide/content" class="tg-admin-step" style="border-top:1px solid var(--gb-line);padding:12px 0">${ui.csrfField(csrf)}
        <input type="hidden" name="account_type" value="${t}" /><input type="hidden" name="step" value="${e(st.id)}" />
        <div class="field"><label for="t-${t}-${e(st.id)}">Title <span class="ta-muted">(${e(st.id)}${st.requires && !st.requires() ? ', feature off here' : ''})</span></label><input id="t-${t}-${e(st.id)}" name="title" maxlength="80" value="${e(o.title || '')}" placeholder="${e(st.title)}" /></div>
        <div class="field"><label for="b-${t}-${e(st.id)}">Text</label><textarea id="b-${t}-${e(st.id)}" name="body" maxlength="600" rows="2" placeholder="${e(st.body)}">${e(o.body || '')}</textarea></div>
        <label style="display:inline-flex;gap:6px;align-items:center;margin-right:12px"><input type="checkbox" name="hidden" value="1"${o.hidden ? ' checked' : ''} /> Hide this step</label><button class="ta-btn ta-btn-ghost" type="submit">Save</button></form>`; }).join('') + '</details>').join('') });

    const periods = [7, 30, 90].map((d) => `<a class="ta-btn ${d === days ? '' : 'ta-btn-ghost'}" href="/admin/guide?days=${d}">${d} days</a>`).join(' ');
    render(ctx, ui.header({ title: 'Tovara Guide', description: 'Onboarding and in-product help for customers, professionals and business owners.', actions: periods })
      + `<div class="ta-cols-2"><div>${switches}</div><div>${usageCard}</div></div>` + funnelCard + `<div class="ta-cols-2"><div>${dropCard}</div><div>${stepsCard}</div></div>` + outCard + qCard + editor);
  });

  router.post('/admin/guide/settings', async (ctx) => {
    if (!requireAdmin(ctx)) return;
    const key = String(ctx.body.key || '');
    if (!['guide_enabled', 'ai_enabled'].includes(key)) return back(ctx, 'Unknown setting.', 'error');
    try { Guide.setSetting(key, ctx.body.value === '1', ctx.currentUser.id); } catch (_) { return back(ctx, 'That setting couldn’t be saved.', 'error'); }
    console.log(JSON.stringify({ evt: 'admin_guide_setting', key, value: ctx.body.value === '1', by: ctx.currentUser.id }));
    back(ctx, key === 'ai_enabled' ? `AI answers ${ctx.body.value === '1' ? 'switched on (still subject to the environment settings)' : 'switched off'}.` : `Guide ${ctx.body.value === '1' ? 'switched on' : 'switched off'}.`);
  });

  router.post('/admin/guide/content', async (ctx) => {
    if (!requireAdmin(ctx)) return;
    const type = String(ctx.body.account_type || ''); const step = String(ctx.body.step || '');
    if (!Guide.TYPES.includes(type) || !(Guide.STEPS[type] || []).some((s) => s.id === step)) return back(ctx, 'Unknown step.', 'error');
    const clean = (v, n) => String(v || '').replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
    try {
      db.prepare(`INSERT INTO guide_content (account_type, step, title, body, hidden, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT (account_type, step) DO UPDATE SET title = EXCLUDED.title, body = EXCLUDED.body, hidden = EXCLUDED.hidden, updated_by = EXCLUDED.updated_by, updated_at = CURRENT_TIMESTAMP`)
        .run(type, step, clean(ctx.body.title, 80), clean(ctx.body.body, 600), ctx.body.hidden === '1', ctx.currentUser.id);
    } catch (_) { return back(ctx, 'That step couldn’t be saved.', 'error'); }
    back(ctx, 'Walkthrough text saved.');
  });
};
