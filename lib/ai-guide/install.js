'use strict';
// Adds the AI Guide's stylesheet, mount point and script to pages for signed-in accounts when the guide is on.
// Wraps layout() the same way the billing banner does, so no page template changes. The script is a same-origin
// file (no inline JavaScript), so it fits the Content Security Policy being introduced in PR #333.
const { escapeHtml } = require('../util');
const flags = require('./flags');

const ASSET_VERSION = '2026-12-09a';

function guideMarkup(currentUser, session) {
  if (!currentUser || !session || !session.csrf_token) return '';
  let on = false;
  try { on = flags.guideEnabled(); } catch (_) { on = false; }
  if (!on) return '';
  return `<link rel="stylesheet" href="/ai-guide.css?v=${ASSET_VERSION}" /><div id="tovara-guide" data-csrf="${escapeHtml(session.csrf_token)}" hidden></div><script src="/ai-guide.js?v=${ASSET_VERSION}" defer></script>`;
}

function installAiGuide(layoutModule) {
  if (!layoutModule || typeof layoutModule.layout !== 'function' || layoutModule.__aiGuideInstalled) return;
  const base = layoutModule.layout;
  layoutModule.layout = (args) => {
    const extra = guideMarkup(args && args.currentUser, args && args.session);
    return base(extra ? { ...args, body: String((args && args.body) || '') + extra } : args);
  };
  layoutModule.__aiGuideInstalled = true;
}

module.exports = { installAiGuide, guideMarkup, ASSET_VERSION };
