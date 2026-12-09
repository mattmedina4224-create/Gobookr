'use strict';
// Tovara Guide endpoints. Signed-in only, the person's own guide only, CSRF-checked by the server for every POST
// (the browser sends the session's _csrf in the JSON body). Responses are never cached.
const Guide = require('../lib/guide');
const GuideAI = require('../lib/guide-ai');

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify(body));
}
const signedIn = (ctx) => { if (ctx.currentUser) return true; json(ctx.res, 401, { error: 'Sign in to use the guide.' }); return false; };

// Per-instance burst limit for the guide's own endpoints (the AI has its own database-backed limits).
const hits = new Map();
function burst(userId, limit = 60) {
  const now = Date.now(); const key = String(userId);
  const list = (hits.get(key) || []).filter((t) => now - t < 60000);
  list.push(now); hits.set(key, list);
  if (hits.size > 5000) hits.clear();
  return list.length <= limit;
}

module.exports = function (router) {
  router.get('/api/guide/state', async (ctx) => {
    if (!signedIn(ctx)) return;
    const settingsRow = Guide.settings();
    let state;
    try { state = Guide.stateFor(ctx.currentUser, { settingsRow, aiMode: GuideAI.mode(settingsRow) === 'off' ? 'off' : 'on' }); }
    catch (err) { console.error('[guide] state failed', String(err && err.code || err && err.name || 'Error')); state = { enabled: false }; }
    json(ctx.res, 200, state);
  });

  router.post('/api/guide', async (ctx) => {
    if (!signedIn(ctx)) return;
    if (!burst(ctx.currentUser.id)) return json(ctx.res, 429, { error: 'Too many requests. Please wait a moment.' });
    const s = Guide.settings();
    if (!s.available || !s.guide) return json(ctx.res, 404, { error: 'The guide is switched off.' });
    const body = ctx.body || {};
    if (body.action === 'seen') { Guide.markWelcomeShown(ctx.currentUser, body.device); return json(ctx.res, 200, { ok: true }); }
    const result = Guide.act(ctx.currentUser, body);
    json(ctx.res, result.ok ? 200 : 400, result);
  });

  router.post('/api/guide/ask', async (ctx) => {
    if (!signedIn(ctx)) return;
    if (!burst(ctx.currentUser.id, 20)) return json(ctx.res, 429, { error: 'Too many questions at once. Please wait a moment.' });
    const settingsRow = Guide.settings();
    if (!settingsRow.available || !settingsRow.guide) return json(ctx.res, 404, { error: 'The guide is switched off.' });
    let state;
    try { state = Guide.stateFor(ctx.currentUser, { settingsRow }); } catch (_) { state = { enabled: false }; }
    if (!state.enabled) return json(ctx.res, 404, { error: 'The guide is switched off.' });
    const out = await GuideAI.ask({ user: ctx.currentUser, type: state.type, question: String((ctx.body || {}).question || ''), stepsDone: state.steps.filter((x) => x.done).map((x) => x.id), settingsRow });
    if (out.error) return json(ctx.res, 400, out);
    Guide.logEvent(ctx.currentUser.id, state.type, 'question', '', '');
    json(ctx.res, 200, out);
  });
};
