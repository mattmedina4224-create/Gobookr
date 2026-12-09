'use strict';
// Switches for the Tovara AI Guide. Everything is off unless switched on.
//
//   Guide (walkthroughs, checklists, help answers from the built-in FAQ — no AI):
//     on when an administrator turns it on in Admin › AI tools › AI Guide, or AI_GUIDE_ENABLED=1 (previews).
//   AI answers (Claude, only for questions the FAQ can't answer):
//     needs the guide on, AND the admin "AI answers" switch (or AI_GUIDE_AI_ENABLED=1 in previews), AND a
//     provider (ANTHROPIC_API_KEY, or AI_PROVIDER=demo outside production), AND — in production only —
//     AI_GUIDE_AI_PRODUCTION_APPROVED=1. Without that last variable AI answers can't run in production even if
//     someone flips the admin switch, so production stays deterministic until the owner approves.
//
// Admin switches are read from Postgres and kept for 30 seconds per instance, so a change reaches every
// instance within half a minute without a database read on every page view.
const db = require('../../db');
const AI = require('../ai/anthropic');

const TTL_MS = 30000;
let cache = { at: 0, values: null };

function readSettings() {
  if (cache.values && Date.now() - cache.at < TTL_MS) return cache.values;
  let values = { guide_enabled: false, ai_answers_enabled: false };
  try {
    const rows = db.prepare('WITH fresh_read AS (SELECT 1) SELECT key, value FROM ai_guide_settings').all();
    for (const r of rows || []) if (Object.hasOwn(values, r.key)) values[r.key] = r.value === true || r.value === 't' || r.value === 1;
  } catch (_) {
    // Table missing (migration not applied yet) or database unavailable: treat as off.
    values = { guide_enabled: false, ai_answers_enabled: false };
  }
  cache = { at: Date.now(), values };
  return values;
}
function clearCache() { cache = { at: 0, values: null }; }

const isProduction = () => process.env.VERCEL_ENV === 'production';

function guideEnabled() {
  if (process.env.AI_GUIDE_ENABLED === '0') return false; // emergency kill switch
  if (process.env.AI_GUIDE_ENABLED === '1') return true;
  return readSettings().guide_enabled;
}

// live | demo | off — the mode the assistant will actually use for AI answers.
function aiMode() {
  if (!guideEnabled()) return 'off';
  const switchedOn = process.env.AI_GUIDE_AI_ENABLED === '1' || readSettings().ai_answers_enabled;
  if (!switchedOn) return 'off';
  if (isProduction() && process.env.AI_GUIDE_AI_PRODUCTION_APPROVED !== '1') return 'off';
  return AI.providerMode(); // live | demo (never in production) | off
}

function status() {
  const s = readSettings();
  return {
    guideEnabled: guideEnabled(), aiMode: aiMode(), adminGuide: s.guide_enabled, adminAi: s.ai_answers_enabled,
    envGuide: process.env.AI_GUIDE_ENABLED || '', envAi: process.env.AI_GUIDE_AI_ENABLED || '',
    production: isProduction(), productionApproved: process.env.AI_GUIDE_AI_PRODUCTION_APPROVED === '1',
    keyConfigured: Boolean(String(process.env.ANTHROPIC_API_KEY || '').trim()),
  };
}

// Feature availability, so the guide never points at something switched off in this environment.
const features = () => ({
  businessTeams: process.env.BUSINESS_TEAMS_ENABLED === '1',
  businessAi: (() => { try { return require('../business-ai').mode() !== 'off'; } catch (_) { return false; } })(),
});

module.exports = { guideEnabled, aiMode, status, features, readSettings, clearCache, TTL_MS };
