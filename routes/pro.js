'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const db = require('../db');
const { currentSaves } = require('../lib/favorites');
const { storySharingPanel } = require('../lib/story-sharing-view');
const { layout } = require('../lib/layout');
const { send, redirect, flashFromQuery } = require('../lib/http');
const { escapeHtml, money, slugCategory, avgRating } = require('../lib/util');


const { dashboardNav, renderDashboard, PRO_NAV_ITEMS } = require('../lib/pro-dashboard-view');
const { mergeSetupProfile, setupDestination, PROFILE_FIELDS } = require('../lib/pro-setup');
const { renderSetupPage } = require('./onboarding');
const { PROFESSIONAL_CATEGORIES } = require('../lib/pro-categories');
const portfolioStore = require('../lib/portfolio');
const { completion: profileCompletion } = require('../lib/profile-completion');
const { profilePath, siteOrigin } = require('../lib/profile-page');
const PROFILE_CATEGORIES = PROFESSIONAL_CATEGORIES.map((item) => [item.value, item.label]);

function storageConfig() {
  const baseUrl = String(process.env.SUPABASE_URL || '').trim().replace(/\/$/, '');
  const serviceKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').replace(/\s+/g, '');
  return baseUrl && serviceKey ? { baseUrl, serviceKey, bucket: 'portfolio' } : null;
}

async function uploadPublicImage(bucket, profileId, filename, image) {
  const config = storageConfig();
  if (!config) return null;
  const objectPath = encodeURIComponent(String(profileId)) + '/' + encodeURIComponent(filename);
  const response = await fetch(config.baseUrl + '/storage/v1/object/' + bucket + '/' + objectPath, {
    method: 'POST',
    headers: {
      ...(config.serviceKey.startsWith('sb_secret_') ? {} : { authorization: 'Bearer ' + config.serviceKey }),
      apikey: config.serviceKey,
      'content-type': image.contentType,
      // Upload names are unique and never overwritten, so browsers and the Supabase CDN can keep them.
      'cache-control': '31536000',
      'x-upsert': 'false',
    },
    body: image.data,
  });
  if (!response.ok) { const detail = await response.text().catch(() => ''); throw new Error('Supabase Storage upload failed: ' + response.status + (detail ? ' ' + detail.slice(0, 500) : '')); }
  return config.baseUrl + '/storage/v1/object/public/' + bucket + '/' + objectPath;
}

async function uploadPortfolioObject(profileId, filename, image) {
  return uploadPublicImage('portfolio', profileId, filename, image);
}

async function deletePublicImage(bucket, imageUrl) {
  const config = storageConfig();
  const prefix = config && config.baseUrl + '/storage/v1/object/public/' + bucket + '/';
  if (!config || !imageUrl || !prefix || !imageUrl.startsWith(prefix)) return;
  const objectPath = imageUrl.slice(prefix.length);
  const response = await fetch(config.baseUrl + '/storage/v1/object/' + bucket + '/' + objectPath, {
    method: 'DELETE',
    headers: {
      ...(config.serviceKey.startsWith('sb_secret_') ? {} : { authorization: 'Bearer ' + config.serviceKey }),
      apikey: config.serviceKey,
    },
  });
  if (!response.ok && response.status !== 404) throw new Error('Supabase Storage delete failed: ' + response.status);
}

async function deletePortfolioObject(imageUrl) {
  return deletePublicImage('portfolio', imageUrl);
}

function requirePro(ctx) {
  if (!ctx.currentUser || ctx.currentUser.role !== 'pro') {
    redirect(ctx.res, `/login?next=${encodeURIComponent('/dashboard/pro')}`);
    return null;
  }
  const profile = db.prepare('SELECT * FROM pro_profiles WHERE user_id = ?').get(ctx.currentUser.id);
  if (!profile) { send(ctx.res, '<h1>500 — pro profile missing</h1>', 500); return null; }
  return profile;
}

function normalizeUrl(value) {
  const clean = String(value || '').trim();
  if (!clean) return '';
  if (clean.length > 2048) return null;

  const candidate = /^https?:\/\//i.test(clean) ? clean : `https://${clean}`;
  try {
    const parsed = new URL(candidate);
    if (!['http:', 'https:'].includes(parsed.protocol)) return null;
    if (!parsed.hostname || !parsed.hostname.includes('.')) return null;
    parsed.username = '';
    parsed.password = '';
    return parsed.toString();
  } catch {
    return null;
  }
}

function clampText(value, max) {
  return String(value || '').trim().slice(0, max);
}

function validUsState(value) {
  return /^[A-Z]{2}$/.test(String(value || ''));
}

function validZip(value) {
  return /^\d{5}(?:-\d{4})?$/.test(String(value || ''));
}

function finiteInteger(value, min, max) {
  const n = Number(value);
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
}

function imageLooksValid(data, contentType) {
  if (!Buffer.isBuffer(data) || data.length < 12) return false;
  if (contentType === 'image/jpeg') return data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
  if (contentType === 'image/png') return data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (contentType === 'image/gif') {
    const header = data.subarray(0, 6).toString('ascii');
    return header === 'GIF87a' || header === 'GIF89a';
  }
  if (contentType === 'image/webp') return data.subarray(0, 4).toString('ascii') === 'RIFF' && data.subarray(8, 12).toString('ascii') === 'WEBP';
  if (contentType === 'image/heic' || contentType === 'image/heif') {
    if (data.subarray(4, 8).toString('ascii') !== 'ftyp') return false;
    const brand = data.subarray(8, 12).toString('ascii').toLowerCase();
    return ['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1'].includes(brand);
  }
  return false;
}

async function geocodeBusinessAddress({ street, city, state, zip }) {
  const query = [street, city, state, zip, 'USA'].filter(Boolean).join(', ');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);

  try {
    const url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=us&q=' + encodeURIComponent(query);
    const response = await fetch(url, {
      headers: {
        'User-Agent': 'Tovara/1.0 (business address geocoding)',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const results = await response.json();
    if (!Array.isArray(results) || !results.length) return null;
    const latitude = Number(results[0].lat);
    const longitude = Number(results[0].lon);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
    return { latitude, longitude };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

function dashNav(active) {
  // One list for every professional dashboard page (also used by My workplaces in routes/shop-profile-routes.js).
  return dashboardNav(active, PRO_NAV_ITEMS);
}



// Profile strength + shareable link, shown on the overview and the profile editor. One small counting query.
function profileStrengthCard(profile, ctx, { compact = false } = {}) {
  let counts = { photos: 0, services: 0, priced: 0 };
  try {
    counts = db.prepare(`SELECT (SELECT COUNT(*) FROM portfolio_items WHERE pro_id = ? AND COALESCE(image_url, '') <> '') AS photos,
      (SELECT COUNT(*) FROM services WHERE pro_id = ?) AS services, (SELECT COUNT(*) FROM services WHERE pro_id = ? AND price > 0) AS priced`).get(profile.id, profile.id, profile.id) || counts;
  } catch (err) { console.error('Profile strength counts unavailable', err && err.message); }
  let featured = false;
  if (portfolioStore.orderingSupported()) { try { featured = Boolean(db.prepare('SELECT 1 AS f FROM portfolio_items WHERE pro_id = ? AND is_featured LIMIT 1').get(profile.id)); } catch (_) {} }
  const c = profileCompletion(profile, { photos: Number(counts.photos), services: Number(counts.services), pricedServices: Number(counts.priced), featured });
  const shareUrl = siteOrigin(ctx) + profilePath(profile);
  const steps = c.next.slice(0, compact ? 2 : 4);
  return `<section class="pc-card" aria-labelledby="pc-title"><div class="pc-head"><div><h2 id="pc-title">Profile strength: ${c.percent}%</h2><p>${c.percent >= 100 ? 'Your profile is complete. Keep your photos fresh and share your link.' : 'Complete profiles get more clicks to book. Here is what will help most.'}</p></div><div class="pp-meter" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${c.percent}" aria-label="Profile strength"><b style="width:${c.percent}%"></b></div></div>
    ${steps.length ? `<ol class="pc-steps">${steps.map((s) => `<li><a href="${s.href}"><span><strong>${escapeHtml(s.label)}</strong><small>${escapeHtml(s.why)}${s.detail ? ' · ' + escapeHtml(s.detail) : ''}</small></span><em>+${s.weight}%</em></a></li>`).join('')}</ol>` : ''}
    ${profile.onboarding_completed ? `<div class="pc-share"><label class="pp-sr" for="pc-link">Your profile link</label><input id="pc-link" type="text" readonly value="${escapeHtml(shareUrl)}" data-copy-source /><button type="button" class="btn secondary small" data-copy="#pc-link">Copy link</button><a class="btn secondary small" href="${escapeHtml(profilePath(profile))}">View profile</a><span class="pf-status" role="status" aria-live="polite" data-copy-status></span></div>` : ''}
  </section><script src="/pro-share.js?v=1" defer></script>`;
}

function setupRedirect(ctx, profile, allowed, destination) {
  const setupStep = String(ctx.body._setup_step || '');
  const res = ctx.res;
  const parsed = new URL(destination, 'https://gobookr.invalid');
  const error = parsed.searchParams.get('error');
  const target = allowed.includes(setupStep) ? setupDestination(setupStep, ctx.body._setup_exit, error) : null;
  if (!target) return redirect(res, destination);
  if (error) {
    const draft = mergeSetupProfile(profile, ctx.body);
    const selected = setupStep === 'categories' ? Object.fromEntries(PROFILE_CATEGORIES.map(([key]) => [key, ctx.body['category_' + key] === '1'])) : null;
    return renderSetupPage(ctx, { ...profile, ...Object.fromEntries((PROFILE_FIELDS[setupStep] || []).map(field => [field, draft[field]])) }, error, setupStep === 'license' ? 'extras' : setupStep, selected);
  }
  if (ctx.body._setup_add_more === '1' && ['services', 'portfolio'].includes(setupStep)) return redirect(res, '/dashboard/pro/onboarding?step=' + setupStep + '&success=' + encodeURIComponent(parsed.searchParams.get('success') || 'Saved.'));
  return redirect(res, target + (target.includes('?') ? '&' : '?') + 'success=' + encodeURIComponent('Saved.'));
}

module.exports = function (router) {
  router.get('/dashboard/pro', async (ctx) => {
    const profile = requirePro(ctx); if (!profile) return;
    if (!profile.onboarding_completed && ctx.query.setup !== 'saved') return redirect(ctx.res, '/dashboard/pro/onboarding?step=resume');
    const reviews = db.prepare('SELECT rating FROM reviews WHERE pro_id = ?').all(profile.id);
    const dashboardCategories = db.prepare('SELECT category FROM pro_categories WHERE pro_id = ? ORDER BY category').all(profile.id).map((row) => row.category);
    const dashboardCategoryLabel = dashboardCategories.length ? dashboardCategories.map(slugCategory).join(' · ') : 'Professional';
    const bookingReady = Boolean(profile.booking_url);
    const saves = currentSaves(profile.id);
    let liveOpenings = null;
    try { liveOpenings = db.prepare("SELECT id, available_slots, copy, created_at FROM marketing_campaigns WHERE pro_id = ? AND status = 'published' AND campaign_type IN ('openings-today','last-minute') AND created_at >= CURRENT_DATE ORDER BY created_at DESC LIMIT 1").get(profile.id) || null; } catch (err) { console.error('Live opening summary unavailable', err); }
    let activity = { profile_views: 0, booking_clicks: 0 };
    try {
      activity = db.prepare(`SELECT
        COUNT(*) FILTER (WHERE event_type='profile_view') AS profile_views,
        COUNT(*) FILTER (WHERE event_type='booking_click') AS booking_clicks
        FROM pro_events WHERE pro_id=? AND created_at >= CURRENT_TIMESTAMP - INTERVAL '30 days'`).get(profile.id) || activity;
    } catch (err) { console.error('Professional overview analytics unavailable', err); }
    const views = Number(activity.profile_views || 0);
    const clicks = Number(activity.booking_clicks || 0);
    const bookingClickRate = views > 0 ? Math.round((clicks / views) * 100) : null;
    let marketingPulse = { total_campaigns: 0, scheduled_campaigns: 0, live_openings: 0, campaign_views: 0, campaign_clicks: 0 };
    try {
      const campaignCounts = db.prepare(`SELECT
        COUNT(*) AS total_campaigns,
        COUNT(*) FILTER (WHERE status = 'scheduled') AS scheduled_campaigns,
        COUNT(*) FILTER (WHERE status = 'published' AND campaign_type IN ('openings-today','last-minute') AND created_at >= CURRENT_DATE) AS live_openings
        FROM marketing_campaigns WHERE pro_id = ?`).get(profile.id) || {};
      const campaignActivity = db.prepare(`SELECT
        COUNT(*) FILTER (WHERE event_type='profile_view') AS campaign_views,
        COUNT(*) FILTER (WHERE event_type='booking_click') AS campaign_clicks
        FROM pro_events WHERE pro_id=? AND created_at >= CURRENT_TIMESTAMP - INTERVAL '30 days'
        AND source LIKE 'marketing-%'`).get(profile.id) || {};
      marketingPulse = { ...marketingPulse, ...campaignCounts, ...campaignActivity };
    } catch (err) { console.error('Professional marketing pulse unavailable', err); }
    const campaignViews = Number(marketingPulse.campaign_views || 0);
    const campaignClicks = Number(marketingPulse.campaign_clicks || 0);
    const campaignRate = campaignViews > 0 ? Math.round((campaignClicks / campaignViews) * 100) : null;
    const marketingPulseText = Number(marketingPulse.total_campaigns || 0) === 0
      ? 'Create your first tracked Story to start measuring what your social sharing sends back to Tovara.'
      : `${Number(marketingPulse.total_campaigns || 0)} saved campaign${Number(marketingPulse.total_campaigns || 0) === 1 ? '' : 's'} · ${Number(marketingPulse.scheduled_campaigns || 0)} scheduled · ${campaignClicks} booking click${campaignClicks === 1 ? '' : 's'} from tracked campaigns in the last 30 days${campaignRate !== null ? ` · ${campaignRate}% view-to-click rate` : ''}.`;
    const interestSummary = views === 0
      ? 'Your 30-day customer activity will appear here as people discover your profile.'
      : `${views} profile ${views === 1 ? 'view' : 'views'} generated ${clicks} booking ${clicks === 1 ? 'click' : 'clicks'}${bookingClickRate !== null ? ` · ${bookingClickRate}% booking-click rate` : ''}.`;
    const hasServices = Boolean(db.prepare('SELECT id FROM services WHERE pro_id = ? LIMIT 1').get(profile.id));
    const hasPortfolio = Boolean(db.prepare('SELECT id FROM portfolio_items WHERE pro_id = ? LIMIT 1').get(profile.id));
    let nextAction = {
      title: 'Have an opening today?',
      text: 'Create an Openings Today Story with your work and a tracked Tovara link, then share it from your phone.',
      href: '/dashboard/pro/marketing?campaign=openings-today',
      cta: 'Post today’s openings',
    };
    if (!bookingReady) nextAction = { title: 'Connect your booking link', text: 'Give customers somewhere to book when they discover you on Tovara.', href: '/dashboard/pro/profile', cta: 'Add booking link' };
    else if (!hasServices) nextAction = { title: 'Add your services', text: 'Show customers what you offer before they click through to book.', href: '/dashboard/pro/profile', cta: 'Add services' };
    else if (!hasPortfolio) nextAction = { title: 'Show customers your work', text: 'Add a portfolio photo so customers can see your style before booking.', href: '/dashboard/pro/portfolio', cta: 'Add portfolio photo' };
    else if (liveOpenings) nextAction = { title: 'Your openings are live', text: 'Customers can see today’s posted times on Tovara. Share the Story to put those openings in front of your followers too.', href: '/dashboard/pro/marketing?campaign=openings-today', cta: 'Share today’s openings' };
    else if (views > 0 && clicks === 0) nextAction = { title: 'Help customers choose you', text: 'Review your services, pricing and portfolio so customers know what to expect before they visit your schedule.', href: '/dashboard/pro/profile', cta: 'Review your profile' };
    const body = renderDashboard({
      profile, name: ctx.currentUser.name, categoryLabel: dashboardCategoryLabel,
      bookingReady, hasServices, hasPortfolio, reviews, views, clicks, saves,
      interestSummary, nextAction, marketingPulse, marketingPulseText,
      campaignViews, campaignClicks, liveOpenings, csrf: ctx.session.csrf_token,
      setupCompleted: ctx.query.setup === 'complete',
      emailConfirmation: require('../lib/email-confirmation').dashboardConfirmation(profile, ctx.currentUser),
      strengthCard: profileStrengthCard(profile, ctx),
    }, dashNav('overview'));
    send(ctx.res, layout({ title: 'Pro dashboard', currentUser: ctx.currentUser, session: ctx.session, flash: flashFromQuery(ctx.query), body }));
  });

  router.post('/dashboard/pro/marketing/campaigns', async (ctx) => {
    const profile = requirePro(ctx); if (!profile) return;
    const allowed = new Set(['openings-today','last-minute','booking-week','book-with-me','new-service','show-my-work']);
    const campaignType = clampText(ctx.body.campaign, 40);
    const copy = clampText(ctx.body.copy, 500);
    const storyStyle = ['classic', 'clean', 'bold'].includes(String(ctx.body.style || '')) ? String(ctx.body.style) : 'classic';
    const scheduledFor = clampText(ctx.body.scheduled_for, 40);
    const timezoneOffset = Number(ctx.body.timezone_offset);
    const photoId = Number(ctx.body.photo);
    const availableSlots = String(ctx.body.available_slots || '').split(/\r?\n|,/).map((slot) => clampText(slot.trim(), 80)).filter(Boolean).slice(0, 8);
    const publishNow = ctx.body.publish_now === '1' && ['openings-today','last-minute'].includes(campaignType);
    if (!allowed.has(campaignType) || !copy) return redirect(ctx.res, '/dashboard/pro/marketing?error=' + encodeURIComponent('Choose a campaign and add your message.'));
    let portfolioItemId = null;
    if (Number.isInteger(photoId) && photoId > 0) {
      const owned = db.prepare('SELECT id FROM portfolio_items WHERE id = ? AND pro_id = ?').get(photoId, profile.id);
      if (owned) portfolioItemId = owned.id;
    }
    const source = 'marketing-' + campaignType;
    try {
      const isScheduled = Boolean(scheduledFor);
      let scheduledAt = null;
      if (isScheduled) {
        const localMatch = scheduledFor.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
        if (!localMatch || !Number.isFinite(timezoneOffset) || Math.abs(timezoneOffset) > 840) {
          return redirect(ctx.res, '/dashboard/pro/marketing?campaign=' + encodeURIComponent(campaignType) + '&error=' + encodeURIComponent('Choose a valid scheduled date and time.'));
        }
        const [, year, month, day, hour, minute] = localMatch;
        const localAsUtc = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute));
        scheduledAt = new Date(localAsUtc + timezoneOffset * 60000).toISOString();
        if (Date.parse(scheduledAt) <= Date.now()) {
          return redirect(ctx.res, '/dashboard/pro/marketing?campaign=' + encodeURIComponent(campaignType) + '&error=' + encodeURIComponent('Scheduled time must be in the future.'));
        }
      }
      if (publishNow && isScheduled) return redirect(ctx.res, '/dashboard/pro/marketing?campaign=' + encodeURIComponent(campaignType) + '&error=' + encodeURIComponent('Publish now or schedule for later, not both.'));
      if (publishNow && !availableSlots.length) return redirect(ctx.res, '/dashboard/pro/marketing?campaign=' + encodeURIComponent(campaignType) + '&error=' + encodeURIComponent('Add at least one real open appointment time before publishing.'));
      if (publishNow) db.prepare("UPDATE marketing_campaigns SET status = 'closed' WHERE pro_id = ? AND status = 'published' AND campaign_type IN ('openings-today','last-minute')").run(profile.id);
      const campaignStatus = publishNow ? 'published' : (isScheduled ? 'scheduled' : 'draft');
      db.prepare('INSERT INTO marketing_campaigns (pro_id, campaign_type, copy, portfolio_item_id, source, scheduled_for, status, story_style, available_slots) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb)').run(profile.id, campaignType, copy, portfolioItemId, source, scheduledAt, campaignStatus, storyStyle, JSON.stringify(availableSlots));
      const successMessage = publishNow ? 'Your openings are live on Tovara for today.' : (isScheduled ? 'Campaign scheduled.' : 'Campaign saved.');
      const nextQuery = new URLSearchParams({ campaign: campaignType, success: successMessage });
      if (isScheduled) nextQuery.set('queue', 'scheduled');
      return redirect(ctx.res, '/dashboard/pro/marketing?' + nextQuery.toString());
    } catch (err) {
      console.error('Campaign save failed', err);
      return redirect(ctx.res, '/dashboard/pro/marketing?campaign=' + encodeURIComponent(campaignType) + '&error=' + encodeURIComponent('Campaign could not be saved yet.'));
    }
  });

  router.post('/dashboard/pro/marketing/campaigns/:id/publish-openings', async (ctx) => {
    const profile = requirePro(ctx); if (!profile) return;
    const campaignId = Number(ctx.params.id);
    if (!Number.isInteger(campaignId) || campaignId <= 0) return redirect(ctx.res, '/dashboard/pro/marketing?error=' + encodeURIComponent('Campaign not found.'));
    try {
      const campaign = db.prepare("SELECT id, available_slots FROM marketing_campaigns WHERE id = ? AND pro_id = ? AND campaign_type IN ('openings-today','last-minute')").get(campaignId, profile.id);
      const slots = campaign && Array.isArray(campaign.available_slots) ? campaign.available_slots.filter(Boolean) : [];
      if (!campaign || !slots.length) return redirect(ctx.res, '/dashboard/pro/marketing?error=' + encodeURIComponent('Add at least one real open appointment time before publishing.'));
      db.prepare("UPDATE marketing_campaigns SET status = 'closed' WHERE pro_id = ? AND id != ? AND status = 'published' AND campaign_type IN ('openings-today','last-minute')").run(profile.id, campaignId);
      db.prepare("UPDATE marketing_campaigns SET status = 'published' WHERE id = ? AND pro_id = ?").run(campaignId, profile.id);
      return redirect(ctx.res, '/dashboard/pro/marketing?success=' + encodeURIComponent('Your openings are live on Tovara for today.'));
    } catch (err) {
      console.error('Opening publish failed', err);
      return redirect(ctx.res, '/dashboard/pro/marketing?error=' + encodeURIComponent('Openings could not be published right now.'));
    }
  });

  router.post('/dashboard/pro/marketing/campaigns/:id/unpublish-openings', async (ctx) => {
    const profile = requirePro(ctx); if (!profile) return;
    const campaignId = Number(ctx.params.id);
    if (!Number.isInteger(campaignId) || campaignId <= 0) return redirect(ctx.res, '/dashboard/pro/marketing?error=' + encodeURIComponent('Campaign not found.'));
    try {
      const result = db.prepare("UPDATE marketing_campaigns SET status = 'closed' WHERE id = ? AND pro_id = ? AND status = 'published' AND campaign_type IN ('openings-today','last-minute')").run(campaignId, profile.id);
      const changed = Number(result.changes || result.rowCount || 0);
      return redirect(ctx.res, '/dashboard/pro/marketing?' + (changed ? 'success=' + encodeURIComponent('Those openings are no longer shown to customers.') : 'error=' + encodeURIComponent('Opening post could not be closed.')));
    } catch (err) {
      console.error('Opening close failed', err);
      return redirect(ctx.res, '/dashboard/pro/marketing?error=' + encodeURIComponent('Opening post could not be closed right now.'));
    }
  });

  router.post('/dashboard/pro/marketing/campaigns/:id/cancel', async (ctx) => {
    const profile = requirePro(ctx); if (!profile) return;
    const campaignId = Number(ctx.params.id);
    if (!Number.isInteger(campaignId) || campaignId <= 0) return redirect(ctx.res, '/dashboard/pro/marketing?error=' + encodeURIComponent('Campaign not found.'));
    try {
      const result = db.prepare("UPDATE marketing_campaigns SET status = 'cancelled' WHERE id = ? AND pro_id = ? AND status = 'scheduled'").run(campaignId, profile.id);
      const changed = Number(result.changes || result.rowCount || 0);
      return redirect(ctx.res, '/dashboard/pro/marketing?' + (changed ? 'success=' + encodeURIComponent('Scheduled campaign cancelled.') : 'error=' + encodeURIComponent('Campaign could not be cancelled.')));
    } catch (err) {
      console.error('Campaign cancel failed', err);
      return redirect(ctx.res, '/dashboard/pro/marketing?error=' + encodeURIComponent('Campaign could not be cancelled.'));
    }
  });

  router.post('/dashboard/pro/marketing/campaigns/:id/share', async (ctx) => {
    const profile = requirePro(ctx); if (!profile) return;
    const campaignId = Number(ctx.params.id);
    if (!Number.isInteger(campaignId) || campaignId <= 0) return redirect(ctx.res, '/dashboard/pro/marketing?error=' + encodeURIComponent('Campaign not found.'));
    try {
      const campaign = db.prepare('SELECT id, campaign_type, copy, portfolio_item_id, story_style FROM marketing_campaigns WHERE id = ? AND pro_id = ?').get(campaignId, profile.id);
      if (!campaign) return redirect(ctx.res, '/dashboard/pro/marketing?error=' + encodeURIComponent('Campaign not found.'));
      const query = new URLSearchParams({ campaign: campaign.campaign_type, copy: campaign.copy });
      if (campaign.portfolio_item_id) query.set('photo', String(campaign.portfolio_item_id));
      if (campaign.story_style) query.set('style', campaign.story_style);
      return redirect(ctx.res, '/dashboard/pro/marketing?' + query.toString());
    } catch (err) {
      console.error('Campaign share failed', err);
      return redirect(ctx.res, '/dashboard/pro/marketing?error=' + encodeURIComponent('Campaign could not be opened for sharing.'));
    }
  });

  router.get('/dashboard/pro/marketing', async (ctx) => {
    const profile = requirePro(ctx); if (!profile) return;
    const campaigns = [
      ['openings-today', 'Openings Today', 'I have openings today. Tap to view my work and book.'],
      ['last-minute', 'Last-Minute Opening', 'A last-minute appointment just opened up. Grab it while it is available.'],
      ['booking-week', 'Now Booking This Week', 'Now booking appointments this week. View my services and find a time that works for you.'],
      ['book-with-me', 'Book With Me', 'Looking for your next appointment? Check out my work and book with me.'],
      ['new-service', 'New Service', 'I just added a new service. Tap to see the details and book your appointment.'],
      ['show-my-work', 'Show My Work', 'See more of my latest work and book your next appointment.'],
    ];
    const selected = campaigns.find(([key]) => key === ctx.query.campaign) || campaigns[0];
    const source = 'marketing-' + selected[0];
    const baseUrl = String(process.env.APP_URL || 'https://gobookr.com').replace(/\/$/, '');
    const trackedUrl = baseUrl + '/pro/' + profile.id + '?source=' + encodeURIComponent(source);
    const copy = clampText(ctx.query.copy || selected[2], 500);
    const storyStyle = ['classic', 'clean', 'bold'].includes(String(ctx.query.style || '')) ? String(ctx.query.style) : 'classic';
    const portfolio = db.prepare('SELECT id, caption, image_url FROM portfolio_items WHERE pro_id = ? ORDER BY id DESC LIMIT 12').all(profile.id);
    const requestedPhotoId = Number(ctx.query.photo);
    const selectedPhoto = ctx.query.photo === 'none' ? null : portfolio.find((item) => Number(item.id) === requestedPhotoId) || portfolio[0] || null;
    let savedCampaigns = [];
    try { savedCampaigns = db.prepare('SELECT id, campaign_type, copy, portfolio_item_id, story_style, available_slots, status, scheduled_for, created_at FROM marketing_campaigns WHERE pro_id = ? ORDER BY COALESCE(scheduled_for, created_at) DESC LIMIT 8').all(profile.id); }
    catch (err) { console.error('Saved campaigns unavailable', err); }
    let campaignCounts = { scheduled_count: 0, live_opening_count: 0 };
    try {
      campaignCounts = db.prepare(`SELECT
        COUNT(*) FILTER (WHERE status = 'scheduled') AS scheduled_count,
        COUNT(*) FILTER (WHERE status = 'published' AND campaign_type IN ('openings-today','last-minute') AND created_at >= CURRENT_DATE) AS live_opening_count
        FROM marketing_campaigns WHERE pro_id = ?`).get(profile.id) || campaignCounts;
    } catch (err) { console.error('Campaign counts unavailable', err); }
    const scheduledCount = Number(campaignCounts.scheduled_count || 0);
    const liveOpeningCount = Number(campaignCounts.live_opening_count || 0);
    const campaignStatusLabel = (status) => ({ scheduled: 'Scheduled', published: 'Live', draft: 'Draft', cancelled: 'Cancelled', closed: 'Filled' }[String(status || '').toLowerCase()] || 'Saved');
    const focusScheduledQueue = ctx.query.queue === 'scheduled' && scheduledCount > 0;
    const marketingStatusStrip = `<div class="panel" style="padding:12px 14px;margin:14px 0 18px;"><div style="display:flex;gap:18px;flex-wrap:wrap;align-items:center;"><span><strong>${liveOpeningCount}</strong> <span class="muted">live opening post${liveOpeningCount === 1 ? '' : 's'}</span></span><span><strong>${scheduledCount}</strong> <span class="muted">scheduled</span></span><a class="btn ghost small" href="/dashboard/pro/analytics">See results</a>${scheduledCount ? '<a class="btn ghost small" href="#campaign-queue">View queue</a>' : ''}</div></div>`;
    const options = campaigns.map(([key, label]) => `<option value="${key}"${key === selected[0] ? ' selected' : ''}>${escapeHtml(label)}</option>`).join('');
    const contentLibrary = campaigns.map(([key, label, defaultCopy]) => `<a class="marketing-library-card" href="/dashboard/pro/marketing?campaign=${encodeURIComponent(key)}"><strong>${escapeHtml(label)}</strong><span>${escapeHtml(defaultCopy)}</span><em>Use template →</em></a>`).join('');
    const body = `<section class="section container"><div class="dash-layout">${dashNav('marketing')}<div><p class="muted" style="margin-bottom:6px;">MARKETING CENTER</p><h1>Turn openings into bookings</h1><p class="muted">Create something you can share to your socials in a few taps. Every link is tagged so Tovara can measure the traffic it sends back to your profile.</p>${marketingStatusStrip}<div class="panel"><form method="GET" action="/dashboard/pro/marketing"><input type="hidden" name="style" value="${escapeHtml(storyStyle)}" /><div class="field"><label for="campaign">What do you want to promote?</label><select id="campaign" name="campaign" onchange="this.form.submit()">${options}</select></div></form><div style="margin:18px 0;"><p class="muted" style="margin:0 0 8px;">STORY PREVIEW · 9:16</p><div id="marketing-story-preview" style="position:relative;width:min(100%,360px);aspect-ratio:9/16;border-radius:24px;overflow:hidden;background:#111;box-shadow:0 14px 34px rgba(0,0,0,.16);">${selectedPhoto && selectedPhoto.image_url ? `<img crossorigin="anonymous" src="${escapeHtml(selectedPhoto.image_url)}" alt="${escapeHtml(selectedPhoto.caption || 'Featured portfolio work')}" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;" />` : ''}<div style="position:absolute;inset:0;background:${storyStyle === 'clean' ? 'linear-gradient(180deg,rgba(0,0,0,.04),rgba(0,0,0,.02) 48%,rgba(0,0,0,.68))' : storyStyle === 'bold' ? 'linear-gradient(180deg,rgba(0,0,0,.34),rgba(0,0,0,.10) 35%,rgba(0,0,0,.9))' : 'linear-gradient(180deg,rgba(0,0,0,.18),rgba(0,0,0,.08) 40%,rgba(0,0,0,.78))'};"></div><div style="position:absolute;left:22px;right:22px;bottom:24px;color:#fff;text-shadow:0 1px 10px rgba(0,0,0,.35);"><p style="font-size:.76rem;font-weight:800;letter-spacing:.12em;margin:0 0 8px;">Tovara · ${escapeHtml(selected[1])}</p><h2 style="font-size:1.75rem;line-height:1.05;margin:0 0 10px;color:#fff;">${escapeHtml(profile.business_name)}</h2><p id="marketing-story-copy" style="font-size:1rem;line-height:1.35;margin:0 0 10px;color:#fff;">${escapeHtml(copy)}</p><div id="marketing-story-slots" style="display:none;flex-wrap:wrap;gap:6px;margin:0 0 14px;"></div><span style="display:inline-block;background:#fff;color:#111;border-radius:999px;padding:9px 14px;font-weight:800;font-size:.85rem;text-shadow:none;">Book on Tovara</span></div></div><p class="muted" style="font-size:.85rem;word-break:break-all;margin-top:10px;">Tracked link: ${escapeHtml(trackedUrl)}</p></div><form method="GET" action="/dashboard/pro/marketing" id="marketing-preview-form"><input type="hidden" name="campaign" value="${escapeHtml(selected[0])}" /><div class="field"><label for="style">Story style</label><select id="style" name="style"><option value="classic"${storyStyle === 'classic' ? ' selected' : ''}>Classic</option><option value="clean"${storyStyle === 'clean' ? ' selected' : ''}>Clean</option><option value="bold"${storyStyle === 'bold' ? ' selected' : ''}>Bold</option></select></div>${`<div class="field"><label for="photo">Choose work to feature</label><select id="photo" name="photo"><option value="none"${!selectedPhoto ? ' selected' : ''}>Text only · no photo</option>${portfolio.map((item) => `<option value="${item.id}"${selectedPhoto && item.id === selectedPhoto.id ? ' selected' : ''}>${escapeHtml(item.caption || 'Portfolio photo')}</option>`).join('')}</select></div>`}<div class="field"><label for="copy">Post / Story copy</label><textarea id="copy" name="copy" rows="4" maxlength="500" aria-describedby="marketing-copy-count">${escapeHtml(copy)}</textarea><div id="marketing-copy-count" style="font-size:.82rem;color:#667085;text-align:right;margin-top:4px;">${copy.length}/500</div></div><button class="btn secondary" type="submit">Update preview</button></form><form method="POST" action="/dashboard/pro/marketing/campaigns" id="marketing-save-form" style="margin-top:12px;"><input type="hidden" name="_csrf" value="${escapeHtml(ctx.session.csrf_token)}" /><input type="hidden" name="campaign" value="${escapeHtml(selected[0])}" /><input type="hidden" id="marketing-save-copy" name="copy" value="${escapeHtml(copy)}" /><input type="hidden" id="marketing-save-style" name="style" value="${escapeHtml(storyStyle)}" /><div class="field"><label for="available_slots">Open appointment times (optional)</label><div class="quick-slot-row" aria-label="Quick add opening times"><button type="button" class="quick-slot" data-slot="Today 12:00 PM" aria-label="Add opening today at 12:00 PM">12:00</button><button type="button" class="quick-slot" data-slot="Today 2:00 PM" aria-label="Add opening today at 2:00 PM">2:00</button><button type="button" class="quick-slot" data-slot="Today 4:00 PM" aria-label="Add opening today at 4:00 PM">4:00</button><button type="button" class="quick-slot" data-slot="Today 6:00 PM" aria-label="Add opening today at 6:00 PM">6:00</button></div><textarea id="available_slots" name="available_slots" rows="3" maxlength="700" placeholder="Today 2:00 PM&#10;Today 4:30 PM"></textarea><div class="helptext">Enter only times you know are actually open, one per line. Tovara does not verify these against your booking calendar yet.</div></div><div class="field"><label for="scheduled_for">Schedule reminder for later (optional)</label><input id="scheduled_for" type="datetime-local" name="scheduled_for" aria-describedby="scheduled-for-help" /><input id="marketing-timezone-offset" type="hidden" name="timezone_offset" value="" /><div class="helptext" id="scheduled-for-help">Uses your device's local time. Tovara saves this to your campaign queue; it does not auto-post to Instagram.</div></div>${selectedPhoto ? `<input type="hidden" name="photo" value="${selectedPhoto.id}" />` : ''}${['openings-today','last-minute'].includes(selected[0]) ? '<button class="btn" type="submit" name="publish_now" value="1">Post openings now</button> ' : ''}<button class="btn ghost" type="submit">Save campaign</button></form>${storySharingPanel({title:profile.business_name,label:selected[1],url:trackedUrl,style:storyStyle})}<details><summary>Quick tools</summary><div style="display:flex;flex-wrap:wrap;gap:10px;margin-top:16px;"><button class="btn" id="marketing-share" type="button">Share from phone</button><button class="btn secondary" id="marketing-save-story" type="button">Save Story image</button><button class="btn ghost" id="marketing-copy-link" type="button">Copy tracked link</button><span id="marketing-share-status" class="muted" role="status" aria-live="polite" aria-atomic="true" style="align-self:center;font-size:.86rem;"></span><script>(function(){const timezone=document.getElementById('marketing-timezone-offset');if(timezone)timezone.value=String(new Date().getTimezoneOffset());const scheduledField=document.getElementById('scheduled_for');if(scheduledField){const now=new Date(Date.now()+60000);const pad=(n)=>String(n).padStart(2,'0');scheduledField.min=now.getFullYear()+'-'+pad(now.getMonth()+1)+'-'+pad(now.getDate())+'T'+pad(now.getHours())+':'+pad(now.getMinutes());}const storySlots=document.getElementById('marketing-story-slots');const renderSlotPreview=()=>{if(!storySlots||!slotsField)return;const slots=slotsField.value.split(/\\r?\\n|,/).map((v)=>v.trim()).filter(Boolean).slice(0,4);storySlots.innerHTML='';storySlots.style.display=slots.length?'flex':'none';slots.forEach((slot)=>{const chip=document.createElement('span');chip.textContent=slot;chip.style.cssText='background:rgba(255,255,255,.92);color:#111;border-radius:999px;padding:6px 9px;font-size:.75rem;font-weight:800;text-shadow:none';storySlots.appendChild(chip);});};const slotsField=document.getElementById('available_slots');document.querySelectorAll('.quick-slot').forEach((button)=>button.addEventListener('click',()=>{if(!slotsField)return;const existing=slotsField.value.split(/\\r?\\n/).map((v)=>v.trim()).filter(Boolean);if(!existing.includes(button.dataset.slot)){existing.push(button.dataset.slot);slotsField.value=existing.join('\\n');slotsField.dispatchEvent(new Event('input',{bubbles:true}));}}));if(slotsField){slotsField.addEventListener('input',()=>{renderSlotPreview();storyBlob=null;});renderSlotPreview();}const share=document.getElementById('marketing-share');const copyLink=document.getElementById('marketing-copy-link');const shareStatus=document.getElementById('marketing-share-status');const setShareStatus=(message)=>{if(shareStatus)shareStatus.textContent=message;};const withBusy=async(button,work)=>{if(!button||button.disabled)return;button.disabled=true;button.setAttribute('aria-busy','true');try{return await work();}finally{button.disabled=false;button.removeAttribute('aria-busy');}};const copyText=async(text)=>{if(navigator.clipboard&&navigator.clipboard.writeText){await navigator.clipboard.writeText(text);return;}const area=document.createElement('textarea');area.value=text;area.setAttribute('readonly','');area.style.position='fixed';area.style.opacity='0';document.body.appendChild(area);area.select();const copied=document.execCommand('copy');area.remove();if(!copied)throw new Error('copy');};const url=${JSON.stringify(trackedUrl).replace(/</g, '\\u003c')};const title=${JSON.stringify(String(profile.business_name || '')).replace(/</g, '\\u003c')};const copyField=document.getElementById('copy');const storyCopy=document.getElementById('marketing-story-copy');const copyCount=document.getElementById('marketing-copy-count');const copy=()=>copyField?copyField.value:'';const previewForm=document.getElementById('marketing-preview-form');const saveForm=document.getElementById('marketing-save-form');const saveCopy=document.getElementById('marketing-save-copy');const saveStyle=document.getElementById('marketing-save-style');const styleField=document.getElementById('style');const photoField=document.getElementById('photo');if(saveForm)saveForm.addEventListener('submit',()=>{if(saveCopy)saveCopy.value=copy();if(saveStyle&&styleField)saveStyle.value=styleField.value;let savePhoto=saveForm.querySelector('input[name="photo"]');if(photoField){if(!savePhoto){savePhoto=document.createElement('input');savePhoto.type='hidden';savePhoto.name='photo';saveForm.appendChild(savePhoto);}savePhoto.value=photoField.value;}});if(copyField)copyField.addEventListener('input',()=>{if(storyCopy)storyCopy.textContent=copyField.value;if(copyCount)copyCount.textContent=copyField.value.length+'/500';storyBlob=null;});const saveStory=document.getElementById('marketing-save-story');let storyBlob=null;const renderStory=()=>window.GoBookrStories.prepare();if(saveStory)saveStory.addEventListener('click',()=>withBusy(saveStory,async()=>{try{storyBlob=await renderStory();const a=document.createElement('a');a.download='gobookr-story.png';a.href=URL.createObjectURL(storyBlob);a.click();setShareStatus('Story image saved.');setTimeout(()=>URL.revokeObjectURL(a.href),1000);}catch(err){setShareStatus(err&&err.message==='photo'?'Choose Text only or a Tovara portfolio photo, update the preview, and try again.':'Story image could not be created right now.');}}));if(share)share.addEventListener('click',()=>window.GoBookrStories.share());if(copyLink)copyLink.addEventListener('click',()=>withBusy(copyLink,async()=>{try{await copyText(url);setShareStatus('Tracked link copied.');}catch(err){setShareStatus('Copy is not available right now.');}}));document.querySelectorAll('.marketing-local-time').forEach((el)=>{const value=new Date(el.dateTime);if(!Number.isNaN(value.getTime()))el.textContent=value.toLocaleString([], {dateStyle:'medium',timeStyle:'short'});});const focusQueue=${JSON.stringify(Boolean(focusScheduledQueue))};if(focusQueue){const panel=document.getElementById('campaign-queue');if(panel){panel.scrollIntoView({behavior:'smooth',block:'start'});panel.focus({preventScroll:true});}}})();</script></div></details></div>${savedCampaigns.length ? `<div class="panel" id="campaign-queue"${focusScheduledQueue ? ' tabindex="-1" style="scroll-margin-top:24px;outline:2px solid var(--ink);outline-offset:3px;"' : ''}><h3>Campaign queue</h3><p class="muted">${focusScheduledQueue ? 'Campaign scheduled. It is at the top of your queue.' : 'Scheduled campaigns stay at the top so you can see what is coming next.'}</p>${savedCampaigns.slice().sort((a,b) => (a.status === 'scheduled' ? 0 : 1) - (b.status === 'scheduled' ? 0 : 1)).map((item) => `<div style="padding:12px 0;border-bottom:1px solid var(--paper-line);"><strong>${escapeHtml(item.campaign_type.split('-').map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(' '))}</strong> <span class="muted">· ${escapeHtml(campaignStatusLabel(item.status))}${item.scheduled_for ? ` · <time class="marketing-local-time" datetime="${escapeHtml(String(item.scheduled_for))}">${escapeHtml(String(item.scheduled_for))}</time>` : ''}</span><p class="muted" style="margin:4px 0 8px;">${escapeHtml(item.copy)}</p>${Array.isArray(item.available_slots) && item.available_slots.length ? `<p class="muted" style="margin:0 0 8px;"><strong>Open times:</strong> ${item.available_slots.map((slot) => escapeHtml(slot)).join(' · ')}</p>` : ''}<div style="display:flex;gap:8px;flex-wrap:wrap;">${['openings-today','last-minute'].includes(item.campaign_type) && Array.isArray(item.available_slots) && item.available_slots.length && item.status !== 'published' ? `<form method="POST" action="/dashboard/pro/marketing/campaigns/${item.id}/publish-openings" style="margin:0;"><input type="hidden" name="_csrf" value="${escapeHtml(ctx.session.csrf_token)}" /><button class="btn small" type="submit">Publish openings</button></form>` : ''}<form method="POST" action="/dashboard/pro/marketing/campaigns/${item.id}/share" style="margin:0;"><input type="hidden" name="_csrf" value="${escapeHtml(ctx.session.csrf_token)}" /><button class="btn small" type="submit">Open to share</button></form><a class="btn secondary small" href="/dashboard/pro/marketing?campaign=${encodeURIComponent(item.campaign_type)}&copy=${encodeURIComponent(item.copy)}${item.portfolio_item_id ? '&photo=' + encodeURIComponent(item.portfolio_item_id) : ''}${item.story_style ? '&style=' + encodeURIComponent(item.story_style) : ''}">Use again</a>${item.status === 'published' && ['openings-today','last-minute'].includes(item.campaign_type) ? `<form method="POST" action="/dashboard/pro/marketing/campaigns/${item.id}/unpublish-openings" style="margin:0;"><input type="hidden" name="_csrf" value="${escapeHtml(ctx.session.csrf_token)}" /><button class="btn ghost small" type="submit">Mark filled</button></form>` : ''}${item.status === 'scheduled' ? `<form method="POST" action="/dashboard/pro/marketing/campaigns/${item.id}/cancel" style="margin:0;"><input type="hidden" name="_csrf" value="${escapeHtml(ctx.session.csrf_token)}" /><button class="btn ghost small" type="submit">Cancel scheduled</button></form>` : ''}</div></div>`).join('')}</div>` : `<div class="panel" id="campaign-queue"><h3>Campaign queue</h3><p class="muted">Nothing queued yet. Create an Openings Today post or schedule a campaign and it will appear here.</p><a class="btn small" href="/dashboard/pro/marketing?campaign=openings-today">Post today’s openings</a></div>`}<div class="panel"><h3>Content library</h3><p class="muted">Start with a proven message, then make it yours. Your portfolio photo and tracked Tovara link are added in the editor above.</p><div class="marketing-library-grid">${contentLibrary}</div></div><div class="panel"><h3>Coming next</h3><p class="muted">Assisted Story sharing is ready above. You finish posting in the social app. Scheduled campaigns stay in your Tovara queue; they do not automatically publish to social accounts.</p></div></div></div></section>`;
    send(ctx.res, layout({ title: 'Marketing Center', currentUser: ctx.currentUser, session: ctx.session, flash: flashFromQuery(ctx.query), body }));
  });

  router.get('/dashboard/pro/analytics', async (ctx) => {
    const profile = requirePro(ctx); if (!profile) return;
    const saves = currentSaves(profile.id);
    let totals = { profile_views: 0, booking_clicks: 0 };
    let recent = [];
    let marketingTotals = { profile_views: 0, booking_clicks: 0 };
    let openingTotals = { profile_views: 0, booking_clicks: 0 };
    try {
      totals = db.prepare(`SELECT
        COUNT(*) FILTER (WHERE event_type='profile_view') AS profile_views,
        COUNT(*) FILTER (WHERE event_type='booking_click') AS booking_clicks
        FROM pro_events WHERE pro_id=? AND created_at >= CURRENT_TIMESTAMP - INTERVAL '30 days'`).get(profile.id) || totals;
      recent = db.prepare(`SELECT event_type, source, COUNT(*) AS total
        FROM pro_events WHERE pro_id=? AND created_at >= CURRENT_TIMESTAMP - INTERVAL '30 days'
        GROUP BY event_type, source ORDER BY total DESC LIMIT 12`).all(profile.id);
      marketingTotals = db.prepare(`SELECT
        COUNT(*) FILTER (WHERE event_type='profile_view') AS profile_views,
        COUNT(*) FILTER (WHERE event_type='booking_click') AS booking_clicks
        FROM pro_events WHERE pro_id=? AND created_at >= CURRENT_TIMESTAMP - INTERVAL '30 days'
        AND source LIKE 'marketing-%'`).get(profile.id) || marketingTotals;
      openingTotals = db.prepare(`SELECT COUNT(*) FILTER (WHERE event_type='profile_view') AS profile_views, COUNT(*) FILTER (WHERE event_type='booking_click') AS booking_clicks FROM pro_events WHERE pro_id=? AND created_at >= CURRENT_TIMESTAMP - INTERVAL '30 days' AND source IN ('openings-today','profile-opening')`).get(profile.id) || openingTotals;
    } catch (err) { console.error('Professional analytics unavailable', err); }
    const views = Number(totals.profile_views || 0); const clicks = Number(totals.booking_clicks || 0);
    const rate = views ? Math.round((clicks / views) * 1000) / 10 : 0;
    const rows = recent.map((r) => {
      const source = String(r.source || 'direct');
      const sourceLabel = source.startsWith('marketing-') ? source.slice(10).split('-').map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(' ') : source;
      return `<tr><td>${escapeHtml(r.event_type === 'booking_click' ? 'Booking click' : 'Profile view')}</td><td>${escapeHtml(sourceLabel)}</td><td><strong>${Number(r.total || 0)}</strong></td></tr>`;
    }).join('');
    const marketingViews = Number(marketingTotals.profile_views || 0);
    const marketingClicks = Number(marketingTotals.booking_clicks || 0);
    const marketingRate = marketingViews ? Math.round((marketingClicks / marketingViews) * 1000) / 10 : 0;
    const openingViews = Number(openingTotals.profile_views || 0); const openingClicks = Number(openingTotals.booking_clicks || 0);
    const openingRate = openingViews ? Math.round((openingClicks / openingViews) * 1000) / 10 : 0;
    let insight = { title: 'Share your profile to start learning', text: 'Your analytics become more useful as customers view your profile and click your booking link.', href: '/dashboard/pro/marketing', cta: 'Create a campaign' };
    if (openingClicks > 0) insight = { title: 'Your openings are creating booking intent', text: 'Customers are reaching your booking page from Openings Today. Keep posting only real availability when your schedule changes.', href: '/dashboard/pro/marketing?campaign=openings-today', cta: 'Post another opening' };
    else if (views > 0 && clicks === 0) insight = { title: 'People are looking — give them a reason to book', text: 'You have profile views but no booking clicks yet. Refresh your portfolio, services, and booking link, then share a Book With Me Story.', href: '/dashboard/pro/marketing?campaign=book-with-me', cta: 'Create Book With Me Story' };
    else if (clicks > 0 && marketingClicks === 0) insight = { title: 'Your profile is driving booking intent', text: 'Customers are clicking through to your booking page. Try a tracked Marketing Center Story so you can measure how social sharing contributes.', href: '/dashboard/pro/marketing', cta: 'Create a tracked Story' };
    else if (marketingClicks > 0) insight = { title: 'Your marketing is sending customers to booking', text: 'Tracked Tovara campaigns generated booking clicks in the last 30 days. Keep sharing fresh work and openings when they are real.', href: '/dashboard/pro/marketing', cta: 'Create another campaign' };
    const body = `<section class="section container"><div class="dash-layout">${dashNav('analytics')}<div><p class="muted" style="margin-bottom:6px;">LAST 30 DAYS</p><h1>Your Tovara results</h1><p class="muted">See how often customers discover your profile and continue to your booking page.</p><div class="stat-cards"><div class="stat-card"><div class="num">${views}</div><div class="label">Profile views</div></div><div class="stat-card"><div class="num">${clicks}</div><div class="label">Booking clicks</div></div><div class="stat-card"><div class="num">${rate}%</div><div class="label">View → booking click</div></div><div class="stat-card"><div class="num">${saves}</div><div class="label">Saves · current total</div><p class="muted">Customers who currently have you in Favorites. Not limited to 30 days.</p></div></div><div class="panel"><h3>What to do next</h3><h4 style="margin-bottom:6px;">${escapeHtml(insight.title)}</h4><p class="muted">${escapeHtml(insight.text)}</p><a class="btn secondary small" href="${escapeHtml(insight.href)}">${escapeHtml(insight.cta)}</a></div><div class="panel"><h3>Openings Today impact</h3><div class="stat-cards" style="margin-top:12px;"><div class="stat-card"><div class="num">${openingViews}</div><div class="label">Opening-driven profile views</div></div><div class="stat-card"><div class="num">${openingClicks}</div><div class="label">Opening booking clicks</div></div><div class="stat-card"><div class="num">${openingRate}%</div><div class="label">Opening view → click</div></div></div><p class="muted">Tracked activity from your Openings Today listing and profile availability. A booking click shows intent, not a completed appointment—it indicates booking intent, not a completed appointment.</p><a class="btn secondary small" href="/dashboard/pro/marketing?campaign=openings-today">Post an opening</a></div><div class="panel"><h3>Marketing Center impact</h3><div class="stat-cards" style="margin-top:12px;"><div class="stat-card"><div class="num">${marketingViews}</div><div class="label">Campaign views</div></div><div class="stat-card"><div class="num">${marketingClicks}</div><div class="label">Campaign booking clicks</div></div><div class="stat-card"><div class="num">${marketingRate}%</div><div class="label">Campaign view → click</div></div></div><p class="muted">These numbers only include activity from Tovara Marketing Center tracked links in the last 30 days.</p><a class="btn secondary small" href="/dashboard/pro/marketing">Create another campaign</a></div><div class="panel"><h3>Where activity came from</h3>${rows ? `<div style="overflow-x:auto"><table><thead><tr><th>Activity</th><th>Source</th><th>Total</th></tr></thead><tbody>${rows}</tbody></table></div>` : '<p class="muted">No tracked activity yet. As customers view your profile and click your booking link, results will appear here.</p>'}</div><div class="panel"><h3>What this means</h3><p class="muted">A booking click means a customer left Tovara for your connected scheduling page. It does not necessarily mean the appointment was completed.</p></div></div></div></section>`;
    send(ctx.res, layout({ title: 'Professional analytics', currentUser: ctx.currentUser, session: ctx.session, flash: flashFromQuery(ctx.query), body }));
  });

  router.get('/dashboard/pro/requests', async (ctx) => {
    const profile = requirePro(ctx); if (!profile) return;
    redirect(ctx.res, '/dashboard/pro/profile?success=' + encodeURIComponent('Tovara now sends customers directly to your scheduling link.'));
  });

  router.post('/dashboard/pro/profile-photo', async (ctx) => {
    const profile = requirePro(ctx); if (!profile) return;
    const image = ctx.files && ctx.files.image;
    if (!image || !Buffer.isBuffer(image.data)) return redirect(ctx.res, '/dashboard/pro/profile?error=' + encodeURIComponent('Choose a profile photo first.'));
    if (image.data.length > 5 * 1024 * 1024) return redirect(ctx.res, '/dashboard/pro/profile?error=' + encodeURIComponent('Profile photo must be 5 MB or smaller.'));
    const allowed = new Set(['image/jpeg','image/png','image/webp','image/heic','image/heif']);
    if (!allowed.has(image.contentType) || !imageLooksValid(image.data, image.contentType)) return redirect(ctx.res, '/dashboard/pro/profile?error=' + encodeURIComponent('Please choose a valid photo.'));
    const ext = ({'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/heic':'heic','image/heif':'heif'})[image.contentType];
    try {
      const url = await uploadPublicImage('profile-photos', profile.id, crypto.randomUUID() + '.' + ext, image);
      if (!url) return redirect(ctx.res, '/dashboard/pro/profile?error=' + encodeURIComponent('Photo storage is not configured.'));
      try {
        db.prepare('UPDATE pro_profiles SET profile_photo_url = ? WHERE id = ?').run(url, profile.id);
      } catch (dbErr) {
        await deletePublicImage('profile-photos', url).catch((cleanupErr) => console.error('New profile photo cleanup failed', cleanupErr));
        throw dbErr;
      }
      if (profile.profile_photo_url && profile.profile_photo_url !== url) {
        await deletePublicImage('profile-photos', profile.profile_photo_url).catch((cleanupErr) => console.error('Old profile photo cleanup failed', cleanupErr));
      }
      return redirect(ctx.res, '/dashboard/pro/profile?success=' + encodeURIComponent('Profile photo updated.'));
    } catch (err) {
      console.error('Profile photo upload failed', err);
      return redirect(ctx.res, '/dashboard/pro/profile?error=' + encodeURIComponent('Profile photo upload failed. Please try again.'));
    }
  });


  router.post('/dashboard/pro/profile-photo/remove', async (ctx) => {
    const profile = requirePro(ctx); if (!profile) return;
    const oldUrl = String(profile.profile_photo_url || '');
    db.prepare('UPDATE pro_profiles SET profile_photo_url = ? WHERE id = ?').run('', profile.id);
    if (oldUrl) await deletePublicImage('profile-photos', oldUrl).catch((err) => console.error('Profile photo cleanup failed', err));
    redirect(ctx.res, '/dashboard/pro/profile?success=' + encodeURIComponent('Profile photo removed.'));
  });

  router.get('/dashboard/pro/profile', async (ctx) => {
    const profile = requirePro(ctx); if (!profile) return;
    const services = db.prepare('SELECT * FROM services WHERE pro_id = ? ORDER BY price ASC').all(profile.id);
    const selectedCategoryRows = db.prepare('SELECT category FROM pro_categories WHERE pro_id = ? ORDER BY category').all(profile.id);
    const selectedCategorySet = new Set(selectedCategoryRows.map((row) => row.category));
    const categoryOptions = PROFILE_CATEGORIES.map(([value, label]) => `<label style="display:flex;align-items:center;gap:9px;padding:10px 12px;border:1px solid var(--paper-line);border-radius:12px;"><input type="checkbox" name="category_${value}" value="1" form="profile-categories-form"${selectedCategorySet.has(value) ? ' checked' : ''} style="width:18px;height:18px;margin:0;" /><span style="font-weight:700;">${label}</span></label>`).join('');
    const locationStatus = Number.isFinite(Number(profile.latitude)) && Number.isFinite(Number(profile.longitude))
      ? '<span style="color:#067647;font-weight:700;">Location ready for mileage</span>'
      : '<span class="muted">Location will be refreshed from this address when you save.</span>';
    const body = `<section class="section container"><div class="dash-layout">${dashNav('profile')}<div><h1>Profile &amp; services</h1>${profileStrengthCard(profile, ctx, { compact: true })}<div class="panel pro-identity-panel"><h3>Your professional profile</h3><p class="muted">This is how customers recognize you across Tovara.</p><div class="pro-identity-photo">${profile.profile_photo_url ? `<img src="${escapeHtml(profile.profile_photo_url)}" alt="Your profile photo" />` : `<div class="avatar lg accent-${escapeHtml(profile.accent)}">${escapeHtml(profile.initials || "GB")}</div>`}</div><form method="POST" action="/dashboard/pro/profile-photo" enctype="multipart/form-data" class="pro-photo-form" id="profile-photo-form"><input type="hidden" name="_csrf" value="${escapeHtml(ctx.session.csrf_token)}" /><label class="btn secondary" for="profile_photo">Choose photo</label><input id="profile_photo" name="image" type="file" accept="image/jpeg,image/png,image/webp" required /><button class="btn" type="button" id="profile-photo-crop" disabled>Save photo</button><div class="helptext">Choose from Photos, Camera, or Files. You can crop and position your photo before saving.</div></form>${profile.profile_photo_url ? `<form method="POST" action="/dashboard/pro/profile-photo/remove" class="pro-photo-remove"><input type="hidden" name="_csrf" value="${escapeHtml(ctx.session.csrf_token)}" /><button class="btn ghost small" type="submit">Remove photo</button></form>` : ''}<dialog id="profile-crop-dialog" class="profile-crop-dialog"><form method="dialog"><div class="crop-dialog-head"><strong>Crop profile photo</strong><button class="crop-close" value="cancel" aria-label="Close">×</button></div><div class="crop-stage"><canvas id="profile-crop-canvas" width="640" height="640"></canvas></div><label class="crop-zoom">Zoom <input id="profile-crop-zoom" type="range" min="1" max="3" value="1" step="0.01" /></label><p class="helptext">Drag the photo to position it inside the circle.</p><div class="crop-actions"><button class="btn secondary" value="cancel">Cancel</button><button class="btn" type="button" id="profile-crop-save">Use photo</button></div></form></dialog><script src="/profile-photo-crop.js" defer></script></div><div class="panel professional-details-panel"><h3>Professional details</h3><p class="muted">Start with the identity customers will see when they find you.</p><form id="profile-categories-form" method="POST" action="/dashboard/pro/categories"><input type="hidden" name="_csrf" value="${escapeHtml(ctx.session.csrf_token)}" /></form><form method="POST" action="/dashboard/pro/profile"><input type="hidden" name="_csrf" value="${escapeHtml(ctx.session.csrf_token)}" /><div class="profile-identity-fields"><div class="field"><label for="business_name">Display / professional name</label><input id="business_name" name="business_name" value="${escapeHtml(profile.business_name)}" maxlength="120" autocomplete="name" required /></div>
    <div class="field"><label for="professional_handle">Professional handle <span class="muted">(optional)</span></label><div class="handle-input"><span aria-hidden="true">@</span><input id="professional_handle" name="professional_handle" value="${escapeHtml(profile.professional_handle || '')}" maxlength="80" placeholder="mattkutz" autocapitalize="none" autocomplete="off" spellcheck="false" /></div><div class="helptext">Your recognizable name on Tovara. Letters, numbers, periods, underscores, and hyphens.</div></div>
    <div class="field"><label for="bio">About you</label><textarea id="bio" name="bio" rows="4" maxlength="3000" placeholder="Tell customers what you specialize in and what they can expect.">${escapeHtml(profile.bio)}</textarea></div></div>
    <div class="profile-details-divider"><h3>Services &amp; specialties</h3><p class="muted">Choose every category customers should be able to find you under. For example: Hairstylist + Makeup Artist + Weddings.</p></div><div class="profile-category-grid">${categoryOptions}</div><button class="btn secondary profile-category-save" type="submit" form="profile-categories-form">Save categories</button><div class="profile-details-divider"><h3>Booking &amp; workplace</h3><p class="muted">Where customers book you and where you work.</p></div>
    <div class="field"><label for="booking_url">Booking / scheduling link</label><input id="booking_url" name="booking_url" type="text" inputmode="url" autocomplete="url" autocapitalize="none" spellcheck="false" value="${escapeHtml(profile.booking_url || '')}" maxlength="2048" placeholder="square.site/book/..." /><div class="helptext">Paste the link customers use to book with you. Enter a domain with or without https://; we’ll add it when needed.</div></div>
    <div style="margin:26px 0 12px; padding-top:20px; border-top:1px solid var(--paper-line);"><h3 style="margin-bottom:4px;">Where do you work?</h3><p class="muted" style="margin:0;">Keep this current so customers get accurate distance results.</p></div>
    <div class="field"><label for="workplace_name">Business / workplace name</label><input id="workplace_name" name="workplace_name" value="${escapeHtml(profile.workplace_name || '')}" maxlength="160" placeholder="Business or workplace name" required /></div>
    <div class="field"><label for="street_address">Street address</label><input id="street_address" name="street_address" value="${escapeHtml(profile.street_address || '')}" maxlength="200" placeholder="Street address" autocomplete="street-address" required /></div>
    <div class="field"><label for="suite">Suite / Unit <span class="muted">(optional)</span></label><input id="suite" name="suite" value="${escapeHtml(profile.suite || '')}" maxlength="80" placeholder="Suite or unit (optional)" /></div>
    <div class="field-row"><div class="field"><label for="city">City</label><input id="city" name="city" placeholder="City" value="${escapeHtml(profile.city)}" maxlength="100" autocomplete="address-level2" required /></div><div class="field"><label for="state">State</label><input id="state" name="state" placeholder="State abbreviation" value="${escapeHtml(profile.state)}" maxlength="2" pattern="[A-Za-z]{2}" autocomplete="address-level1" required /></div></div>
    <div class="field"><label for="zip_code">ZIP code</label><input id="zip_code" name="zip_code" placeholder="ZIP code" value="${escapeHtml(profile.zip_code || '')}" inputmode="numeric" autocomplete="postal-code" maxlength="10" pattern="[0-9]{5}(-[0-9]{4})?" required /></div>
    <div class="helptext" style="margin-top:-6px; margin-bottom:18px;">${locationStatus}</div>
    <div class="field"><label for="license_number">License #</label><input id="license_number" name="license_number" value="${escapeHtml(profile.license_number || '')}" maxlength="100" placeholder="e.g. BAR.1234567" /></div><div class="field"><label for="license_state">License state</label><input id="license_state" name="license_state" value="${escapeHtml(profile.license_state || profile.state || '')}" maxlength="2" pattern="[A-Za-z]{2}" placeholder="CO" /></div><p class="helptext">Use this range as a quick profile summary. Your individual service prices are managed below.</p><div class="field-row"><div class="field"><label for="price_min">Starting price ($)</label><input id="price_min" type="number" name="price_min" value="${profile.price_min}" min="0" max="100000" /></div><div class="field"><label for="price_max">Top price ($)</label><input id="price_max" type="number" name="price_max" value="${profile.price_max}" min="0" max="100000" /></div></div><div class="field"><label for="years_experience">Years of experience</label><input id="years_experience" type="number" name="years_experience" value="${profile.years_experience}" min="0" max="100" /></div><button class="btn profile-save-btn" type="submit">Save profile</button></form></div><div class="panel"><h3>Services</h3><p class="muted">Keep these current—customers use your services, prices, and timing to decide whether to book.</p>${services.map((s) => `<div class="service-row" style="align-items:flex-start;"><form method="POST" action="/dashboard/pro/services/${s.id}" style="flex:1;"><input type="hidden" name="_csrf" value="${escapeHtml(ctx.session.csrf_token)}" /><div class="field-row"><div class="field"><label>Service name</label><input name="name" maxlength="120" value="${escapeHtml(s.name)}" required /></div><div class="field"><label>Price ($)</label><input type="number" name="price" min="0" max="100000" value="${Number(s.price)}" required /></div></div><div class="field"><label>Duration (minutes)</label><input type="number" name="duration_minutes" min="5" max="1440" value="${Number(s.duration_minutes)}" required /></div><button class="btn secondary small" type="submit">Save service</button></form><form method="POST" action="/dashboard/pro/services/${s.id}/delete"><input type="hidden" name="_csrf" value="${escapeHtml(ctx.session.csrf_token)}" /><button class="btn ghost small" type="submit">Remove</button></form></div>`).join('') || '<div class="empty-state" style="padding:18px;"><h3 style="margin-top:0;">Add your first service</h3><p class="muted">A clear service name, price, and duration helps customers know exactly what they can book.</p></div>'}<form method="POST" action="/dashboard/pro/services" style="margin-top:16px; border-top:1px solid var(--paper-line); padding-top:16px;"><input type="hidden" name="_csrf" value="${escapeHtml(ctx.session.csrf_token)}" /><div class="field-row"><div class="field"><label for="name">Service name</label><input id="name" name="name" maxlength="120" placeholder="e.g. Skin fade" required /></div><div class="field"><label for="price">Price ($)</label><input id="price" type="number" name="price" min="0" max="100000" required /></div></div><div class="field"><label for="duration_minutes">Duration (minutes)</label><input id="duration_minutes" type="number" name="duration_minutes" value="30" min="5" max="1440" /></div><button class="btn secondary" type="submit">Add service</button></form></div></div></div></section>`;
    send(ctx.res, layout({ title: 'Edit profile', currentUser: ctx.currentUser, session: ctx.session, flash: flashFromQuery(ctx.query), body }));
  });

  router.post('/dashboard/pro/categories', async (ctx) => {
    const profile = requirePro(ctx); if (!profile) return;
    const setupStep = String(ctx.body._setup_step || '');
    const go = (res, destination) => setupRedirect(ctx, profile, ['categories'], destination);

    const selected = PROFILE_CATEGORIES.filter(([value]) => String(ctx.body[`category_${value}`] || '') === '1').map(([value]) => value);
    if (!selected.length) return go(ctx.res, '/dashboard/pro/profile?error=' + encodeURIComponent('Select at least one service or specialty.'));
    try {
      db.exec('BEGIN IMMEDIATE');
      db.prepare('DELETE FROM pro_categories WHERE pro_id = ?').run(profile.id);
      const addCategory = db.prepare('INSERT INTO pro_categories (pro_id, category) VALUES (?, ?)');
      for (const category of selected) addCategory.run(profile.id, category);
      db.exec('COMMIT');
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch (_) {}
      console.error('Professional category update failed', err);
      return go(ctx.res, '/dashboard/pro/profile?error=' + encodeURIComponent('We could not update your categories. Please try again.'));
    }
    go(ctx.res, '/dashboard/pro/profile?success=' + encodeURIComponent('Services and specialties updated.'));
  });

  router.post('/dashboard/pro/profile', async (ctx) => {
    const profile = requirePro(ctx); if (!profile) return;
    const setupStep = String(ctx.body._setup_step || '');
    const go = (res, destination) => setupRedirect(ctx, profile, ['basics', 'details', 'booking', 'license'], destination);

    if (PROFILE_FIELDS[setupStep]) ctx.body = mergeSetupProfile(profile, ctx.body);
    if (setupStep === 'details' && (!String(ctx.body.bio || '').trim() || String(ctx.body.years_experience ?? '').trim() === '' || !(Number(ctx.body.price_min) > 0 || Number(ctx.body.price_max) > 0))) return go(ctx.res, '/dashboard/pro/profile?error=' + encodeURIComponent('Add your bio, years of experience, and at least one price above $0.'));
    if (setupStep === 'booking' && !String(ctx.body.booking_url || '').trim()) return go(ctx.res, '/dashboard/pro/profile?error=' + encodeURIComponent('Add the link customers use to book with you.'));
    const { business_name, professional_handle, booking_url, workplace_name, street_address, suite, city, state, zip_code, license_number, license_state, price_min, price_max, years_experience, bio } = ctx.body;

    const cleanBusinessName = clampText(business_name || profile.business_name, 120);
    const cleanHandle = clampText(professional_handle, 80).replace(/^@+/, '');
    const cleanCity = clampText(city || profile.city, 100).toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());
    const cleanState = clampText(state || profile.state, 2).toUpperCase();
    const cleanWorkplace = clampText(workplace_name, 160);
    const cleanStreet = clampText(street_address, 200);
    const cleanSuite = clampText(suite, 80);
    const cleanZip = clampText(zip_code, 10);
    const cleanBookingUrl = normalizeUrl(booking_url);
    const cleanLicenseNumber = clampText(license_number, 100) || null;
    const cleanLicenseState = clampText(license_state || cleanState, 2).toUpperCase();
    const cleanBio = String(bio || '').trim().slice(0, 3000);
    const minPrice = finiteInteger(price_min || 0, 0, 100000);
    const maxPrice = finiteInteger(price_max || 0, 0, 100000);
    const years = finiteInteger(years_experience || 0, 0, 100);

    if (!cleanBusinessName) return go(ctx.res, '/dashboard/pro/profile?error=' + encodeURIComponent('Professional name is required.'));
    if (cleanHandle && !/^[A-Za-z0-9._-]{2,80}$/.test(cleanHandle)) return go(ctx.res, '/dashboard/pro/profile?error=' + encodeURIComponent('Handle can use letters, numbers, periods, underscores, and hyphens.'));
    if (cleanBookingUrl === null) return go(ctx.res, '/dashboard/pro/profile?error=' + encodeURIComponent('Please enter a valid booking website, such as https://square.site/book/...'));
    if (!cleanWorkplace || !cleanStreet || !cleanCity || !validUsState(cleanState) || !validZip(cleanZip)) return go(ctx.res, '/dashboard/pro/profile?error=' + encodeURIComponent('Please complete a valid workplace address.'));
    if (cleanLicenseNumber && !validUsState(cleanLicenseState)) return go(ctx.res, '/dashboard/pro/profile?error=' + encodeURIComponent('Please enter a valid two-letter license state.'));
    if (minPrice === null || maxPrice === null || years === null) return go(ctx.res, '/dashboard/pro/profile?error=' + encodeURIComponent('Please enter valid pricing and experience values.'));
    if (minPrice > 0 && maxPrice > 0 && maxPrice < minPrice) return go(ctx.res, '/dashboard/pro/profile?error=' + encodeURIComponent('Top price must be at least the starting price.'));

    const addressChanged =
      cleanWorkplace !== String(profile.workplace_name || '') ||
      cleanStreet !== String(profile.street_address || '') ||
      cleanSuite !== String(profile.suite || '') ||
      cleanCity !== String(profile.city || '') ||
      cleanState !== String(profile.state || '') ||
      cleanZip !== String(profile.zip_code || '');

    let latitude = profile.latitude;
    let longitude = profile.longitude;
    if (addressChanged || latitude == null || longitude == null) {
      const coordinates = await geocodeBusinessAddress({ street: cleanStreet, city: cleanCity, state: cleanState, zip: cleanZip });
      latitude = coordinates ? coordinates.latitude : null;
      longitude = coordinates ? coordinates.longitude : null;
    }

    const licenseChanged = cleanLicenseNumber !== (profile.license_number || null) || cleanLicenseState !== String(profile.license_state || profile.state || '').toUpperCase();
    db.prepare(`UPDATE pro_profiles SET business_name = ?, professional_handle = ?, booking_url = ?, workplace_name = ?, street_address = ?, suite = ?, city = ?, state = ?, zip_code = ?, latitude = ?, longitude = ?, license_number = ?, license_state = ?, license_verified = ?, price_min = ?, price_max = ?, years_experience = ?, bio = ? WHERE id = ?`).run(
      cleanBusinessName,
      cleanHandle,
      cleanBookingUrl,
      cleanWorkplace,
      cleanStreet,
      cleanSuite,
      cleanCity,
      cleanState,
      cleanZip,
      latitude,
      longitude,
      cleanLicenseNumber,
      cleanLicenseState,
      licenseChanged ? 0 : Number(profile.license_verified || 0),
      minPrice,
      maxPrice,
      years,
      cleanBio,
      profile.id
    );

    const message = latitude != null && longitude != null
      ? 'Profile and workplace location updated.'
      : 'Profile updated, but we could not map that address yet. Check the address and save again.';
    go(ctx.res, '/dashboard/pro/profile?success=' + encodeURIComponent(message));
  });

  router.post('/dashboard/pro/services', async (ctx) => {
    const profile = requirePro(ctx); if (!profile) return;
    const setupStep = String(ctx.body._setup_step || '');
    const go = (res, destination) => setupRedirect(ctx, profile, ['services'], destination);

    const name = clampText(ctx.body.name, 120);
    const price = finiteInteger(ctx.body.price, 0, 100000);
    const durationRaw = String(ctx.body.duration_minutes == null ? '' : ctx.body.duration_minutes).trim();
    const duration = finiteInteger(durationRaw || '30', 5, 1440);
    if (!name || price === null || duration === null) return go(ctx.res, '/dashboard/pro/profile?error=' + encodeURIComponent('Enter a valid service name, price, and duration.'));
    db.prepare('INSERT INTO services (pro_id, name, price, duration_minutes) VALUES (?, ?, ?, ?)').run(profile.id, name, price, duration);
    go(ctx.res, '/dashboard/pro/profile?success=' + encodeURIComponent('Service added.'));
  });

  router.post('/dashboard/pro/services/:id', async (ctx) => {
    const profile = requirePro(ctx); if (!profile) return;
    const serviceId = Number(ctx.params.id);
    const name = clampText(ctx.body.name, 120);
    const price = finiteInteger(ctx.body.price, 0, 100000);
    const duration = finiteInteger(ctx.body.duration_minutes, 5, 1440);
    if (!Number.isInteger(serviceId) || serviceId <= 0 || !name || price === null || duration === null) {
      return redirect(ctx.res, '/dashboard/pro/profile?error=' + encodeURIComponent('Enter a valid service name, price, and duration.'));
    }
    const result = db.prepare('UPDATE services SET name = ?, price = ?, duration_minutes = ? WHERE id = ? AND pro_id = ?').run(name, price, duration, serviceId, profile.id);
    const changed = Number(result.changes || result.rowCount || 0);
    redirect(ctx.res, '/dashboard/pro/profile?' + (changed ? 'success=' + encodeURIComponent('Service updated.') : 'error=' + encodeURIComponent('Service not found.')));
  });

  router.post('/dashboard/pro/services/:id/delete', async (ctx) => {
    const profile = requirePro(ctx); if (!profile) return;
    const serviceId = Number(ctx.params.id);
    if (!Number.isInteger(serviceId) || serviceId <= 0) return redirect(ctx.res, '/dashboard/pro/profile?error=' + encodeURIComponent('Service not found.'));
    const result = db.prepare('DELETE FROM services WHERE id = ? AND pro_id = ?').run(serviceId, profile.id);
    const changed = Number(result.changes || result.rowCount || 0);
    redirect(ctx.res, '/dashboard/pro/profile?' + (changed ? 'success=' + encodeURIComponent('Service removed.') : 'error=' + encodeURIComponent('Service not found.')));
  });

  router.get('/dashboard/pro/portfolio', async (ctx) => {
    const profile = requirePro(ctx); if (!profile) return;
    const items = portfolioStore.load(profile.id).filter((item) => item.image_url);
    const canOrder = portfolioStore.orderingSupported();
    const csrf = escapeHtml(ctx.session.csrf_token);
    const savedPhotoCount = items.length;
    const uploadForm = `<form method="POST" action="/dashboard/pro/portfolio" enctype="multipart/form-data" style="margin-top:16px; max-width:420px;"><input type="hidden" name="_csrf" value="${csrf}" /><div class="field"><label for="image">New photo</label><input id="image" name="image" type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.gif,.heic,.heif" required /><div class="helptext">On a phone, tap this to choose from Photos or Files.</div></div><div class="field"><label for="caption">Caption (optional)</label><input id="caption" name="caption" maxlength="200" placeholder="e.g. Fresh fade" /></div><button class="btn secondary" type="submit">Upload photo</button></form>`;
    const nextAction = savedPhotoCount ? `<div class="setup-actions"><a class="btn" href="${profile.onboarding_completed ? '/dashboard/pro' : '/dashboard/pro/onboarding?step=resume'}">${profile.onboarding_completed ? 'Done' : 'Continue setup'}</a><a class="btn secondary" href="/pro/${Number(profile.id)}">See your profile</a></div>` : '';
    const button = (action, label, text, extra = '') => `<form method="POST" action="${action}"><input type="hidden" name="_csrf" value="${csrf}" /><button class="pf-btn" type="submit" aria-label="${escapeHtml(label)}"${extra}>${text}</button></form>`;
    const list = items.map((p, i) => `<li class="pf-item${p.is_featured ? ' is-featured' : ''}" data-id="${Number(p.id)}"${canOrder ? ' draggable="true"' : ''}>
      <div class="pf-thumb">${canOrder ? '<span class="pf-grip" aria-hidden="true">⋮⋮</span>' : ''}<img src="${escapeHtml(p.image_url)}" alt="${escapeHtml(p.caption || 'Portfolio photo ' + (i + 1))}" loading="lazy" decoding="async" />${p.is_featured ? '<span class="pf-cover-badge">Cover</span>' : ''}</div>
      <div class="pf-meta"><span class="pf-pos">${i + 1}</span><span class="pf-caption">${p.caption ? escapeHtml(p.caption) : '<span class="muted">No caption</span>'}</span></div>
      <div class="pf-actions">${canOrder ? `${button(`/dashboard/pro/portfolio/${p.id}/move?direction=up`, `Move photo ${i + 1} earlier`, '↑', i === 0 ? ' disabled' : '')}${button(`/dashboard/pro/portfolio/${p.id}/move?direction=down`, `Move photo ${i + 1} later`, '↓', i === items.length - 1 ? ' disabled' : '')}${p.is_featured ? '<span class="pf-btn pf-btn-on">Cover</span>' : button(`/dashboard/pro/portfolio/${p.id}/feature`, `Use photo ${i + 1} as your cover photo`, 'Set cover')}` : ''}${button(`/dashboard/pro/portfolio/${p.id}/delete`, `Remove photo ${i + 1}`, '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" aria-hidden="true"><path d="M5 6h10M8 6V4.5h4V6m-6 0 .7 9.5h6.6L14 6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>', ' data-confirm="Remove this photo from your portfolio?"')}</div>
    </li>`).join('');
    const intro = canOrder
      ? '<p class="muted">Drag photos into the order you want customers to see them, or use the arrows. Your cover photo sits at the top of your profile and in link previews.</p>'
      : '<p class="muted">Photos show newest first.</p>';
    const body = `<link rel="stylesheet" href="/pro-setup.css"><section class="section container"><div class="dash-layout">${dashNav('portfolio')}<div><h1>Portfolio</h1><p class="helptext" style="margin-top:-4px;">Upload photos of your work from your phone, tablet, or computer. JPG, PNG, WEBP, GIF, HEIC and HEIF are supported up to 3 MB. Up to 50 photos per profile.</p><div class="panel"><h2>Your saved photos</h2>${savedPhotoCount ? `<p role="status">${savedPhotoCount} photo${savedPhotoCount === 1 ? '' : 's'} saved. No need to upload it again.</p>${intro}` : ''}${savedPhotoCount ? `<ol class="pf-list" data-portfolio-order data-csrf="${csrf}">${list}</ol><p class="pf-status" role="status" aria-live="polite" data-order-status></p>` : '<p class="muted">No portfolio items yet.</p>'}${nextAction}${savedPhotoCount ? `<details class="setup-add"${ctx.query.error ? ' open' : ''}><summary>Add another photo (optional)</summary>${uploadForm}</details>` : uploadForm}</div></div></div></section><script src="/portfolio-manager.js?v=1" defer></script>`;
    send(ctx.res, layout({ title: 'Portfolio', currentUser: ctx.currentUser, session: ctx.session, flash: flashFromQuery(ctx.query), body }));
  });

  // Reorder and cover photo. Every change is limited to the signed-in professional's own photos.
  router.post('/dashboard/pro/portfolio/order', async (ctx) => {
    const profile = requirePro(ctx); if (!profile) return;
    const ids = String(ctx.body.order || '').split(',').map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0).slice(0, 60);
    const result = portfolioStore.setOrder(profile.id, ids);
    if (String(ctx.req.headers.accept || '').includes('application/json')) {
      ctx.res.writeHead(result.ok ? 200 : 409, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      return ctx.res.end(JSON.stringify({ ok: result.ok, order: result.order || [] }));
    }
    redirect(ctx.res, '/dashboard/pro/portfolio?' + (result.ok ? 'success=' + encodeURIComponent('Order saved.') : 'error=' + encodeURIComponent('Reordering is not available yet.')));
  });
  router.post('/dashboard/pro/portfolio/:id/move', async (ctx) => {
    const profile = requirePro(ctx); if (!profile) return;
    const itemId = Number(ctx.params.id);
    const direction = ctx.query.direction === 'up' ? 'up' : 'down';
    const result = Number.isInteger(itemId) && itemId > 0 ? portfolioStore.move(profile.id, itemId, direction) : { ok: false };
    redirect(ctx.res, '/dashboard/pro/portfolio' + (result.ok ? '' : '?error=' + encodeURIComponent('That photo could not be moved.')));
  });
  router.post('/dashboard/pro/portfolio/:id/feature', async (ctx) => {
    const profile = requirePro(ctx); if (!profile) return;
    const itemId = Number(ctx.params.id);
    const result = Number.isInteger(itemId) && itemId > 0 ? portfolioStore.setFeatured(profile.id, itemId) : { ok: false };
    redirect(ctx.res, '/dashboard/pro/portfolio?' + (result.ok ? 'success=' + encodeURIComponent('Cover photo updated.') : 'error=' + encodeURIComponent('That photo could not be used as your cover.')));
  });

  router.post('/dashboard/pro/portfolio', async (ctx) => {
    const profile = requirePro(ctx); if (!profile) return;
    const setupStep = String(ctx.body._setup_step || '');
    const go = (res, destination) => setupRedirect(ctx, profile, ['portfolio'], destination);

    const count = db.prepare('SELECT COUNT(*) AS count FROM portfolio_items WHERE pro_id = ?').get(profile.id).count;
    if (count >= 50) return go(ctx.res, '/dashboard/pro/portfolio?error=' + encodeURIComponent('Portfolio limit reached. Remove a photo before adding another.'));

    const caption = clampText(ctx.body.caption, 200);
    const image = ctx.files && ctx.files.image;
    if (!image || !image.data || !image.data.length) return go(ctx.res, '/dashboard/pro/portfolio?error=' + encodeURIComponent('Choose a photo to upload.'));
    const allowedTypes = new Map([['image/jpeg', '.jpg'], ['image/png', '.png'], ['image/webp', '.webp'], ['image/gif', '.gif'], ['image/heic', '.heic'], ['image/heif', '.heif']]);
    const ext = allowedTypes.get(String(image.contentType || '').toLowerCase());
    if (!ext || !imageLooksValid(image.data, String(image.contentType || '').toLowerCase())) return go(ctx.res, '/dashboard/pro/portfolio?error=' + encodeURIComponent('That file does not appear to be a supported image.'));
    if (image.data.length > 3 * 1024 * 1024) return go(ctx.res, '/dashboard/pro/portfolio?error=' + encodeURIComponent('Photo must be 3 MB or smaller.'));

    const filename = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`;
    const accents = ['violet', 'gold', 'teal', 'rose', 'slate'];
    let imageUrl = null;

    try {
      imageUrl = await uploadPortfolioObject(profile.id, filename, image);
      if (!imageUrl) throw new Error('Supabase Storage is not configured.');
      db.prepare('INSERT INTO portfolio_items (pro_id, caption, accent, image_url) VALUES (?, ?, ?, ?)').run(profile.id, caption, accents[Math.floor(Math.random() * accents.length)], imageUrl);
      // Once a professional has arranged their photos, a new upload joins the end instead of jumping the queue.
      if (portfolioStore.orderingSupported()) {
        try { db.prepare("UPDATE portfolio_items SET sort_order = (SELECT MAX(sort_order) + 1 FROM portfolio_items WHERE pro_id = ?) WHERE pro_id = ? AND sort_order IS NULL AND image_url = ? AND EXISTS (SELECT 1 FROM portfolio_items WHERE pro_id = ? AND sort_order IS NOT NULL)").run(profile.id, profile.id, imageUrl, profile.id); }
        catch (err) { console.error('Portfolio order append failed', err && err.message); }
      }
    } catch (err) {
      if (imageUrl) { try { await deletePortfolioObject(imageUrl); } catch (_) {} }
      console.error('Portfolio upload failed', { message: err && err.message, name: err && err.name, storageConfigured: Boolean(storageConfig()), keyType: storageConfig() && storageConfig().serviceKey.startsWith('sb_secret_') ? 'secret' : 'legacy', supabaseHost: storageConfig() ? new URL(storageConfig().baseUrl).host : null });
      return go(ctx.res, '/dashboard/pro/portfolio?error=' + encodeURIComponent('We could not save that photo. Please try again.'));
    }
    go(ctx.res, '/dashboard/pro/portfolio?success=' + encodeURIComponent('Photo uploaded.'));
  });

  router.post('/dashboard/pro/portfolio/:id/delete', async (ctx) => {
    const profile = requirePro(ctx); if (!profile) return;
    const itemId = Number(ctx.params.id);
    if (!Number.isInteger(itemId) || itemId <= 0) return redirect(ctx.res, '/dashboard/pro/portfolio');
    const item = db.prepare('SELECT * FROM portfolio_items WHERE id = ? AND pro_id = ?').get(itemId, profile.id);
    if (item && item.image_url) {
      try {
        if (item.image_url.startsWith('/uploads/portfolio/')) {
          const relativePath = item.image_url.replace(/^\/+/, '');
          const filePath = path.join(__dirname, '..', 'public', relativePath);
          try { fs.unlinkSync(filePath); } catch (err) { if (err.code !== 'ENOENT') console.error(err); }
        } else {
          await deletePortfolioObject(item.image_url);
        }
      } catch (err) {
        console.error('Portfolio storage delete failed', err);
        return redirect(ctx.res, '/dashboard/pro/portfolio?error=' + encodeURIComponent('We could not remove that photo. Please try again.'));
      }
    }
    db.prepare('DELETE FROM portfolio_items WHERE id = ? AND pro_id = ?').run(itemId, profile.id);
    redirect(ctx.res, '/dashboard/pro/portfolio?success=' + encodeURIComponent('Removed.'));
  });
};

if (process.env.NODE_ENV === 'test') {
  module.exports._portfolioStorage = { storageConfig, uploadPortfolioObject, deletePortfolioObject, imageLooksValid };
}
