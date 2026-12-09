'use strict';
// What the guide knows about the signed-in account, read from the account's own records only, plus the setup
// checklist computed from real fields. Three bounded queries at most per call; no N+1 patterns.
//
// Account type (audience):
//   owns a Tovara-verified (claimed) business → business
//   role 'pro'                                → professional
//   otherwise                                 → customer, unless the person chose "professional" or "business"
//                                               in the guide (they want to claim or create a listing).
// The real account state always wins over a choice: a claimed business owner is never shown the customer tour.
// We ask for a choice only when the type can't be told from the account (a customer account with a claim
// waiting for review), never something registration already answered.
const db = require('../../db');
const { PROFESSIONAL_CATEGORIES } = require('../pro-categories');
const ShopProfile = require('../shop-profile');

const FRESH = 'WITH fresh_read AS (SELECT 1) ';
const CATEGORY_VALUES = new Set(PROFESSIONAL_CATEGORIES.map((c) => c.value));
const json = (v, d) => { if (v == null) return d; if (typeof v === 'string') { try { return JSON.parse(v); } catch { return d; } } return v; };

function loadFacts(user) {
  const uid = Number(user && user.id);
  if (!Number.isSafeInteger(uid) || uid <= 0) throw new Error('No account');
  // 1) business owned (most recent claimed), pro profile with counts, pending claims, customer counts — one round trip.
  const row = db.prepare(FRESH + `SELECT
      (SELECT id FROM shops WHERE owner_user_id = ? AND claim_status = 'claimed' ORDER BY id DESC LIMIT 1) AS shop_id,
      (SELECT id FROM pro_profiles WHERE user_id = ? ORDER BY id LIMIT 1) AS pro_id,
      (SELECT COUNT(*) FROM profile_claims WHERE claimant_user_id = ? AND status = 'pending') AS pending_pro_claims,
      (SELECT COUNT(*) FROM shop_claims WHERE claimant_user_id = ? AND status = 'pending') AS pending_shop_claims,
      (SELECT COUNT(*) FROM customer_favorites WHERE customer_id = ?) AS favorites,
      (SELECT COUNT(*) FROM customer_follows WHERE customer_id = ?) AS follows`).get(uid, uid, uid, uid, uid, uid) || {};
  const facts = {
    userId: uid, role: String(user.role || 'customer'),
    shopId: row.shop_id ? Number(row.shop_id) : null, proId: row.pro_id ? Number(row.pro_id) : null,
    pendingProClaims: Number(row.pending_pro_claims) || 0, pendingShopClaims: Number(row.pending_shop_claims) || 0,
    favorites: Number(row.favorites) || 0, follows: Number(row.follows) || 0, pro: null, shop: null,
  };
  // 2) professional profile fields and counts (only for professional accounts).
  if (facts.proId && facts.role === 'pro') {
    facts.pro = db.prepare(FRESH + `SELECT p.business_name, p.city, p.state, p.workplace_name, p.street_address, p.zip_code, p.bio,
        p.price_min, p.price_max, p.years_experience, p.profile_photo_url, p.booking_url, p.instagram_url, p.tiktok_url, p.facebook_url,
        p.website_url, p.license_number, p.license_state, p.license_verified, p.onboarding_completed,
        (SELECT COUNT(*) FROM pro_categories c WHERE c.pro_id = p.id) AS categories,
        (SELECT COUNT(*) FROM services s WHERE s.pro_id = p.id) AS services,
        (SELECT COUNT(*) FROM portfolio_items i WHERE i.pro_id = p.id AND i.image_url IS NOT NULL AND i.image_url <> '') AS photos,
        (SELECT status FROM subscriptions b WHERE b.pro_id = p.id LIMIT 1) AS subscription_status
      FROM pro_profiles p WHERE p.id = ? AND p.user_id = ?`).get(facts.proId, uid) || null;
  }
  // 3) business fields and counts (only for verified owners; owner_user_id re-checked in the query).
  if (facts.shopId) {
    const s = db.prepare(FRESH + `SELECT sh.id, sh.name, sh.street_address, sh.phone, sh.logo_url, sh.cover_url, sh.description, sh.hours,
        sh.website_url, sh.booking_url, sh.social_links, sh.profile_published_at,
        (SELECT COUNT(*) FROM shop_services x WHERE x.shop_id = sh.id) AS services,
        (SELECT COUNT(*) FROM shop_photos x WHERE x.shop_id = sh.id) AS photos,
        (SELECT COUNT(*) FROM shop_team_members x WHERE x.shop_id = sh.id AND x.status = 'accepted') AS team,
        (SELECT COUNT(*) FROM shop_team_members x WHERE x.shop_id = sh.id AND x.status = 'pending') AS pending_invites,
        (SELECT COUNT(*) FROM shop_job_posts x WHERE x.shop_id = sh.id) AS jobs
      FROM shops sh WHERE sh.id = ? AND sh.owner_user_id = ? AND sh.claim_status = 'claimed'`).get(facts.shopId, uid);
    facts.shop = s ? { ...s, hours: json(s.hours, {}), social_links: json(s.social_links, {}) } : null;
    if (!facts.shop) facts.shopId = null;
  }
  return facts;
}

const AUDIENCES = ['customer', 'professional', 'business'];

function audienceFor(facts, progress) {
  if (facts.shopId) return { audience: 'business', source: 'derived', needsChoice: false };
  if (facts.role === 'pro') return { audience: 'professional', source: 'derived', needsChoice: false };
  const chosen = progress && progress.audience_source === 'chosen' && AUDIENCES.includes(progress.audience) ? progress.audience : null;
  if (chosen) return { audience: chosen, source: 'chosen', needsChoice: false };
  const unclear = facts.pendingProClaims > 0 || facts.pendingShopClaims > 0;
  return { audience: facts.pendingShopClaims > 0 ? 'business' : facts.pendingProClaims > 0 ? 'professional' : 'customer', source: 'derived', needsChoice: unclear };
}

// ---- checklists ------------------------------------------------------------------------------------------------
// Each item: { key, label, done, href, optional }. Percent counts required items only.
function proChecklist(p) {
  const has = (v) => Boolean(String(v == null ? '' : v).trim());
  const basics = has(p.business_name) && has(p.city) && /^[A-Za-z]{2}$/.test(String(p.state || '').trim()) && has(p.workplace_name) && has(p.street_address) && /^\d{5}(?:-\d{4})?$/.test(String(p.zip_code || '').trim());
  const years = p.years_experience !== null && p.years_experience !== undefined && String(p.years_experience).trim() !== '' && Number(p.years_experience) >= 0;
  const details = has(p.bio) && years && (Number(p.price_min) > 0 || Number(p.price_max) > 0);
  const step = (s) => `/dashboard/pro/onboarding?step=${s}`;
  return [
    { key: 'basics', label: 'Add your name and workplace address', done: basics, href: step('basics') },
    { key: 'specialties', label: 'Choose your specialties', done: Number(p.categories) > 0, href: step('categories') },
    { key: 'details', label: 'Write your bio, price range and experience', done: details, href: step('details') },
    { key: 'services', label: 'Add your services', done: Number(p.services) > 0, href: step('services') },
    { key: 'headshot', label: 'Upload a professional headshot', done: has(p.profile_photo_url), href: '/dashboard/pro/profile' },
    { key: 'portfolio', label: 'Upload portfolio photos', done: Number(p.photos) > 0, href: '/dashboard/pro/portfolio' },
    { key: 'booking', label: 'Connect your booking link', done: has(p.booking_url), href: step('booking') },
    { key: 'social', label: 'Add your social media links', done: has(p.instagram_url) || has(p.tiktok_url) || has(p.facebook_url) || has(p.website_url), href: step('extras') },
    { key: 'publish', label: 'Finish setup to publish your profile', done: Number(p.onboarding_completed) === 1, href: step('review') },
    { key: 'license', label: Number(p.license_verified) ? 'License verified' : 'Add your license for verification', done: has(p.license_number) && has(p.license_state), href: step('extras'), optional: true },
  ];
}

function businessChecklist(shop) {
  const c = ShopProfile.completion(shop, { services: Number(shop.services) || 0, photos: Number(shop.photos) || 0, team: Number(shop.team) || 0, pendingInvites: Number(shop.pending_invites) || 0 });
  const base = `/dashboard/shop?shop=${Number(shop.id)}`;
  return [
    ...c.items.map((i) => ({ key: i.key, label: i.label, done: Boolean(i.done), href: `${base}&step=${Number(i.step) || 1}` })),
    { key: 'jobs', label: 'Post a job (when you’re hiring)', done: Number(shop.jobs) > 0, href: `${base}&tab=recruiting`, optional: true },
  ];
}

function customerChecklist(facts, progress) {
  const prefs = (progress && progress.preferences) || {};
  const steps = new Set((progress && progress.completed_steps) || []);
  return [
    { key: 'categories', label: 'Choose the services you’re interested in', done: Array.isArray(prefs.categories) && prefs.categories.length > 0, href: '#tovara-guide', action: 'choose_categories' },
    { key: 'search', label: 'Search for a professional near you', done: steps.has('c_search') || facts.favorites > 0, href: '/search' },
    { key: 'favorite', label: 'Save a favorite professional', done: facts.favorites > 0, href: '/search' },
    { key: 'follow', label: 'Follow a professional for updates', done: facts.follows > 0, href: '/search', optional: true },
  ];
}

// A customer account that chose "professional" or "business" but has no listing yet.
function intentChecklist(audience, facts) {
  if (audience === 'professional') return [
    { key: 'claim', label: facts.pendingProClaims ? 'Your profile claim is being reviewed' : 'Find and claim your profile, or create one', done: facts.pendingProClaims > 0, href: '/join/individual' },
  ];
  return [
    { key: 'claim', label: facts.pendingShopClaims ? 'Your business claim is being reviewed' : 'Find and claim your business', done: facts.pendingShopClaims > 0, href: '/search?type=businesses' },
  ];
}

function checklistFor(audience, facts, progress) {
  let items;
  if (audience === 'business' && facts.shop) items = businessChecklist(facts.shop);
  else if (audience === 'professional' && facts.pro) items = proChecklist(facts.pro);
  else if (audience === 'customer') items = customerChecklist(facts, progress);
  else items = intentChecklist(audience, facts);
  const required = items.filter((i) => !i.optional);
  const done = required.filter((i) => i.done).length;
  const percent = required.length ? Math.round((100 * done) / required.length) : 100;
  const dismissed = new Set((progress && progress.dismissed) || []);
  const next = items.find((i) => !i.done && !i.optional && !dismissed.has(i.key)) || items.find((i) => !i.done && !dismissed.has(i.key)) || null;
  return { items, percent, doneCount: done, total: required.length, next };
}

// Plain-language summary the guide shows above the checklist (deterministic, from the numbers above).
function recommendation(audience, checklist) {
  const missing = checklist.items.filter((i) => !i.done && !i.optional).map((i) => i.label.charAt(0).toLowerCase() + i.label.slice(1));
  if (!missing.length) return audience === 'customer' ? 'You’re all set. Search any time to find someone new.' : 'Your setup checklist is complete.';
  const what = audience === 'business' ? 'Your business page' : audience === 'professional' ? 'Your profile' : 'Your setup';
  const two = missing.slice(0, 2).join(' and ');
  if (audience === 'customer') return `Next: ${two}.`;
  return `${what} is ${checklist.percent}% complete. Next: ${two}.`;
}

function validCategories(list) {
  return [...new Set((Array.isArray(list) ? list : []).map((c) => String(c)).filter((c) => CATEGORY_VALUES.has(c)))].slice(0, 8);
}

module.exports = { loadFacts, audienceFor, checklistFor, recommendation, proChecklist, businessChecklist, customerChecklist, validCategories, AUDIENCES };
