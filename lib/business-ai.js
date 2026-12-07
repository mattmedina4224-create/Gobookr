'use strict';
// AI Business Assistant for My Business. Five tools: description draft, listing suggestions, marketing captions,
// analytics explanation and discovery tips.
//
// Safety rules:
// - Off unless switched on: live calls need ANTHROPIC_API_KEY *and* BUSINESS_AI_ENABLED=1. Previews can use
//   AI_PROVIDER=demo (never in production), which returns clearly labelled sample output built from the facts.
// - Grounded: the model only receives facts loaded from this business's own records and is told to use nothing
//   else. Drafts that mention numbers not in those facts are flagged for the owner.
// - Nothing changes without the owner: drafts are stored as pending; only a description draft can be applied,
//   and only when the owner presses Apply (after editing it if they like).
// - Limits: per-business monthly and hourly caps, a cooldown, and the site-wide daily spending ceiling shared
//   with other AI features (AI_DAILY_BUDGET_CENTS). Every request is logged in ai_usage with its cost.

const db = require('../db');
const AI = require('./ai/anthropic');

const FRESH = 'WITH fresh_read AS (SELECT 1) ';
const FEATURE = 'business_assistant';
class InputError extends Error {}
const envInt = (name, fallback) => { const n = Number.parseInt(String(process.env[name] || ''), 10); return Number.isFinite(n) && n >= 0 ? n : fallback; };
const LIMITS = { monthly: () => envInt('AI_BUSINESS_MONTHLY', 20), perHour: () => envInt('AI_BUSINESS_PER_HOUR', 6), cooldownSeconds: () => envInt('AI_BUSINESS_COOLDOWN_SECONDS', 15) };
const dailyBudgetMicrousd = () => envInt('AI_DAILY_BUDGET_CENTS', 500) * 10000;
const TABS = ['profile', 'settings', 'photos', 'services', 'team', 'recruiting'];

const KINDS = {
  description: { label: 'Business description', applies: true },
  listing_tips: { label: 'Listing suggestions' },
  captions: { label: 'Marketing captions' },
  analytics: { label: 'Analytics explained' },
  discovery: { label: 'Discovery tips' },
};

// live | demo | off, for business features specifically.
function mode() {
  const m = AI.providerMode();
  if (m === 'live') return process.env.BUSINESS_AI_ENABLED === '1' ? 'live' : 'off';
  return m;
}

// ---- facts: everything the model is allowed to know ----------------------------------------------------------
function facts(shop, { profile, team, completion, analytics }) {
  const accepted = (team || []).filter((m) => m.status === 'accepted');
  const fmtPrice = (s) => (s.price_cents == null ? null : `$${(Number(s.price_cents) / 100).toFixed(Number(s.price_cents) % 100 ? 2 : 0)}${s.price_type === 'from' ? '+' : ''}`);
  return {
    business: { name: shop.name, tagline: shop.tagline || '', city: shop.city, state: shop.state, neighborhood: shop.neighborhood || '', description: String(shop.description || '').slice(0, 1500),
      has_booking_link: Boolean(shop.booking_url), has_website: Boolean(shop.website_url), has_phone: Boolean(shop.phone), has_hours: Object.keys(shop.hours || {}).length > 0,
      published: Boolean(shop.profile_published_at), specialties_listed: Array.isArray(shop.specialties) ? shop.specialties.slice(0, 12) : [], amenities: Array.isArray(shop.amenities) ? shop.amenities.slice(0, 12) : [] },
    service_types: (profile.categories || []).slice(0, 12),
    services: (profile.services || []).slice(0, 25).map((s) => ({ name: s.name, price: fmtPrice(s), minutes: s.duration_minutes || null })),
    photos: { logo: Boolean(shop.logo_url), cover: Boolean(shop.cover_url), gallery_count: (profile.photos || []).length },
    team: { members_on_page: accepted.length, member_names: accepted.slice(0, 20).map((m) => m.business_name).filter(Boolean) },
    setup_missing: (completion.next || []).map((i) => i.label),
    analytics_last_30_days: analytics && analytics.ok ? { business_page_views: analytics.views30, booking_link_clicks: analytics.clicks30, views_last_7_days: analytics.views7, clicks_last_7_days: analytics.clicks7, counting_since: analytics.firstAt ? new Date(analytics.firstAt).toISOString().slice(0, 10) : null } : 'unavailable',
    not_known_to_tovara: ['appointments or bookings completed', 'revenue', 'customer counts', 'staff licenses or qualifications beyond what is listed', 'reviews of the business'],
  };
}

const SYSTEM = `You help the owner of a beauty or personal-care business improve their Tovara business page.
Use ONLY the facts in the JSON you are given. Never invent or estimate customer counts, bookings, appointments,
revenue, ratings, reviews, awards, licenses, certifications, years in business, staff qualifications, prices,
services, hours or anything else that is not in the facts. If something useful is missing, say the owner could add it.
Booking-link clicks are people leaving for a booking site, not confirmed bookings. Write in plain, warm, specific
English, sentence case, no hashtags spam, no emojis unless asked. Keep claims modest and verifiable.`;

const SCHEMAS = {
  description: { type: 'object', properties: { draft: { type: 'string', description: 'Business description, 80-160 words, only from the facts.' }, notes: { type: 'array', items: { type: 'string' }, description: 'Up to 3 short notes on facts the owner could add to make it stronger.' } }, required: ['draft'] },
  listing_tips: { type: 'object', properties: { tips: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, why: { type: 'string' }, tab: { type: 'string', enum: TABS } }, required: ['title', 'why', 'tab'] } } }, required: ['tips'] },
  captions: { type: 'object', properties: { captions: { type: 'array', items: { type: 'object', properties: { channel: { type: 'string', enum: ['Instagram', 'Facebook', 'Google Business Profile', 'Text message'] }, text: { type: 'string' } }, required: ['channel', 'text'] } } }, required: ['captions'] },
  analytics: { type: 'object', properties: { summary: { type: 'string' }, points: { type: 'array', items: { type: 'string' } } }, required: ['summary', 'points'] },
  discovery: { type: 'object', properties: { tips: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, why: { type: 'string' } }, required: ['title', 'why'] } } }, required: ['tips'] },
};
const ASK = {
  description: 'Write a business description for the page, using only the facts.',
  listing_tips: 'Suggest up to 5 specific improvements to this listing, most useful first, each pointing to the section (tab) where the owner can make it.',
  captions: 'Write 3 short marketing captions (one each for Instagram, Facebook and Google Business Profile) about the owner\'s topic. Only promote details the owner gave or that are in the facts. Mention the Tovara page link as {{LINK}}.',
  analytics: 'Explain these analytics in plain language for the owner: what the numbers mean, what they do not show, and 2-3 sensible next steps. Do not speculate about causes you cannot know.',
  discovery: 'Give up to 5 practical tips to help customers find this business on Tovara and search engines, based on what is missing or thin in the facts.',
};

// ---- limits & usage ------------------------------------------------------------------------------------------
function allowance(shopId) {
  const used = Number((db.prepare(FRESH + `SELECT COUNT(*)::int AS n FROM ai_usage WHERE feature = ? AND pro_id IS NULL AND detail LIKE ? AND status IN ('ok', 'invalid_output') AND created_at >= date_trunc('month', CURRENT_TIMESTAMP)`).get(FEATURE, `shop:${Number(shopId)} %`) || {}).n) || 0;
  const limit = LIMITS.monthly();
  if (used >= limit) return { allowed: false, used, limit, reason: 'You’ve used this month’s AI requests for this business. They reset on the 1st.' };
  const last = db.prepare(FRESH + `SELECT created_at FROM ai_usage WHERE feature = ? AND detail LIKE ? AND status <> 'blocked' ORDER BY created_at DESC LIMIT 1`).get(FEATURE, `shop:${Number(shopId)} %`);
  if (last && Date.now() - new Date(last.created_at).getTime() < LIMITS.cooldownSeconds() * 1000) return { allowed: false, used, limit, reason: 'Please wait a few seconds before asking again.' };
  const hour = Number((db.prepare(FRESH + `SELECT COUNT(*)::int AS n FROM ai_usage WHERE feature = ? AND detail LIKE ? AND status <> 'blocked' AND created_at >= CURRENT_TIMESTAMP - INTERVAL '1 hour'`).get(FEATURE, `shop:${Number(shopId)} %`) || {}).n) || 0;
  if (hour >= LIMITS.perHour()) return { allowed: false, used, limit, reason: 'That’s a lot of requests in an hour. Please try again later.' };
  const spent = Number((db.prepare(FRESH + "SELECT COALESCE(SUM(cost_microusd), 0) AS c FROM ai_usage WHERE created_at >= date_trunc('day', CURRENT_TIMESTAMP)").get() || {}).c) || 0;
  if (spent >= dailyBudgetMicrousd()) return { allowed: false, used, limit, reason: 'AI requests are paused for today across Tovara. Please try again tomorrow.' };
  return { allowed: true, used, limit };
}
function record({ shopId, userId, kind, status, model = '', inputTokens = 0, outputTokens = 0, costMicrousd = 0, latencyMs = 0, note = '' }) {
  try {
    db.prepare(`INSERT INTO ai_usage (user_id, pro_id, feature, model, status, detail, input_tokens, output_tokens, cost_microusd, latency_ms) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(userId || null, FEATURE, String(model).slice(0, 80), status, `shop:${Number(shopId)} ${kind}${note ? ' ' + note : ''}`.slice(0, 300), inputTokens | 0, outputTokens | 0, Math.ceil(costMicrousd) || 0, latencyMs | 0);
  } catch (err) { console.error('[business-ai] usage record failed', String(err && err.code || err && err.name || 'Error')); }
  console.log(JSON.stringify({ evt: 'ai_request', feature: FEATURE, kind, status, model, inputTokens, outputTokens, costMicrousd, latencyMs }));
}

// ---- grounding check -----------------------------------------------------------------------------------------
// Numbers in the output must appear somewhere in the facts. Anything else is flagged for the owner.
function ungroundedNumbers(text, f) {
  const known = new Set((JSON.stringify(f).match(/\d+(?:\.\d+)?/g) || []));
  return [...new Set((String(text).match(/\d+(?:[.,]\d+)?%?/g) || []).map((x) => x.replace(/[,%]/g, '')))].filter((n) => !known.has(n) && !/^(1|2|3)$/.test(n));
}
const textOf = (out) => JSON.stringify(out);

// ---- demo provider (previews only) ---------------------------------------------------------------------------
function demo(kind, f, input) {
  const b = f.business; const place = [b.neighborhood, b.city].filter(Boolean).join(', ');
  const types = f.service_types.length ? f.service_types.join(', ').replace(/_/g, ' ') : 'personal care';
  switch (kind) {
    case 'description': return { draft: `${b.name} is a ${types} business in ${place || b.state}.${f.services.length ? ` Services include ${f.services.slice(0, 4).map((s) => s.name).join(', ')}.` : ''}${f.team.members_on_page ? ` Meet the team on this page and book with the professional who suits you.` : ''}${b.has_booking_link ? ' Book online with the Book button.' : ''}`, notes: f.setup_missing.slice(0, 3).map((m) => `Consider: ${m.toLowerCase()}.`) };
    case 'listing_tips': return { tips: f.setup_missing.slice(0, 5).map((m) => ({ title: m, why: 'Complete pages give customers more reasons to choose you.', tab: /photo|logo|cover/i.test(m) ? 'photos' : /service/i.test(m) ? 'services' : /team/i.test(m) ? 'team' : /address|hours|link|publish/i.test(m) ? 'settings' : 'profile' })) };
    case 'captions': return { captions: ['Instagram', 'Facebook', 'Google Business Profile'].map((channel) => ({ channel, text: `${input.topic ? input.topic.replace(/\.$/, '') + ' at ' : 'New on Tovara: '}${b.name}${place ? ` in ${place}` : ''}. See our services and book: {{LINK}}` })) };
    case 'analytics': { const a = f.analytics_last_30_days; return a === 'unavailable' ? { summary: 'Analytics are unavailable right now.', points: [] } : { summary: `In the last 30 days your business page had ${a.business_page_views} views and ${a.booking_link_clicks} booking-link clicks.`, points: ['Booking-link clicks are people leaving for your booking site; Tovara can’t see whether they booked.', 'Share your page link to bring in more visitors.'] }; }
    case 'discovery': return { tips: [...(f.photos.gallery_count < 4 ? [{ title: 'Add more photos of your space and work', why: 'Listings with photos look complete in search results.' }] : []), ...(f.services.length < 3 ? [{ title: 'List your main services', why: 'Customers search by service name.' }] : []), { title: 'Link your Tovara page from Instagram and Google', why: 'Links from places customers already look help them find you.' }] };
    default: return {};
  }
}

// ---- run one tool --------------------------------------------------------------------------------------------
async function run({ shop, userId, kind, input = {}, context }) {
  if (!KINDS[kind]) throw new InputError('Unknown assistant tool.');
  const m = mode();
  if (m === 'off') throw new InputError('The AI Assistant isn’t switched on yet.');
  const a = allowance(shop.id);
  if (!a.allowed) { record({ shopId: shop.id, userId, kind, status: 'blocked', note: 'limit' }); throw new InputError(a.reason); }
  const topic = String(input.topic || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 300);
  if (kind === 'captions' && topic.length < 3) throw new InputError('Tell the assistant what the post is about, like “new Saturday hours” or “we added lash lifts”.');
  const f = facts(shop, context);
  let output; let meta = { model: m === 'demo' ? 'demo' : '', inputTokens: 0, outputTokens: 0, costMicrousd: 0, latencyMs: 0 };
  if (m === 'demo') {
    output = demo(kind, f, { topic });
  } else {
    try {
      const res = await AI.callTool({ system: SYSTEM, prompt: `${ASK[kind]}${kind === 'captions' ? `\nOwner's topic (their words): ${JSON.stringify(topic)}` : ''}\n\nFacts (JSON):\n${JSON.stringify(f)}`,
        toolName: `business_${kind}`, toolDescription: `Return the ${KINDS[kind].label.toLowerCase()}.`, schema: SCHEMAS[kind], maxTokens: 1200 });
      output = res.output; meta = res;
    } catch (err) {
      record({ shopId: shop.id, userId, kind, status: err.code === 'timeout' ? 'timeout' : err.code === 'invalid_output' ? 'invalid_output' : 'error', model: err.model || '', inputTokens: err.inputTokens, outputTokens: err.outputTokens, costMicrousd: err.costMicrousd, latencyMs: err.latencyMs });
      throw new InputError('The assistant couldn’t answer just now. Nothing was changed. Please try again in a minute.');
    }
  }
  const flagged = ungroundedNumbers(textOf(output), { ...f, topic });
  record({ shopId: shop.id, userId, kind, status: 'ok', ...meta });
  const row = db.prepare(`INSERT INTO business_ai_drafts (shop_id, user_id, kind, provider, input_topic, output_json, flagged) VALUES (?, ?, ?, ?, ?, ?::jsonb, ?) RETURNING id`)
    .get(shop.id, userId, kind, m, topic, JSON.stringify(output), flagged.join(','));
  return { id: row.id, output, flagged, mode: m };
}

// ---- drafts ---------------------------------------------------------------------------------------------------
function drafts(shopId) {
  return db.prepare(FRESH + `SELECT id, kind, provider, input_topic, output_json, flagged, status, created_at, decided_at FROM business_ai_drafts WHERE shop_id = ? ORDER BY (status = 'pending') DESC, created_at DESC LIMIT 20`).all(shopId);
}
// Applying is the owner's approval. Only description drafts can change the page, and only the description.
function applyDescription(shop, userId, draftId, text) {
  const draft = db.prepare(FRESH + "SELECT id FROM business_ai_drafts WHERE id = ? AND shop_id = ? AND kind = 'description' AND status = 'pending'").get(Number(draftId), shop.id);
  if (!draft) throw new InputError('That draft was already used or dismissed.');
  const clean = String(text || '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, 3000);
  if (clean.length < 20) throw new InputError('The description is too short.');
  const ok = db.prepare("UPDATE shops SET description = ?, profile_updated_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_user_id = ? AND claim_status = 'claimed' RETURNING id").get(clean, shop.id, userId);
  if (!ok) throw new InputError('You do not manage this business.');
  db.prepare("UPDATE business_ai_drafts SET status = 'applied', decided_at = CURRENT_TIMESTAMP WHERE id = ? AND shop_id = ?").run(draft.id, shop.id);
}
function dismiss(shopId, draftId) {
  return db.prepare("UPDATE business_ai_drafts SET status = 'dismissed', decided_at = CURRENT_TIMESTAMP WHERE id = ? AND shop_id = ? AND status = 'pending' RETURNING id").get(Number(draftId), shopId);
}

module.exports = { InputError, KINDS, TABS, LIMITS, mode, facts, allowance, run, drafts, applyDescription, dismiss, ungroundedNumbers, SYSTEM, demo };
