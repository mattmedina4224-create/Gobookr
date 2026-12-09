'use strict';
// Tovara Guide: onboarding and an in-product walkthrough for customers, independent professionals and
// business owners.
//
// Everything that decides what someone sees is deterministic and lives here: which guide applies, the steps,
// whether each step is already done (read from the person's real records, never estimated), where each step
// links, and the answers to common questions. AI is optional and only phrases answers (see lib/guide-ai.js).
//
// Rules:
// - A step is only shown when the feature behind it is switched on in this environment.
// - Completion is computed from saved fields (photos, services, links...), so work done outside the tour counts.
// - Progress is stored per account, so it follows people across devices and sessions.
// - Nothing here changes a profile, a business, a subscription or a setting. Steps only link to the page where
//   the person makes the change themselves.

const db = require('../db');

const FRESH = 'WITH fresh_read AS (SELECT 1) ';
const TYPES = ['customer', 'pro', 'business'];
const TYPE_LABELS = { customer: 'Customer', pro: 'Independent professional', business: 'Business owner' };
const CATEGORY_LABELS = {
  barber: 'Barbers', stylist: 'Hairstylists', colorist: 'Colorists', nail_technician: 'Nail technicians', eyelash_technician: 'Lash artists',
  eyebrow_technician: 'Brow artists', waxing_specialist: 'Waxing', tattoo_artist: 'Tattoo artists', massage_therapist: 'Massage therapists',
  makeup_artist: 'Makeup artists', wedding_services: 'Wedding services',
};
const teamsEnabled = () => process.env.BUSINESS_TEAMS_ENABLED === '1';

// ---- steps ---------------------------------------------------------------------------------------------------
// kind: 'field'   → done when a saved field says so; counts toward profile completion.
//       'explore' → a feature tour; done when the person finishes that step (or already uses the feature).
// target: CSS selectors tried in order on the step's page. If none is on the page, the panel explains the
//         step on its own and offers the link, so a layout change never breaks the guide.
//         'legend=Text' finds the form group whose legend starts with Text.
const STEPS = {
  customer: [
    { id: 'categories', kind: 'explore', title: 'Pick what you’re looking for', body: 'Choose the services you care about. We’ll use them to point you to the right searches. You can change them any time.', href: '/dashboard/customer', target: [], choose: 'categories',
      done: (f) => f.prefs.categories.length > 0 },
    { id: 'search', kind: 'explore', title: 'Search near you', body: 'Search by service, name, city or ZIP. Results show real local professionals and businesses, closest first when you share your location.', href: (f) => searchHref(f), target: ['.gb-search-form', '.gb-search', '.gb-header-search'] },
    { id: 'filters', kind: 'explore', title: 'Narrow your results', body: 'Refine by service and city, or switch between professionals and businesses. Change the search and press Search to update the list.', href: (f) => searchHref(f), target: ['.gb-refine', '.gb-search-field'] },
    { id: 'portfolio', kind: 'explore', title: 'Look at their work', body: 'Open a profile to see photos of their work, services, prices they list and where they work. Profiles only show the professional’s own photos.', href: (f) => searchHref(f), target: ['.search-results-page .pro-card', '.search-results-page article', '.search-results-page'] },
    { id: 'favorites', kind: 'explore', title: 'Save favorites', body: 'Tap the heart on a profile to save it. Favorites are private: professionals only see a total number of saves, never who saved them.', href: '/dashboard/customer', target: ['.customer-favorites-section', '#favorites-heading'],
      done: (f) => f.counts.favorites > 0 },
    { id: 'booking', kind: 'explore', title: 'How booking works', body: 'Tovara doesn’t take bookings or payments. The Book button opens the professional’s own booking page (like Booksy, GlossGenius or Square), where you choose a time and pay them directly.', href: (f) => searchHref(f), target: [] },
    { id: 'follow', kind: 'explore', title: 'Follow for updates', body: 'Follow professionals to see their new work and openings in your Following feed.', href: '/following', target: ['.following-page h1', '.following-hero'],
      done: (f) => f.counts.follows > 0 },
    { id: 'local', kind: 'explore', title: 'Your local picks', body: 'See verified professionals near you for the services you picked. Every listing comes from Tovara’s directory; we never add sample listings or prices.', href: (f) => searchHref(f), target: ['.search-results-page'] },
  ],
  pro: [
    { id: 'claim', kind: 'field', title: 'Claim or create your profile', body: 'Your professional profile is connected to this account.', href: '/dashboard/pro/profile', target: [],
      done: (f) => Boolean(f.pro) },
    { id: 'basics', kind: 'field', title: 'Add your business basics', body: 'Your name, where you work, and your address, city and ZIP. This is how customers find you nearby.', href: '/dashboard/pro/onboarding?step=basics', target: ['#business_name', 'main form input:not([type=hidden])'],
      done: (f) => f.state.basicsDone },
    { id: 'specialties', kind: 'field', title: 'Choose your specialties', body: 'Pick every service type you offer so you appear in the right searches.', href: '/dashboard/pro/onboarding?step=categories', target: ['.setup-categories', 'main form'],
      done: (f) => f.counts.categories > 0 },
    { id: 'services', kind: 'field', title: 'List your services', body: 'Add the services you offer with your own prices and times. Leave a price blank rather than guessing.', href: '/dashboard/pro/onboarding?step=services', target: ['.setup-service', '.setup-add', 'main form'],
      done: (f) => f.counts.services > 0 },
    { id: 'bio', kind: 'field', title: 'Write your bio', body: 'A few sentences about your work, your experience and your price range.', href: '/dashboard/pro/onboarding?step=details', target: ['#bio', 'main form'],
      done: (f) => f.state.detailsDone },
    { id: 'headshot', kind: 'field', title: 'Add a headshot', body: 'Profiles with a clear photo of you feel more personal. Use your own photo.', href: '/dashboard/pro/profile', target: ['#profile-photo-form', '.pro-photo-form'],
      done: (f) => Boolean(f.pro && f.pro.profile_photo_url) },
    { id: 'portfolio', kind: 'field', title: 'Show your work', body: 'Upload photos of your own work. Customers look at these first.', href: '/dashboard/pro/portfolio', target: ['main form[action="/dashboard/pro/portfolio"]', '.portfolio-grid'],
      done: (f) => f.counts.photos > 0 },
    { id: 'booking', kind: 'field', title: 'Add your booking link', body: 'Paste the link to your booking page (Booksy, GlossGenius, Square, Vagaro and others). Your Book button opens it.', href: '/dashboard/pro/onboarding?step=booking', target: ['#booking_url', 'main form input:not([type=hidden])'],
      done: (f) => f.state.bookingDone },
    { id: 'social', kind: 'field', title: 'Link your socials', body: 'Add Instagram, TikTok, Facebook or your website so customers can see more.', href: '/dashboard/pro/onboarding?step=extras', target: ['#instagram_url', 'main form input:not([type=hidden])'],
      done: (f) => f.state.socialDone },
    { id: 'license', kind: 'field', title: 'Add your license', body: 'Enter your license number and state. Tovara checks it and shows a verified badge once it’s confirmed.', href: '/dashboard/pro/profile', target: ['#license_number', '.setup-license'],
      done: (f) => f.state.licenseDone },
    { id: 'analytics', kind: 'explore', title: 'See who’s finding you', body: 'Analytics shows profile views and Book button clicks. Clicks are people leaving for your booking page, not confirmed appointments.', href: '/dashboard/pro/analytics', target: ['main h1'] },
    { id: 'jobs', kind: 'explore', title: 'Find openings', body: 'Browse chairs, suites and jobs posted by businesses on Tovara, and keep a résumé ready to share.', href: '/dashboard/pro/jobs', target: ['main h1'] },
    { id: 'plan', kind: 'explore', title: 'Your Tovara Professional plan', body: 'Your profile is free to set up. Tovara Professional keeps it listed in search, with analytics and marketing tools: 30 days free, then $20 a month. Nothing is charged without your OK.', href: '/dashboard/pro/billing', target: ['main h1'],
      done: (f) => ['active', 'trialing'].includes(f.subscription) },
  ],
  business: [
    { id: 'claim', kind: 'field', title: 'Claim or add your business', body: 'Your business is connected to this account.', href: '/dashboard/shop', target: [],
      done: (f) => Boolean(f.shop), pending: (f) => Boolean(!f.shop && f.pendingShop) },
    { id: 'basics', kind: 'field', item: 'basics', title: 'Add your address and phone', body: 'So customers can find and contact you.', tab: 'settings', target: ['legend=Location and contact', 'input[name="phone"]'] },
    { id: 'about', kind: 'field', item: 'about', title: 'Describe your business', body: 'What you’re known for and what customers can expect. At least a few sentences.', tab: 'profile', target: ['legend=About', 'textarea[name="description"]'] },
    { id: 'hours', kind: 'field', item: 'hours', title: 'Set your hours', body: 'Opening hours for at least five days, including days you’re closed.', tab: 'settings', target: ['legend=Opening hours'] },
    { id: 'links', kind: 'field', item: 'links', title: 'Add your links', body: 'Your website, booking link or social accounts.', tab: 'settings', target: ['input[name="booking_url"]', 'legend=Social links'] },
    { id: 'logo', kind: 'field', item: 'logo', title: 'Upload your logo', body: 'Use your own logo file.', tab: 'photos', target: ['legend=Logo'] },
    { id: 'cover', kind: 'field', item: 'cover', title: 'Add a cover photo', body: 'A real photo of your space or work.', tab: 'photos', target: ['legend=Cover photo'] },
    { id: 'photos', kind: 'field', item: 'photos', title: 'Add photos', body: 'At least four photos of your space and your team’s work.', tab: 'photos', target: ['legend=Gallery'] },
    { id: 'services', kind: 'field', item: 'services', title: 'List your services', body: 'At least three services with your own prices.', tab: 'services', target: ['legend=Name and services', '.ta-pagehead'] },
    { id: 'team', kind: 'field', item: 'team', title: 'Invite your team', body: 'Invite the professionals who work with you so they appear on your page. Only you can invite or remove team members.', tab: 'team', target: ['#invite-emails', '.ta-pagehead'] },
    { id: 'publish', kind: 'field', item: 'publish', title: 'Publish your page', body: 'When you’re happy with it, publish your business page so customers can see it.', tab: 'settings', target: ['#publish', '.ta-pagehead'] },
    { id: 'dashboard', kind: 'explore', title: 'Find your way around', body: 'Use the menu to move between your profile, team, recruiting, analytics and settings. Your checklist on Overview shows what’s left.', tab: 'overview', target: ['#ta-sidebar'] },
    { id: 'jobs', kind: 'explore', title: 'Post a job or chair', body: 'Post openings for stylists, barbers and other professionals, and review applicants in one place.', tab: 'recruiting', target: ['.ta-pagehead'] },
    { id: 'analytics', kind: 'explore', title: 'Check your analytics', body: 'See business page views and Book button clicks. Clicks are people leaving for your booking site, not confirmed bookings.', tab: 'analytics', target: ['.ta-pagehead'] },
    { id: 'staff_plans', kind: 'explore', title: 'Staff subscriptions', body: 'You can choose to cover Tovara Professional for team members from My Team. Each one is optional and needs your confirmation at checkout.', tab: 'team', target: ['.ta-pagehead'], requires: teamsEnabled },
  ],
};

const searchHref = (f) => { const c = f.prefs.categories[0]; return c ? `/search?category=${encodeURIComponent(c)}` : '/search'; };

// ---- settings --------------------------------------------------------------------------------------------------
// The guide needs its tables (migration 20261209). Without them it stays hidden and nothing else changes.
function settings() {
  if (process.env.TOVARA_GUIDE === 'off') return { available: false, guide: false, ai: false };
  try {
    const rows = db.prepare('SELECT key, value FROM guide_settings').all();
    const map = Object.fromEntries(rows.map((r) => [r.key, r.value === true || r.value === 't' || r.value === 1]));
    return { available: true, guide: map.guide_enabled !== false, ai: map.ai_enabled === true };
  } catch (_) { return { available: false, guide: false, ai: false }; }
}
function setSetting(key, value, userId) {
  if (!['guide_enabled', 'ai_enabled'].includes(key)) throw new Error('unknown setting');
  db.prepare('INSERT INTO guide_settings (key, value, updated_by, updated_at) VALUES (?, ?, ?, CURRENT_TIMESTAMP) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = CURRENT_TIMESTAMP')
    .run(key, Boolean(value), userId || null);
}

// ---- facts: what the guide knows about this account, from its own records only ----------------------------------
function facts(user) {
  const one = (sql, ...a) => { try { return db.prepare(FRESH + sql).get(...a) || null; } catch (_) { return null; } };
  const shop = one("SELECT * FROM shops WHERE owner_user_id = ? AND claim_status = 'claimed' ORDER BY id LIMIT 1", user.id);
  const pendingShop = shop ? null : one("SELECT s.id FROM shop_claims c JOIN shops s ON s.id = c.shop_id WHERE c.claimant_user_id = ? AND c.status = 'pending' LIMIT 1", user.id);
  const pro = one('SELECT * FROM pro_profiles WHERE user_id = ? ORDER BY id LIMIT 1', user.id);
  const counts = { favorites: 0, follows: 0, categories: 0, services: 0, photos: 0, shopServices: 0, shopPhotos: 0, team: 0, pendingInvites: 0 };
  let subscription = '';
  if (pro) {
    const c = one(`SELECT (SELECT COUNT(*) FROM pro_categories WHERE pro_id = ?)::int AS categories, (SELECT COUNT(*) FROM services WHERE pro_id = ?)::int AS services,
      (SELECT COUNT(*) FROM portfolio_items WHERE pro_id = ? AND COALESCE(image_url, '') <> '')::int AS photos, (SELECT status FROM subscriptions WHERE pro_id = ? LIMIT 1) AS subscription`, pro.id, pro.id, pro.id, pro.id) || {};
    Object.assign(counts, { categories: Number(c.categories) || 0, services: Number(c.services) || 0, photos: Number(c.photos) || 0 });
    subscription = String(c.subscription || '');
  }
  if (shop) {
    const c = one(`SELECT (SELECT COUNT(*) FROM shop_services WHERE shop_id = ?)::int AS services, (SELECT COUNT(*) FROM shop_photos WHERE shop_id = ?)::int AS photos,
      (SELECT COUNT(*) FROM shop_team_members WHERE shop_id = ? AND status = 'accepted')::int AS team, (SELECT COUNT(*) FROM shop_team_members WHERE shop_id = ? AND status = 'pending')::int AS pending`, shop.id, shop.id, shop.id, shop.id) || {};
    Object.assign(counts, { shopServices: Number(c.services) || 0, shopPhotos: Number(c.photos) || 0, team: Number(c.team) || 0, pendingInvites: Number(c.pending) || 0 });
  }
  if (!pro && !shop) {
    const c = one('SELECT (SELECT COUNT(*) FROM customer_favorites WHERE customer_id = ?)::int AS favorites, (SELECT COUNT(*) FROM customer_follows WHERE customer_id = ?)::int AS follows', user.id, user.id) || {};
    Object.assign(counts, { favorites: Number(c.favorites) || 0, follows: Number(c.follows) || 0 });
  }
  return { user, shop, pendingShop, pro, counts, subscription, state: pro ? proState(pro, counts) : {}, shopCompletion: shop ? shopCompletion(shop, counts) : null };
}

// Same rules as the professional setup checklist (routes/onboarding.js), from the same fields.
function proState(p, counts) {
  const exp = p.years_experience !== null && p.years_experience !== undefined && String(p.years_experience).trim() !== '' && Number(p.years_experience) >= 0;
  return {
    basicsDone: Boolean(p.business_name && p.city && /^[A-Za-z]{2}$/.test(String(p.state || '').trim()) && p.workplace_name && p.street_address && /^\d{5}(?:-\d{4})?$/.test(String(p.zip_code || '').trim())),
    detailsDone: Boolean(p.bio && exp && (Number(p.price_min) > 0 || Number(p.price_max) > 0)),
    bookingDone: Boolean(p.booking_url),
    socialDone: Boolean(p.instagram_url || p.tiktok_url || p.facebook_url || p.website_url),
    licenseDone: Boolean(p.license_number && p.license_state),
    servicesDone: counts.services > 0,
    photosDone: counts.photos > 0,
  };
}
function shopCompletion(shop, counts) {
  const parse = (v) => { if (v && typeof v === 'object') return v; try { return JSON.parse(v || '{}') || {}; } catch (_) { return {}; } };
  const s = { ...shop, hours: parse(shop.hours), social_links: parse(shop.social_links) };
  return require('./shop-profile').completion(s, { services: counts.shopServices, photos: counts.shopPhotos, team: counts.team, pendingInvites: counts.pendingInvites });
}

// Which guide applies. Business owners (verified or with a pending claim) get the business guide; professionals,
// including staff on someone else's team, get the professional guide; everyone else is a customer. Staff never
// get the owner's guide, so it never points them at pages they can't use.
function accountType(f) {
  if (f.shop) return 'business';
  if (f.pro || (f.user && f.user.role === 'pro')) return 'pro';
  if (f.pendingShop) return 'business';
  return 'customer';
}

// ---- progress --------------------------------------------------------------------------------------------------
const EMPTY = { status: 'new', current_step: '', completed_steps: [], dismissed_steps: [], checklist_hidden: false, preferences: {}, replay_count: 0 };
function progress(userId) {
  try {
    const row = db.prepare(FRESH + 'SELECT * FROM onboarding_progress WHERE user_id = ?').get(userId);
    if (!row) return { ...EMPTY, exists: false };
    const arr = (v) => (Array.isArray(v) ? v : String(v || '').replace(/^\{|\}$/g, '').split(',').filter(Boolean));
    const prefs = row.preferences && typeof row.preferences === 'object' ? row.preferences : (() => { try { return JSON.parse(row.preferences || '{}'); } catch (_) { return {}; } })();
    return { ...row, completed_steps: arr(row.completed_steps), dismissed_steps: arr(row.dismissed_steps), checklist_hidden: row.checklist_hidden === true || row.checklist_hidden === 't', preferences: prefs, exists: true };
  } catch (_) { return { ...EMPTY, exists: false }; }
}

function overrides(type) {
  try { return Object.fromEntries(db.prepare('SELECT step, title, body, hidden FROM guide_content WHERE account_type = ?').all(type).map((r) => [r.step, r])); } catch (_) { return {}; }
}

function cleanPrefs(p) {
  const cats = Array.isArray(p && p.categories) ? p.categories.filter((c) => Object.hasOwn(CATEGORY_LABELS, c)).slice(0, 6) : [];
  return { categories: cats };
}

// Resolve the steps for one account: filtered to features that are on, with admin text, live completion and links.
function steps(type, f, prog, content = overrides(type)) {
  const shopTab = (tab) => (f.shop ? `/dashboard/shop?shop=${Number(f.shop.id)}${tab && tab !== 'overview' ? `&tab=${tab}` : ''}` : '/dashboard/shop');
  const items = f.shopCompletion ? Object.fromEntries(f.shopCompletion.items.map((i) => [i.key, i.done])) : {};
  // A business claim still under review: only the claim step applies until Tovara approves it.
  const base = type === 'business' && !f.shop ? STEPS.business.filter((s) => s.id === 'claim') : STEPS[type];
  return base.filter((s) => (!s.requires || s.requires()) && !(content[s.id] && content[s.id].hidden)).map((s) => {
    const o = content[s.id] || {};
    let done;
    if (s.item) done = Boolean(items[s.item]);
    else if (s.done) done = Boolean(s.done(f));
    if (s.kind === 'explore') done = Boolean(done) || prog.completed_steps.includes(s.id);
    return {
      id: s.id, kind: s.kind, title: o.title || s.title, body: o.body || s.body, choose: s.choose || null,
      href: s.tab ? shopTab(s.tab) : typeof s.href === 'function' ? s.href(f) : s.href,
      target: s.target || [], done: Boolean(done), pending: Boolean(s.pending && s.pending(f)), dismissed: prog.dismissed_steps.includes(s.id),
    };
  });
}

// The full state the browser needs. Contains only this account's own guide data.
function stateFor(user, { settingsRow = settings(), aiMode = 'off' } = {}) {
  if (!settingsRow.available || !settingsRow.guide || !user) return { enabled: false };
  const f = facts(user);
  const prog = progress(user.id);
  f.prefs = cleanPrefs(prog.preferences);
  const type = accountType(f);
  const list = steps(type, f, prog);
  const fieldSteps = list.filter((s) => s.kind === 'field');
  // Business owners see the same percentage as their My Business "Profile strength" ring.
  const percent = f.shopCompletion ? f.shopCompletion.percent : fieldSteps.length ? Math.round((100 * fieldSteps.filter((s) => s.done).length) / fieldSteps.length) : Math.round((100 * list.filter((s) => s.done).length) / Math.max(1, list.length));
  const remaining = list.filter((s) => !s.done && !s.dismissed);
  return {
    enabled: true, type, typeLabel: TYPE_LABELS[type], status: prog.status, currentStep: prog.current_step || '', checklistHidden: prog.checklist_hidden,
    welcome: prog.status === 'new', steps: list, percent, percentLabel: fieldSteps.length ? 'Profile complete' : 'Guide complete',
    done: list.filter((s) => s.done).length, total: list.length, next: remaining[0] ? remaining[0].id : null,
    prefs: f.prefs, categories: type === 'customer' ? Object.entries(CATEGORY_LABELS).map(([value, label]) => ({ value, label })) : [], ai: aiMode,
  };
}

// ---- actions ---------------------------------------------------------------------------------------------------
const ACTIONS = ['start', 'skip', 'pause', 'resume', 'replay', 'step', 'done', 'dismiss', 'restore', 'hide_checklist', 'show_checklist', 'categories', 'finish'];
const STEP_ID = /^[a-z_]{1,40}$/;

function act(user, body) {
  const action = String(body.action || '');
  if (!ACTIONS.includes(action)) return { ok: false, error: 'Unknown action.' };
  const f = facts(user); const prog = progress(user.id); f.prefs = cleanPrefs(prog.preferences);
  const type = accountType(f);
  const known = new Set(STEPS[type].map((s) => s.id));
  const step = String(body.step || '');
  if (['step', 'done', 'dismiss', 'restore'].includes(action) && (!STEP_ID.test(step) || !known.has(step))) return { ok: false, error: 'Unknown step.' };
  const device = body.device === 'mobile' ? 'mobile' : body.device === 'desktop' ? 'desktop' : '';
  const set = { status: prog.status, current_step: prog.current_step || '', completed: new Set(prog.completed_steps.filter((s) => known.has(s))), dismissed: new Set(prog.dismissed_steps.filter((s) => known.has(s))), hidden: prog.checklist_hidden, prefs: f.prefs, replay: Number(prog.replay_count) || 0, started: false, finished: false };
  let event = null;
  switch (action) {
    case 'start': set.status = 'active'; set.started = true; set.current_step = step && known.has(step) ? step : (set.current_step || ''); event = 'started'; break;
    case 'skip': set.status = 'skipped'; event = 'skipped'; break;
    case 'pause': set.status = 'paused'; event = 'paused'; break;
    case 'resume': set.status = 'active'; event = 'resumed'; break;
    case 'replay': set.status = 'active'; set.current_step = ''; set.replay += 1; set.completed = new Set(); event = 'replayed'; break;
    case 'step': set.current_step = step; if (set.status !== 'active') set.status = 'active'; event = 'step_viewed'; break;
    case 'done': set.completed.add(step); event = 'step_done'; break;
    case 'dismiss': set.dismissed.add(step); event = 'dismissed'; break;
    case 'restore': set.dismissed.delete(step); break;
    case 'hide_checklist': set.hidden = true; event = 'dismissed'; break;
    case 'show_checklist': set.hidden = false; break;
    case 'categories': set.prefs = cleanPrefs({ categories: Array.isArray(body.categories) ? body.categories.map(String) : [] }); set.completed.add('categories'); event = 'step_done'; break;
    case 'finish': set.status = 'completed'; set.finished = true; set.current_step = ''; event = 'completed'; break;
  }
  const arr = (s) => `{${[...s].join(',')}}`;
  try {
    db.prepare(`INSERT INTO onboarding_progress (user_id, account_type, status, current_step, completed_steps, dismissed_steps, checklist_hidden, preferences, replay_count, started_at, completed_at, updated_at)
      VALUES (?, ?, ?, ?, ?::text[], ?::text[], ?, ?::jsonb, ?, CASE WHEN ? THEN CURRENT_TIMESTAMP END, CASE WHEN ? THEN CURRENT_TIMESTAMP END, CURRENT_TIMESTAMP)
      ON CONFLICT (user_id) DO UPDATE SET account_type = EXCLUDED.account_type, status = EXCLUDED.status, current_step = EXCLUDED.current_step, completed_steps = EXCLUDED.completed_steps,
        dismissed_steps = EXCLUDED.dismissed_steps, checklist_hidden = EXCLUDED.checklist_hidden, preferences = EXCLUDED.preferences, replay_count = EXCLUDED.replay_count,
        started_at = COALESCE(onboarding_progress.started_at, EXCLUDED.started_at), completed_at = CASE WHEN EXCLUDED.status = 'completed' THEN COALESCE(onboarding_progress.completed_at, CURRENT_TIMESTAMP) ELSE onboarding_progress.completed_at END,
        updated_at = CURRENT_TIMESTAMP`)
      .run(user.id, type, set.status, set.current_step, arr(set.completed), arr(set.dismissed), set.hidden, JSON.stringify(set.prefs), set.replay, set.started, set.finished);
  } catch (err) { console.error('[guide] progress save failed', String(err && err.code || err && err.name || 'Error')); return { ok: false, error: 'Your progress couldn’t be saved just now.' }; }
  if (event) logEvent(user.id, type, event, ['step', 'done', 'dismiss', 'categories'].includes(action) ? (action === 'categories' ? 'categories' : step) : set.current_step, device);
  return { ok: true };
}

function logEvent(userId, type, event, step = '', device = '') {
  try { db.prepare('INSERT INTO guide_events (user_id, account_type, event, step, device) VALUES (?, ?, ?, ?, ?)').run(userId || null, type, event, STEP_ID.test(step) ? step : '', device); } catch (_) { /* analytics never blocks the guide */ }
}

// Record that the welcome was shown once (so drop-off reports have a denominator) without changing status.
function markWelcomeShown(user, device) {
  const f = facts(user);
  const type = accountType(f);
  try {
    const row = db.prepare("INSERT INTO onboarding_progress (user_id, account_type) VALUES (?, ?) ON CONFLICT (user_id) DO NOTHING RETURNING user_id").get(user.id, type);
    if (row) logEvent(user.id, type, 'welcome_shown', '', device === 'mobile' ? 'mobile' : device === 'desktop' ? 'desktop' : '');
  } catch (_) { /* table missing: guide is hidden anyway */ }
}

module.exports = { TYPES, TYPE_LABELS, STEPS, CATEGORY_LABELS, settings, setSetting, facts, proState, accountType, progress, steps, stateFor, act, logEvent, markWelcomeShown, cleanPrefs };
