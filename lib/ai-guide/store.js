'use strict';
// Database access for the AI Guide. Every query is bounded and keyed by the signed-in account's own id; nothing
// here accepts a user id from the browser.
const crypto = require('node:crypto');
const db = require('../../db');

const FRESH = 'WITH fresh_read AS (SELECT 1) ';
const STATUSES = ['not_started', 'active', 'paused', 'skipped', 'completed'];
const EVENTS = ['start', 'step_view', 'step_done', 'skip', 'pause', 'resume', 'replay', 'complete', 'dismiss', 'ask', 'helpful', 'not_helpful'];
const KEY_RE = /^[a-z][a-z0-9_]{0,59}$/;
const cleanKey = (k) => (KEY_RE.test(String(k || '')) ? String(k) : '');
const arr = (v) => (Array.isArray(v) ? v : typeof v === 'string' && v.startsWith('{') ? v.slice(1, -1).split(',').filter(Boolean).map((x) => x.replace(/^"|"$/g, '')) : []);
const obj = (v) => { if (!v) return {}; if (typeof v === 'string') { try { return JSON.parse(v) || {}; } catch { return {}; } } return v; };

function getProgress(userId) {
  const row = db.prepare(FRESH + 'SELECT * FROM ai_guide_progress WHERE user_id = ?').get(Number(userId));
  if (!row) return null;
  return { ...row, completed_steps: arr(row.completed_steps), dismissed: arr(row.dismissed), preferences: obj(row.preferences) };
}

// Creates or updates the account's row. Only known fields, validated here, are written.
function saveProgress(userId, audience, patch) {
  const cur = getProgress(userId) || { audience, audience_source: 'derived', status: 'not_started', current_step: '', completed_steps: [], dismissed: [], preferences: {}, tour_version: 1 };
  const next = {
    audience: patch.audience || cur.audience || audience,
    audience_source: patch.audience_source || cur.audience_source || 'derived',
    status: STATUSES.includes(patch.status) ? patch.status : cur.status,
    current_step: patch.current_step !== undefined ? cleanKey(patch.current_step) : cur.current_step,
    completed_steps: [...new Set((patch.completed_steps || cur.completed_steps).map(cleanKey).filter(Boolean))].slice(0, 60),
    dismissed: [...new Set((patch.dismissed || cur.dismissed).map(cleanKey).filter(Boolean))].slice(0, 60),
    preferences: patch.preferences || cur.preferences || {},
    tour_version: Number(patch.tour_version || cur.tour_version) || 1,
  };
  const startedNow = next.status === 'active' && cur.status !== 'active';
  const completedNow = next.status === 'completed' && cur.status !== 'completed';
  db.prepare(`INSERT INTO ai_guide_progress (user_id, audience, audience_source, status, current_step, completed_steps, dismissed, preferences, tour_version, started_at, completed_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?::text[], ?::text[], ?::jsonb, ?, CASE WHEN ? THEN CURRENT_TIMESTAMP END, CASE WHEN ? THEN CURRENT_TIMESTAMP END, CURRENT_TIMESTAMP)
    ON CONFLICT (user_id) DO UPDATE SET audience = EXCLUDED.audience, audience_source = EXCLUDED.audience_source, status = EXCLUDED.status,
      current_step = EXCLUDED.current_step, completed_steps = EXCLUDED.completed_steps, dismissed = EXCLUDED.dismissed,
      preferences = EXCLUDED.preferences, tour_version = EXCLUDED.tour_version,
      started_at = COALESCE(ai_guide_progress.started_at, EXCLUDED.started_at),
      completed_at = CASE WHEN EXCLUDED.status = 'completed' THEN COALESCE(EXCLUDED.completed_at, ai_guide_progress.completed_at) ELSE ai_guide_progress.completed_at END,
      updated_at = CURRENT_TIMESTAMP`)
    .run(Number(userId), next.audience, next.audience_source, next.status, next.current_step, next.completed_steps, next.dismissed, JSON.stringify(next.preferences), next.tour_version, startedNow, completedNow);
  return { ...cur, ...next };
}

function event(userId, audience, name, stepKey = '') {
  if (!EVENTS.includes(name)) return;
  try { db.prepare('INSERT INTO ai_guide_events (user_id, audience, event, step_key) VALUES (?, ?, ?, ?)').run(Number(userId) || null, audience, name, cleanKey(stepKey)); }
  catch (err) { console.error('[ai-guide] event failed', String(err && err.code || 'Error')); }
}

// Requests in the last hour by this account (all asks, FAQ or AI). Durable across serverless instances.
function asksLastHour(userId) {
  return Number((db.prepare(FRESH + "SELECT COUNT(*) AS n FROM ai_guide_events WHERE user_id = ? AND event = 'ask' AND created_at >= CURRENT_TIMESTAMP - INTERVAL '1 hour'").get(Number(userId)) || {}).n) || 0;
}

// Questions are stored without the account and with personal details removed.
function redact(text) {
  return String(text || '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]')
    .replace(/\bhttps?:\/\/\S+|\bwww\.\S+/gi, '[link]')
    .replace(/(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/g, '[phone]')
    .replace(/\b\d{4,}\b/g, '[number]')
    .replace(/\s+/g, ' ').trim().slice(0, 200);
}
function recordQuestion(audience, intent, source, question) {
  try { db.prepare('INSERT INTO ai_guide_questions (audience, intent, source, question_redacted) VALUES (?, ?, ?, ?)').run(audience, cleanKey(intent), source, redact(question)); }
  catch (err) { console.error('[ai-guide] question log failed', String(err && err.code || 'Error')); }
}

// ---- admin-edited walkthrough wording (cached 30 s per instance) ------------------------------------------------
let contentCache = { at: 0, map: null };
function contentOverrides() {
  if (contentCache.map && Date.now() - contentCache.at < 30000) return contentCache.map;
  const map = {};
  try { for (const r of db.prepare(FRESH + 'SELECT audience, step_key, title, body FROM ai_guide_content').all() || []) map[`${r.audience}:${r.step_key}`] = { title: r.title, body: r.body }; } catch (_) { /* table missing → built-in text */ }
  contentCache = { at: Date.now(), map };
  return map;
}
function saveContent(audience, stepKey, title, body, adminId) {
  db.prepare(`INSERT INTO ai_guide_content (audience, step_key, title, body, updated_by) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (audience, step_key) DO UPDATE SET title = EXCLUDED.title, body = EXCLUDED.body, updated_by = EXCLUDED.updated_by, updated_at = CURRENT_TIMESTAMP`).run(audience, stepKey, title, body, Number(adminId) || null);
  contentCache = { at: 0, map: null };
}
function resetContent(audience, stepKey) {
  db.prepare('DELETE FROM ai_guide_content WHERE audience = ? AND step_key = ?').run(audience, stepKey);
  contentCache = { at: 0, map: null };
}
function setSetting(key, value, adminId) {
  db.prepare(`INSERT INTO ai_guide_settings (key, value, updated_by) VALUES (?, ?, ?)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = CURRENT_TIMESTAMP`).run(key, Boolean(value), Number(adminId) || null);
}

// ---- answer cache ------------------------------------------------------------------------------------------------
const cacheKey = (parts) => crypto.createHash('sha256').update(parts.join('\u0001')).digest('hex');
function cacheGet(key) {
  try { const r = db.prepare(FRESH + 'SELECT answer_json FROM ai_guide_answer_cache WHERE cache_key = ? AND expires_at > CURRENT_TIMESTAMP').get(key); return r ? obj(r.answer_json) : null; }
  catch (_) { return null; }
}
function cachePut(key, answer, days = 7) {
  try {
    db.prepare(`INSERT INTO ai_guide_answer_cache (cache_key, answer_json, expires_at) VALUES (?, ?::jsonb, CURRENT_TIMESTAMP + make_interval(days => CAST(? AS integer)))
      ON CONFLICT (cache_key) DO UPDATE SET answer_json = EXCLUDED.answer_json, created_at = CURRENT_TIMESTAMP, expires_at = EXCLUDED.expires_at`).run(key, JSON.stringify(answer), days);
    // Bounded cleanup so the table can't grow without limit.
    db.prepare('DELETE FROM ai_guide_answer_cache WHERE cache_key IN (SELECT cache_key FROM ai_guide_answer_cache WHERE expires_at <= CURRENT_TIMESTAMP LIMIT 100)').run();
  } catch (_) { /* cache is best-effort */ }
}

// ---- admin reporting (aggregates only) ------------------------------------------------------------------------------
function adminReport(days = 30) {
  const d = Math.max(1, Math.min(365, Number(days) || 30));
  const q = (sql, ...a) => { try { return db.prepare(FRESH + sql).all(...a) || []; } catch (_) { return null; } };
  const byStatus = q('SELECT audience, status, COUNT(*) AS n FROM ai_guide_progress GROUP BY audience, status ORDER BY audience, status');
  const dropOff = q(`SELECT audience, step_key, event, COUNT(*) AS n FROM ai_guide_events WHERE event IN ('skip', 'pause', 'step_view', 'step_done')
      AND created_at >= CURRENT_TIMESTAMP - make_interval(days => CAST(? AS integer)) AND step_key <> '' GROUP BY audience, step_key, event`, d);
  const questions = q(`SELECT audience, intent, source, COUNT(*) AS n FROM ai_guide_questions WHERE created_at >= CURRENT_TIMESTAMP - make_interval(days => CAST(? AS integer))
      GROUP BY audience, intent, source ORDER BY n DESC LIMIT 25`, d);
  const unanswered = q(`SELECT question_redacted, audience, created_at FROM ai_guide_questions WHERE source IN ('fallback', 'ai')
      AND created_at >= CURRENT_TIMESTAMP - make_interval(days => CAST(? AS integer)) ORDER BY created_at DESC LIMIT 15`, d);
  const usage = q(`SELECT status, COUNT(*) AS requests, COALESCE(SUM(input_tokens),0) AS input_tokens, COALESCE(SUM(output_tokens),0) AS output_tokens,
      COALESCE(SUM(cost_microusd),0) AS cost_microusd, COALESCE(ROUND(AVG(latency_ms)),0) AS avg_latency_ms FROM ai_usage
      WHERE feature = 'ai_guide' AND created_at >= CURRENT_TIMESTAMP - make_interval(days => CAST(? AS integer)) GROUP BY status ORDER BY status`, d);
  // Outcomes: accounts created in the window, split by whether they engaged with the guide (started it at all).
  const outcomes = q(`WITH recent AS (SELECT u.id, u.role FROM users u WHERE u.created_at >= CURRENT_TIMESTAMP - make_interval(days => CAST(? AS integer))),
      g AS (SELECT r.id, r.role, (gp.status IN ('active', 'paused', 'completed')) AS engaged, (gp.status = 'completed') AS completed FROM recent r LEFT JOIN ai_guide_progress gp ON gp.user_id = r.id)
    SELECT COALESCE(g.engaged, FALSE) AS engaged, COUNT(*) AS accounts,
      COUNT(*) FILTER (WHERE g.completed) AS completed_tour,
      COUNT(*) FILTER (WHERE g.role = 'pro') AS pros,
      COUNT(*) FILTER (WHERE g.role = 'pro' AND EXISTS (SELECT 1 FROM pro_profiles p WHERE p.user_id = g.id AND p.onboarding_completed = 1)) AS pros_published,
      COUNT(*) FILTER (WHERE g.role = 'pro' AND EXISTS (SELECT 1 FROM pro_profiles p JOIN subscriptions s ON s.pro_id = p.id WHERE p.user_id = g.id AND s.status = 'active')) AS pros_paying,
      COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM shop_claims c WHERE c.claimant_user_id = g.id)) AS business_claims,
      COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM profile_claims c WHERE c.claimant_user_id = g.id)) AS profile_claims
    FROM g GROUP BY COALESCE(g.engaged, FALSE) ORDER BY engaged DESC`, d);
  return { days: d, byStatus, dropOff, questions, unanswered, usage, outcomes };
}

module.exports = { getProgress, saveProgress, event, asksLastHour, redact, recordQuestion, contentOverrides, saveContent, resetContent, setSetting, cacheKey, cacheGet, cachePut, adminReport, STATUSES, EVENTS, cleanKey };
