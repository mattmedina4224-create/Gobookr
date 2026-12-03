'use strict';

// Per-user limits, a global daily spending ceiling and cost tracking for every AI request.
// Counts live in Postgres (ai_usage) so they hold across serverless instances.

const db = require('../../db');
const { getSubscription, isTrialActive } = require('../subscription');

function envInt(name, fallback) {
  const n = Number.parseInt(String(process.env[name] || ''), 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

const LIMITS = {
  profile_builder: {
    freeMonthly: () => envInt('AI_PROFILE_FREE_MONTHLY', 3),
    proMonthly: () => envInt('AI_PROFILE_PRO_MONTHLY', 30),
    perHour: () => envInt('AI_PROFILE_PER_HOUR', 6),
    cooldownSeconds: () => envInt('AI_PROFILE_COOLDOWN_SECONDS', 20),
  },
};
// Whole-site ceiling across every user, in US cents per day. Default $5/day.
function dailyBudgetMicrousd() { return envInt('AI_DAILY_BUDGET_CENTS', 500) * 10000; }

function planFor(proId) {
  const sub = getSubscription(proId);
  if (sub && (sub.status === 'active' || isTrialActive(sub))) return 'pro';
  return 'free';
}

function countSince(userId, feature, sinceSql) {
  const row = db.prepare(`SELECT COUNT(*) AS n FROM ai_usage WHERE user_id = ? AND feature = ? AND status IN ('ok', 'invalid_output') AND created_at >= ${sinceSql}`).get(userId, feature);
  return Number(row && row.n) || 0;
}

// Returns { allowed, reason, plan, used, limit }. Only successful (billable) requests count toward the monthly limit.
function checkAllowance({ userId, proId, feature }) {
  const rules = LIMITS[feature];
  if (!rules) throw new Error('Unknown AI feature');
  const plan = planFor(proId);
  const limit = plan === 'pro' ? rules.proMonthly() : rules.freeMonthly();
  const used = countSince(userId, feature, "date_trunc('month', CURRENT_TIMESTAMP)");
  const base = { plan, used, limit };
  if (used >= limit) return { ...base, allowed: false, reason: plan === 'pro' ? 'You have used this month’s AI suggestions. They reset on the 1st.' : 'You have used this month’s free AI suggestions. Tovara Professional includes more.' };
  const recent = db.prepare(`SELECT created_at FROM ai_usage WHERE user_id = ? AND feature = ? AND status <> 'blocked' ORDER BY created_at DESC LIMIT 1`).get(userId, feature);
  if (recent) {
    const last = new Date(recent.created_at).getTime();
    if (Number.isFinite(last) && Date.now() - last < rules.cooldownSeconds() * 1000) return { ...base, allowed: false, reason: 'Please wait a few seconds before asking again.' };
  }
  const hourly = db.prepare(`SELECT COUNT(*) AS n FROM ai_usage WHERE user_id = ? AND feature = ? AND status <> 'blocked' AND created_at >= CURRENT_TIMESTAMP - INTERVAL '1 hour'`).get(userId, feature);
  if ((Number(hourly && hourly.n) || 0) >= rules.perHour()) return { ...base, allowed: false, reason: 'That’s a lot of requests in an hour. Please try again later.' };
  const spent = db.prepare(`SELECT COALESCE(SUM(cost_microusd), 0) AS c FROM ai_usage WHERE created_at >= date_trunc('day', CURRENT_TIMESTAMP)`).get();
  if ((Number(spent && spent.c) || 0) >= dailyBudgetMicrousd()) return { ...base, allowed: false, reason: 'AI suggestions are paused for today. Please try again tomorrow.', budget: true };
  return { ...base, allowed: true };
}

function record({ userId, proId, feature, status, model = '', detail = '', inputTokens = 0, outputTokens = 0, costMicrousd = 0, latencyMs = 0 }) {
  db.prepare(`INSERT INTO ai_usage (user_id, pro_id, feature, model, status, detail, input_tokens, output_tokens, cost_microusd, latency_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(userId || null, proId || null, feature, String(model).slice(0, 80), status, String(detail).slice(0, 300), Math.max(0, inputTokens | 0), Math.max(0, outputTokens | 0), Math.max(0, Math.ceil(costMicrousd) || 0), Math.max(0, latencyMs | 0));
  // One structured line per request for log-based monitoring. No prompt or profile content.
  console.log(JSON.stringify({ evt: 'ai_request', feature, status, model, inputTokens, outputTokens, costMicrousd, latencyMs, detail: String(detail).slice(0, 80) }));
}

function summary(days = 30) {
  const d = Math.max(1, Math.min(365, Number(days) || 30));
  return db.prepare(`SELECT feature, status, COUNT(*) AS requests, COALESCE(SUM(input_tokens),0) AS input_tokens, COALESCE(SUM(output_tokens),0) AS output_tokens, COALESCE(SUM(cost_microusd),0) AS cost_microusd, COALESCE(ROUND(AVG(latency_ms)),0) AS avg_latency_ms FROM ai_usage WHERE created_at >= CURRENT_TIMESTAMP - make_interval(days => CAST(? AS integer)) GROUP BY feature, status ORDER BY feature, status`).all(d);
}

module.exports = { checkAllowance, record, summary, planFor, LIMITS, dailyBudgetMicrousd };
