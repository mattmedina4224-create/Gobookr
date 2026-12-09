'use strict';
// Walkthrough content: deterministic, versioned, no AI. Each step highlights a real element on a real page.
//
// Step fields
//   key       stable id (events, progress and admin edits refer to it)
//   title     short heading (≤ 80 chars)     body  one or two sentences (≤ 400 chars)
//   page      where the step lives: { match: RegExp source tested against location.pathname + search, go: href }
//   targets   CSS selectors tried in order; the first visible match is highlighted. None found → the step shows
//             without a highlight (the page may differ on mobile), never an error.
//   check     checklist item key: when that item is already done the step counts as completed automatically.
//   requires  feature key from flags.features(); the step is left out where that feature is off.
//   when      'has_profile' | 'no_profile' | 'has_shop' | 'no_shop' — which accounts see it.
//   cta       optional { label, href } shown as the step's action button.
//
// Copy rules: describe only what Tovara does today; never promise outcomes, invent numbers, or mention features
// switched off in this environment. Prices: Tovara Professional is $20/month after a 30-day free trial; business
// pages are free.

const TOUR_VERSION = 1;
const SHOP = '/dashboard/shop';

const TOURS = {
  customer: [
    { key: 'c_welcome', title: 'Welcome to Tovara', body: 'Tovara helps you find barbers, stylists, nail, lash and brow pros and more near you, then book with them directly. This short tour shows you around.', page: { match: '^/dashboard/customer', go: '/dashboard/customer' }, targets: ['.customer-dashboard-hero'] },
    { key: 'c_categories', title: 'What are you looking for?', body: 'Pick the services you care about. The guide uses them to suggest searches; you can change them any time.', page: { match: '^/dashboard/customer', go: '/dashboard/customer' }, targets: ['#tovara-guide-checklist'], check: 'categories', action: 'choose_categories' },
    { key: 'c_search', title: 'Search by service and place', body: 'Type a service, specialty or name, then a city or ZIP. Results are real local listings.', page: { match: '^/search', go: '/search' }, targets: ['.gb-search-form', '#refine-q'], check: 'search' },
    { key: 'c_filters', title: 'Narrow it down', body: 'Use distance and the service filters to focus on professionals close to you.', page: { match: '^/search', go: '/search' }, targets: ['.distance-control', '.category-pills', '.gb-refine'] },
    { key: 'c_profiles', title: 'Explore a professional', body: 'Open any result to see their services, portfolio photos and where they work.', page: { match: '^/search', go: '/search' }, targets: ['.search-card', '.favorite-card', '.search-results-page'] },
    { key: 'c_favorites', title: 'Save your favorites', body: 'Tap the heart on a profile to save it. Favorites are private; professionals only see their total number of saves.', page: { match: '^/dashboard/customer', go: '/dashboard/customer' }, targets: ['#favorites-heading', '.customer-favorites-section'], check: 'favorite' },
    { key: 'c_booking', title: 'Booking happens on their site', body: 'The Book button takes you to the professional’s own booking page (like Vagaro, Square or Booksy). Tovara doesn’t take payment or hold your appointment.', page: { match: '^/dashboard/customer', go: '/dashboard/customer' }, targets: ['.customer-browse-btn'] },
    { key: 'c_following', title: 'Follow for updates', body: 'Follow professionals to see their latest work and openings in your Following feed.', page: { match: '^/dashboard/customer', go: '/dashboard/customer' }, targets: ['a[href="/following"]'], check: 'follow' },
  ],

  professional: [
    // Accounts that don't have a professional profile yet (a customer account that chose "I'm a professional").
    { key: 'p_find', when: 'no_profile', title: 'Find your existing profile', body: 'Many professionals are already listed on Tovara from public booking pages. Search for your name or workplace and claim it — that keeps your existing listing instead of creating a duplicate.', page: { match: '^/join/individual', go: '/join/individual' }, targets: ['main form', 'main'], check: 'claim', cta: { label: 'Find my profile', href: '/join/individual' } },
    { key: 'p_create', when: 'no_profile', title: 'Or create a new profile', body: 'Not listed yet? Create your profile from the same page. Guided setup walks you through it.', page: { match: '^/join/individual', go: '/join/individual' }, targets: ['form[action="/join/create"]', 'main'] },
    // Accounts with a professional profile.
    { key: 'p_welcome', when: 'has_profile', title: 'Your professional workspace', body: 'Everything for your profile lives here: setup, services, portfolio, analytics and billing.', page: { match: '^/dashboard/pro$', go: '/dashboard/pro' }, targets: ['.pro-dash-nav', '.pro-page-header'] },
    { key: 'p_specialties', when: 'has_profile', title: 'Choose your specialties', body: 'Specialties decide which searches you appear in. Pick every service type you actually offer.', page: { match: '^/dashboard/pro/onboarding', go: '/dashboard/pro/onboarding?step=categories' }, targets: ['.setup-category', 'main form'], check: 'specialties' },
    { key: 'p_services', when: 'has_profile', title: 'Add your services', body: 'List the services customers can book, with prices and times if you like.', page: { match: '^/dashboard/pro/onboarding', go: '/dashboard/pro/onboarding?step=services' }, targets: ['main form'], check: 'services' },
    { key: 'p_bio', when: 'has_profile', title: 'Tell customers about you', body: 'Write a short bio and add your price range and years of experience. Plain, specific details help customers choose.', page: { match: '^/dashboard/pro/onboarding', go: '/dashboard/pro/onboarding?step=details' }, targets: ['textarea[name="bio"]', 'main form'], check: 'details' },
    { key: 'p_headshot', when: 'has_profile', title: 'Add a professional headshot', body: 'A clear photo of you appears on your profile and in search results.', page: { match: '^/dashboard/pro/profile', go: '/dashboard/pro/profile' }, targets: ['form[action="/dashboard/pro/profile-photo"]', 'main'], check: 'headshot' },
    { key: 'p_portfolio', when: 'has_profile', title: 'Show your work', body: 'Upload photos of your own work. Only your photos appear on your listing.', page: { match: '^/dashboard/pro/portfolio', go: '/dashboard/pro/portfolio' }, targets: ['form[action="/dashboard/pro/portfolio"]', 'main'], check: 'portfolio' },
    { key: 'p_booking', when: 'has_profile', title: 'Connect your booking link', body: 'Paste the link to your booking page (Vagaro, Square, Booksy, GlossGenius and others). Customers tap Book and go straight there.', page: { match: '^/dashboard/pro/onboarding', go: '/dashboard/pro/onboarding?step=booking' }, targets: ['input[name="booking_url"]', 'main form'], check: 'booking' },
    { key: 'p_social', when: 'has_profile', title: 'Add your social links', body: 'Link your Instagram, TikTok, Facebook or website so customers can see more of your work.', page: { match: '^/dashboard/pro/onboarding', go: '/dashboard/pro/onboarding?step=extras' }, targets: ['input[name="instagram_url"]', 'main form'], check: 'social' },
    { key: 'p_license', when: 'has_profile', title: 'License verification', body: 'Add your license number and state. Tovara’s team checks it and shows a Verified badge once it’s confirmed. It’s optional, but customers notice it.', page: { match: '^/dashboard/pro/onboarding', go: '/dashboard/pro/onboarding?step=extras' }, targets: ['input[name="license_number"]', 'main form'], check: 'license' },
    { key: 'p_publish', when: 'has_profile', title: 'Finish setup', body: 'Review everything and finish setup to make your profile visible to customers.', page: { match: '^/dashboard/pro/onboarding', go: '/dashboard/pro/onboarding?step=review' }, targets: ['form[action="/dashboard/pro/onboarding/finish"]', 'main form'], check: 'publish' },
    { key: 'p_analytics', when: 'has_profile', title: 'See who’s interested', body: 'Analytics shows profile views, saves and booking-link clicks. A booking-link click means someone went to your booking page; Tovara can’t see whether they booked.', page: { match: '^/dashboard/pro', go: '/dashboard/pro' }, targets: ['.pro-interest', '.pro-dash-nav a[href="/dashboard/pro/analytics"]'] },
    { key: 'p_jobs', when: 'has_profile', title: 'Explore job opportunities', body: 'Businesses on Tovara post openings. Browse jobs and keep a résumé ready to apply.', page: { match: '^/dashboard/pro', go: '/dashboard/pro' }, targets: ['.pro-dash-nav a[href="/dashboard/pro/jobs"]'] },
    { key: 'p_plan', when: 'has_profile', title: 'Your Tovara Professional plan', body: 'Your profile includes a 30-day free trial, then Tovara Professional is $20/month to keep it searchable. Billing shows your status and lets you manage your plan.', page: { match: '^/dashboard/pro', go: '/dashboard/pro' }, targets: ['.pro-dash-nav a[href="/dashboard/pro/billing"]'] },
  ],

  business: [
    { key: 'b_find', when: 'no_shop', title: 'Find and claim your business', body: 'Your business may already have a free page on Tovara. Search for it, open its page and choose Claim. Our team verifies ownership before you can manage it.', page: { match: '^/search', go: '/search?type=businesses' }, targets: ['.gb-search-form', 'main'], check: 'claim', cta: { label: 'Find my business', href: '/search?type=businesses' } },
    { key: 'b_create', when: 'no_shop', title: 'Or create a business page', body: 'Not listed? Choose Business on the Join page to start a free business page.', page: { match: '^/join$', go: '/join' }, targets: ['a[href="/signup?role=storefront"]', 'main'] },
    { key: 'b_welcome', when: 'has_shop', title: 'Welcome to My Business', body: 'Manage your business page, team, hiring and analytics from here. Business pages are free.', page: { match: '^/dashboard/shop', go: SHOP }, targets: ['.ta-sidebar', '.tb-strength'] },
    { key: 'b_details', when: 'has_shop', title: 'Complete your business details', body: 'Add your address, phone, hours, description and links so customers know what to expect.', page: { match: '^/dashboard/shop', go: SHOP + '?tab=settings' }, targets: ['.ta-sidebar a[href*="tab=settings"]', '.ta-sidebar a[href*="tab=profile"]'], check: 'basics' },
    { key: 'b_photos', when: 'has_shop', title: 'Upload your logo and photos', body: 'Your logo, a cover photo and a few photos of your space make your page look complete.', page: { match: '^/dashboard/shop', go: SHOP + '?tab=photos' }, targets: ['.ta-sidebar a[href*="tab=photos"]'], check: 'logo' },
    { key: 'b_services', when: 'has_shop', title: 'List your services', body: 'Add your main services and prices so customers can compare.', page: { match: '^/dashboard/shop', go: SHOP + '?tab=services' }, targets: ['.ta-sidebar a[href*="tab=services"]'], check: 'services' },
    { key: 'b_team', when: 'has_shop', title: 'Add your team', body: 'Invite the professionals who work with you. They join from their own Tovara account, and you can manage the team from My Team.', page: { match: '^/dashboard/shop', go: SHOP + '?tab=team' }, targets: ['.ta-sidebar a[href*="tab=team"]'], check: 'team' },
    { key: 'b_sponsor', when: 'has_shop', requires: 'businessTeams', title: 'Cover your team’s plans', body: 'You can choose to pay for Tovara Professional for members of your team from My Team. Nothing is charged until you confirm it.', page: { match: '^/dashboard/shop', go: SHOP + '?tab=team' }, targets: ['.ta-sidebar a[href*="tab=team"]'] },
    { key: 'b_jobs', when: 'has_shop', title: 'Post a job', body: 'Hiring? Create a job post in Recruiting and review applications in one place.', page: { match: '^/dashboard/shop', go: SHOP + '?tab=recruiting' }, targets: ['.ta-sidebar a[href*="tab=recruiting"]'], check: 'jobs' },
    { key: 'b_analytics', when: 'has_shop', title: 'Track interest', body: 'Analytics shows business page views and booking-link clicks over time.', page: { match: '^/dashboard/shop', go: SHOP + '?tab=analytics' }, targets: ['.ta-sidebar a[href*="tab=analytics"]'] },
    { key: 'b_publish', when: 'has_shop', title: 'Publish your page', body: 'When you’re happy with it, publish your page so customers can find it.', page: { match: '^/dashboard/shop', go: SHOP + '?tab=listing' }, targets: ['.ta-sidebar a[href*="tab=listing"]', '.tb-strength'], check: 'publish' },
  ],
};

const AUDIENCES = Object.keys(TOURS);
const allSteps = () => AUDIENCES.flatMap((a) => TOURS[a].map((s) => ({ ...s, audience: a })));

// The steps one account sees, with admin wording applied and the shop id filled into business links.
function stepsFor(audience, { hasProfile = false, hasShop = false, shopId = null, features = {}, overrides = {} } = {}) {
  const list = TOURS[audience] || [];
  return list.filter((s) => {
    if (s.requires && !features[s.requires]) return false;
    if (s.when === 'has_profile' && !hasProfile) return false;
    if (s.when === 'no_profile' && hasProfile) return false;
    if (s.when === 'has_shop' && !hasShop) return false;
    if (s.when === 'no_shop' && hasShop) return false;
    return true;
  }).map((s) => {
    const o = overrides[`${audience}:${s.key}`];
    let go = s.page.go;
    if (shopId && go.startsWith(SHOP)) go = SHOP + (go.includes('?') ? go.slice(SHOP.length).replace('?', `?shop=${Number(shopId)}&`) : `?shop=${Number(shopId)}`);
    return { key: s.key, title: o ? o.title : s.title, body: o ? o.body : s.body, match: s.page.match, go, targets: s.targets, check: s.check || null, action: s.action || null, cta: s.cta || null };
  });
}

module.exports = { TOURS, TOUR_VERSION, AUDIENCES, allSteps, stepsFor };
