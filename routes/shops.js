'use strict';

const db = require('../db');
const { layout } = require('../lib/layout');
const { send, flashFromQuery } = require('../lib/http');
const { escapeHtml } = require('../lib/util');
const ShopProfile = require('../lib/shop-profile');
const { shopCategoryLabel } = require('../lib/shop-categories');
const { renderProfile, structuredData, metaDescription } = require('../lib/shop-profile-view');
const ShopAnalytics = require('../lib/shop-analytics');
const { siteUrl, appOrigin } = require('../lib/site-url');
const seo = require('../lib/seo-local');
const { localLinks, breadcrumbData } = require('./local');
const { shopFavoriteControl } = require('../lib/favorites');
const { websiteForListing } = require('../lib/shop-websites');

// Public fields only: never contact emails, outreach notes or other internal columns.
const PUBLIC_COLUMNS = `id, owner_user_id, name, description, city, state, street_address, suite, zip_code, phone, website_url, booking_url, logo_url, cover_url,
  claim_status, source_name, source_checked_at, latitude, longitude, operational_status, tagline, neighborhood, cover_position, hours, social_links,
  specialties, amenities, profile_published_at`;
const parseJson = (v, d) => { if (v == null) return d; if (typeof v === 'string') { try { return JSON.parse(v); } catch { return d; } } return v; };

const CLAIM_METHODS = { business_contact: 'Business email or phone', booking_profile: 'Business website or booking page', social_account: 'Business social account', license: 'Business license', other: 'Other proof' };
function shopForClaim(id) { return db.prepare('SELECT * FROM shops WHERE id = ?').get(id); }
function pendingShopClaim(shopId, userId) { return db.prepare("SELECT id FROM shop_claims WHERE shop_id = ? AND claimant_user_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 1").get(shopId, userId); }

module.exports = function (router) {
  // Counts a "Book" click, then sends the visitor to the business's own booking page.
  router.get('/shop/:id/book', async (ctx) => {
    const id = Number(ctx.params.id);
    const shop = Number.isInteger(id) && id > 0 ? db.prepare('SELECT id, owner_user_id, claim_status, booking_url FROM shops WHERE id = ?').get(id) : null;
    const booking = shop ? ShopProfile.publicUrl(shop.booking_url) : '';
    if (!shop || !booking || !/^https?:\/\//i.test(booking)) return send(ctx.res, layout({ title: 'Booking not available', robots: 'noindex,follow', currentUser: ctx.currentUser, session: ctx.session, body: '<section class="section container"><div class="panel"><h1>Online booking is not connected</h1><p>This business has not added a booking link yet.</p></div></section>' }), 404);
    const isOwner = Boolean(shop.claim_status === 'claimed' && ctx.currentUser && Number(shop.owner_user_id) === Number(ctx.currentUser.id));
    ShopAnalytics.record(shop.id, 'booking_click', { req: ctx.req, isOwner });
    ctx.res.writeHead(302, { Location: booking, 'Cache-Control': 'no-store', 'Referrer-Policy': 'strict-origin-when-cross-origin' });
    ctx.res.end();
  });

  router.get('/shop/:id', async (ctx) => {
    const id = Number(ctx.params.id);
    const shop = Number.isInteger(id) && id > 0 ? db.prepare(`SELECT ${PUBLIC_COLUMNS} FROM shops WHERE id = ?`).get(id) : null;
    if (!shop) return require('../lib/not-found').sendNotFound(ctx, 'shop');
    let claimed = shop.claim_status === 'claimed';
    const isOwner = Boolean(claimed && ctx.currentUser && Number(shop.owner_user_id) === Number(ctx.currentUser.id));
    // Owners see their own saves immediately (bypasses the per-instance read cache).
    if (isOwner) { Object.assign(shop, db.prepare(ShopProfile.FRESH + `SELECT ${PUBLIC_COLUMNS} FROM shops WHERE id = ?`).get(id)); claimed = shop.claim_status === 'claimed'; }
    Object.assign(shop, { hours: parseJson(shop.hours, {}), social_links: parseJson(shop.social_links, {}), specialties: parseJson(shop.specialties, []), amenities: parseJson(shop.amenities, []) });
    const indexable = seo.shopIsIndexable(shop); // same stored fields the sitemap uses
    if (!claimed) shop.website_url = websiteForListing(shop.name, shop.website_url); // hides expired, resold and unrelated addresses
    const mode = isOwner && ctx.query?.preview === '1' ? 'preview' : (claimed && !shop.profile_published_at ? 'base' : 'public');
    const full = claimed && (mode === 'preview' || Boolean(shop.profile_published_at));
    // Unpublished and unclaimed pages show factual fields only, so they skip the gallery, services and team queries.
    const profile = full ? ShopProfile.loadProfile(shop.id, { fresh: isOwner })
      : { categories: db.prepare('SELECT category FROM shop_categories WHERE shop_id = ? ORDER BY category').all(shop.id).map((r) => r.category), photos: [], services: [], team: [] };
    // Unclaimed pages only: professionals who name this business on their own profiles (shown as unconfirmed).
    const listedPros = claimed ? [] : db.prepare(`SELECT id, business_name, professional_handle, category, profile_photo_url, booking_url, license_verified, initials FROM pro_profiles
      WHERE LOWER(COALESCE(workplace_name,'')) = LOWER(?) AND LOWER(city) = LOWER(?) AND UPPER(state) = UPPER(?)
        AND (? = '' OR COALESCE(street_address,'') = '' OR LOWER(street_address) = LOWER(?)) ORDER BY business_name ASC LIMIT 50`)
      .all(shop.name, shop.city, shop.state, String(shop.street_address || ''), String(shop.street_address || ''));
    // Reviews Tovara customers left for the professionals shown on a published page (two bounded queries).
    const reviews = full ? ShopProfile.teamReviews(profile.team.map((p) => p.id)) : null;
    // Professionals see where they stand with a claimed business (request to join, invited, on the team).
    const relationship = claimed && ctx.currentUser?.role === 'pro' ? ShopProfile.teamRelationship(ctx.currentUser, shop.id) : null;
    if (mode !== 'preview') ShopAnalytics.record(shop.id, 'profile_view', { req: ctx.req, isOwner });
    const saved = ctx.currentUser?.role === 'customer' ? ShopProfile.shopSaved(ctx.currentUser.id, shop.id) : false;
    const origin = appOrigin();
    const body = renderProfile({ shop, profile, listedPros, mode, canEdit: isOwner, relationship, csrf: ctx.session?.csrf_token || '', reviews,
      saveControl: shopFavoriteControl(shop, ctx, saved), saveControlCompact: shopFavoriteControl(shop, ctx, saved), shareUrl: `${origin}/shop/${Number(shop.id)}`,
      tovaraBooking: claimed && require('../lib/scheduler/store').enabledFor(shop.id) });
    const shopUrl = siteUrl('/shop/' + shop.id);
    const local = localLinks({ state: shop.state, city: shop.city, categories: profile.categories });
    const business = structuredData(shop, profile, full, shopUrl);
    const graph = local.crumbs.length ? (({ '@context': context, ...node }) => ({ '@context': context, '@graph': [node, breadcrumbData([...local.crumbs, { name: shop.name, path: '/shop/' + shop.id }])] }))(business) : business;
    // Chains and suites repeat a name within a city; the street keeps each page's title distinct (indexed lookup).
    const street = String(shop.street_address || '').trim();
    const twin = street && db.prepare("SELECT 1 AS twin FROM shops WHERE LOWER(name) = LOWER(?) AND LOWER(city) = LOWER(?) AND UPPER(state) = UPPER(?) AND id <> ? LIMIT 1").get(shop.name, shop.city, shop.state, shop.id);
    const kind = shopCategoryLabel(profile.categories[0]);
    const cover = full ? (ShopProfile.publicUrl(shop.cover_url) || ShopProfile.publicUrl(profile.photos[0] && profile.photos[0].image_url)) : '';
    send(ctx.res, layout({
      title: shop.name + (twin ? ', ' + street : '') + (shop.city ? ' · ' + (kind ? kind + ' in ' : '') + shop.city + ', ' + shop.state : ''),
      description: metaDescription(shop, profile, full), canonical: shopUrl, robots: mode === 'preview' ? 'noindex,nofollow' : indexable ? '' : 'noindex,follow',
      structuredData: graph, shareImage: cover,
      currentUser: ctx.currentUser, session: ctx.session, flash: flashFromQuery(ctx.query), body: body + (mode === 'preview' ? '' : local.html) + (isOwner || mode === 'preview' || !claimed ? '' : `<div class="bp-wrap bp-report"><a href="/report?type=shop&amp;id=${Number(shop.id)}" rel="nofollow">Report this listing</a></div>`),
    }));
  });
  router.get('/shop/:id/claim', async (ctx) => {
    const id = Number(ctx.params.id); const shop = Number.isInteger(id) && id > 0 ? shopForClaim(id) : null;
    if (!shop) return require('../lib/not-found').sendNotFound(ctx, 'shop');
    if (shop.claim_status === 'claimed') return require('../lib/http').redirect(ctx.res, `/shop/${shop.id}?error=${encodeURIComponent('This business has already been claimed.')}`);
    const signedIn = Boolean(ctx.currentUser); const pending = signedIn ? Boolean(pendingShopClaim(shop.id, ctx.currentUser.id)) : false;
    const claimPath = encodeURIComponent(`/shop/${shop.id}/claim`);
    const action = pending ? '<div class="panel"><strong>Claim request pending</strong><p class="muted">Tovara will verify ownership before transferring control of this business page.</p></div>' :
      signedIn ? `<form method="POST" action="/shop/${shop.id}/claim"><input type="hidden" name="_csrf" value="${escapeHtml(ctx.session?.csrf_token || '')}"><div class="field"><label for="verification_method">How can we verify you?</label><select id="verification_method" name="verification_method" required><option value="">Choose one</option>${Object.entries(CLAIM_METHODS).map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}</select></div><div class="field"><label for="verification_evidence">Verification details</label><textarea id="verification_evidence" name="verification_evidence" rows="4" maxlength="1000" required placeholder="Paste a public link or explain how Tovara can verify that you own or manage this business."></textarea></div><button class="btn" type="submit">Request to claim this shop</button></form>` :
      `<a class="btn" href="/signup?next=${claimPath}">Create an account to claim</a> <a class="btn secondary" href="/login?next=${claimPath}">Log in</a>`;
    send(ctx.res, layout({ title:`Claim ${shop.name}`, robots:'noindex,follow', currentUser:ctx.currentUser, session:ctx.session, flash:flashFromQuery(ctx.query), body:`<section class="section container tv-claim-page"><div class="tv-claim-layout"><div class="card tv-claim-main"><span class="badge">Unclaimed business</span><h1>Claim ${escapeHtml(shop.name)}</h1><p class="lede">If you own or manage this business, request control of its Tovara business page.</p><div class="tv-claim-listing"><strong>${escapeHtml(shop.name)}</strong><span class="muted">${escapeHtml(shop.city)}, ${escapeHtml(shop.state)}</span><a href="/shop/${shop.id}">View business page</a></div>${action}</div><aside class="tv-claim-steps" aria-label="How claiming works"><h2>How claiming works</h2><ol><li><strong>Sign in or create a free account</strong><span>Use the email you manage the business with.</span></li><li><strong>Request the page</strong><span>Tovara verifies that you own or manage the business before handing over control.</span></li><li><strong>Build your free page</strong><span>Add photos, services, hours and your team. Business pages are free.</span></li></ol><p>The page stays public while we review.</p></aside></div></section>` }));
  });

  router.post('/shop/:id/claim', async (ctx) => {
    const { redirect } = require('../lib/http');
    if (!ctx.currentUser) return redirect(ctx.res, `/login?next=${encodeURIComponent('/shop/' + String(ctx.params.id) + '/claim')}`);
    const id = Number(ctx.params.id); const shop = Number.isInteger(id) && id > 0 ? shopForClaim(id) : null;
    if (!shop) return require('../lib/not-found').sendNotFound(ctx, 'shop');
    if (shop.claim_status === 'claimed') return redirect(ctx.res, `/shop/${shop.id}`);
    const method = String(ctx.body.verification_method || '').trim();
    const evidence = String(ctx.body.verification_evidence || '').trim().slice(0, 1000);
    if (!Object.hasOwn(CLAIM_METHODS, method) || evidence.length < 3) return redirect(ctx.res, `/shop/${shop.id}/claim?error=${encodeURIComponent('Please choose how we can verify you and add the details.')}`);
    const note = `${CLAIM_METHODS[method]}: ${evidence}`;
    // One row per person and business: a new request after a decision reopens that person's earlier row, because the
    // table allows only one row per status and a second rejection would otherwise fail.
    if (!pendingShopClaim(shop.id, ctx.currentUser.id)) {
      const reopened = db.prepare(`UPDATE shop_claims SET status = 'pending', verification_note = ?, requested_at = CURRENT_TIMESTAMP, reviewed_at = NULL
        WHERE id = (SELECT id FROM shop_claims WHERE shop_id = ? AND claimant_user_id = ? ORDER BY id DESC LIMIT 1)`).run(note, shop.id, ctx.currentUser.id);
      if (!reopened.changes) db.prepare("INSERT INTO shop_claims (shop_id, claimant_user_id, status, verification_note, requested_at) VALUES (?, ?, 'pending', ?, CURRENT_TIMESTAMP) ON CONFLICT DO NOTHING").run(shop.id, ctx.currentUser.id, note);
    }
    db.prepare("UPDATE shops SET claim_status = 'pending', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND claim_status != 'claimed'").run(shop.id);
    redirect(ctx.res, `/shop/${shop.id}?success=${encodeURIComponent('Claim request received. Tovara will verify ownership before transferring control.')}`);
  });
};
