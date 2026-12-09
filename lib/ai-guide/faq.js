'use strict';
// Deterministic help answers. Most questions are answered here with no AI call at all.
//
// LINKS is the only set of places the assistant may send someone — the AI never writes URLs, it picks link keys
// from this list, and the server turns keys into hrefs. Every href is a same-site path that exists today.

const { PROFESSIONAL_CATEGORIES } = require('../pro-categories');

const shopBase = (f) => (f && f.shopId ? `/dashboard/shop?shop=${Number(f.shopId)}` : '/dashboard/shop');
const LINKS = {
  search: { label: 'Search professionals', href: () => '/search' },
  search_businesses: { label: 'Search businesses', href: () => '/search?type=businesses' },
  favorites: { label: 'Your favorites', href: () => '/dashboard/customer#favorites-heading', audiences: ['customer'] },
  following: { label: 'Following feed', href: () => '/following', audiences: ['customer'] },
  join: { label: 'Join as a professional or business', href: () => '/join' },
  claim_profile: { label: 'Find and claim your profile', href: () => '/join/individual' },
  pro_setup: { label: 'Guided profile setup', href: () => '/dashboard/pro/onboarding?step=resume', audiences: ['professional'], needs: 'pro' },
  pro_profile: { label: 'Profile & services', href: () => '/dashboard/pro/profile', audiences: ['professional'], needs: 'pro' },
  pro_booking: { label: 'Booking link settings', href: () => '/dashboard/pro/onboarding?step=booking', audiences: ['professional'], needs: 'pro' },
  pro_portfolio: { label: 'Portfolio', href: () => '/dashboard/pro/portfolio', audiences: ['professional'], needs: 'pro' },
  pro_extras: { label: 'Social links and license', href: () => '/dashboard/pro/onboarding?step=extras', audiences: ['professional'], needs: 'pro' },
  pro_analytics: { label: 'Profile analytics', href: () => '/dashboard/pro/analytics', audiences: ['professional'], needs: 'pro' },
  pro_billing: { label: 'Billing & plan', href: () => '/dashboard/pro/billing', audiences: ['professional'], needs: 'pro' },
  pro_jobs: { label: 'Jobs & résumé', href: () => '/dashboard/pro/jobs', audiences: ['professional'], needs: 'pro' },
  jobs_board: { label: 'Job openings', href: () => '/jobs' },
  shop_overview: { label: 'My Business', href: (f) => shopBase(f), audiences: ['business'], needs: 'shop' },
  shop_details: { label: 'Business details', href: (f) => `${shopBase(f)}&tab=settings`, audiences: ['business'], needs: 'shop' },
  shop_photos: { label: 'Photos & branding', href: (f) => `${shopBase(f)}&tab=photos`, audiences: ['business'], needs: 'shop' },
  shop_team: { label: 'My Team', href: (f) => `${shopBase(f)}&tab=team`, audiences: ['business'], needs: 'shop' },
  shop_recruiting: { label: 'Recruiting', href: (f) => `${shopBase(f)}&tab=recruiting`, audiences: ['business'], needs: 'shop' },
  shop_analytics: { label: 'Business analytics', href: (f) => `${shopBase(f)}&tab=analytics`, audiences: ['business'], needs: 'shop' },
  report: { label: 'Report or correct a listing', href: () => '/report' },
};

// Resolve link keys for this account: drops unknown keys and links to areas the account can't use.
function resolveLinks(keys, facts, audience) {
  const out = []; const seen = new Set();
  for (const k of Array.isArray(keys) ? keys : []) {
    const l = LINKS[k];
    if (!l || seen.has(k)) continue;
    if (l.audiences && !l.audiences.includes(audience)) continue;
    if (l.needs === 'pro' && !(facts && facts.pro)) continue;
    if (l.needs === 'shop' && !(facts && facts.shopId)) continue;
    seen.add(k); out.push({ key: k, label: l.label, href: l.href(facts) });
    if (out.length >= 3) break;
  }
  return out;
}

// Intent → per-audience answer. `any` is used when there's no audience-specific text.
const INTENTS = [
  { key: 'claim_business', patterns: [/\bclaim\b.*\b(business|shop|salon|studio|store)\b/, /\b(my|our) (business|shop|salon)\b.*\b(listed|on tovara|already)\b/],
    any: { text: 'Search for your business, open its page and choose Claim. Our team verifies that you own it before you can manage it. Business pages are free.', links: ['search_businesses'] } },
  { key: 'claim_profile', patterns: [/\bclaim\b.*\b(profile|listing|page)\b/, /\b(my|existing) (profile|listing)\b.*\b(already|exist|found|listed)\b/, /\bclaim (it|mine)\b/],
    any: { text: 'Search for your name or workplace on the Find your profile page and choose Claim. Tovara checks ownership with real evidence before the profile is attached to your account, so it can take a little while. Once approved, your 30-day free trial starts.', links: ['claim_profile'] },
    business: { text: 'To claim a business, search for it, open its page and choose Claim. To claim a professional profile for yourself, use Find your profile. Our team verifies ownership before anything is attached to your account.', links: ['search_businesses', 'claim_profile'] } },
  { key: 'add_employees', patterns: [/\b(add|invite|bring)\b.*\b(employee|employees|staff|team|stylists|barbers|pros|professionals)\b/, /\bmanage (my )?team\b/, /\bteam members?\b/],
    business: { text: 'Open My Team and invite professionals by name. They accept from their own Tovara account; you never see their private email. You can reorder, retitle or remove members there.', links: ['shop_team'] },
    professional: { text: 'Businesses add professionals from their My Business dashboard. If a business invited you, accept it from My workplaces in your dashboard.', links: [] },
    any: { text: 'Team management is part of My Business, for verified business owners. If you own a business, claim it first.', links: ['search_businesses'] } },
  { key: 'improve_profile', patterns: [/\bimprove\b.*\b(profile|page|listing)\b/, /\b(better|complete|finish)\b.*\b(profile|page|listing)\b/, /\bprofile (tips|strength|score)\b/, /\bmore (clients|customers|views)\b/],
    professional: { text: 'Your checklist above shows exactly what’s missing, most useful first. Profiles with a headshot, portfolio photos, services and a booking link give customers what they need to choose you.', links: ['pro_setup', 'pro_portfolio'] },
    business: { text: 'Your checklist above shows what’s missing. A logo, cover photo, a few photos of your space, your services and a published page make the biggest difference.', links: ['shop_details', 'shop_photos'] },
    any: { text: 'If you offer services, join as a professional to build a profile; the guide then shows what to complete.', links: ['join'] } },
  { key: 'find_pro', patterns: [/\b(find|search|looking for|need|book)\b.*\b(barber|stylist|hair|nail|lash|brow|wax|tattoo|massage|makeup|color|colorist|esthetician|pro|professional)s?\b/, /\bnear me\b/],
    any: { text: 'Search by service and your city or ZIP, then use distance to stay close. Every result is a real listing; open one to see services and photos, then book on the professional’s own booking page.', links: ['search'] } },
  { key: 'post_job', patterns: [/\b(post|create|add|list)\b.*\bjobs?\b/, /\bhir(e|ing)\b/, /\bjob (post|posting|listing)s?\b/],
    business: { text: 'Open Recruiting and create a job post. Applications and messages arrive there too.', links: ['shop_recruiting'] },
    professional: { text: 'Businesses post jobs from My Business. As a professional you can browse openings and keep a résumé ready under Jobs & résumé.', links: ['pro_jobs', 'jobs_board'] },
    any: { text: 'Job posts are created by verified business owners in My Business. You can browse open jobs any time.', links: ['jobs_board'] } },
  { key: 'subscription', patterns: [/\bsubscription\b/, /\b(plan|pricing|price|cost|pay|billing|trial|\$20|20 dollars)\b/, /\bwhat (does|do) (my )?(plan|membership)\b/],
    professional: { text: 'Tovara Professional is $20/month after a 30-day free trial. It keeps your profile searchable and includes your dashboard, portfolio, booking link, analytics and marketing tools. Billing shows your status and lets you manage the plan; nothing is charged without your confirmation.', links: ['pro_billing'] },
    business: { text: 'Business pages and team management are free. Professionals on your team have their own Tovara Professional plan ($20/month after a 30-day free trial).', links: ['shop_overview'] },
    any: { text: 'Searching and saving favorites is free for customers. Professionals pay $20/month for Tovara Professional after a 30-day free trial; business pages are free.', links: ['join'] } },
  { key: 'booking_link', patterns: [/\bbooking (link|url|site|page)\b/, /\b(connect|add|link)\b.*\b(booking|vagaro|square|booksy|glossgenius|squire|boulevard|schedul)/],
    professional: { text: 'Paste the link to your booking page (Vagaro, Square, Booksy, GlossGenius, SQUIRE and others) in the Booking step. Customers who tap Book go straight there.', links: ['pro_booking'] },
    business: { text: 'Add your booking link in Location, hours & links. Customers who tap Book go to that page.', links: ['shop_details'] },
    customer: { text: 'Tovara doesn’t take bookings itself. The Book button opens the professional’s own booking page, where you choose a time and pay them directly.', links: ['search'] },
    any: { text: 'The Book button opens the professional’s own booking page.', links: ['search'] } },
  { key: 'how_booking_works', patterns: [/\bhow (do i|to) book\b/, /\bbook(ing)? (an )?appointment\b/, /\bcancel\b.*\bappointment\b/],
    any: { text: 'Bookings happen on each professional’s own booking site. Tovara sends you there from the Book button; changes and cancellations are handled on that site.', links: ['search'] } },
  { key: 'favorites', patterns: [/\bfavou?rites?\b/, /\bsave (a )?(pro|professional|profile)\b/, /\bheart\b/],
    customer: { text: 'Tap the heart on any profile to save it. Favorites are private and live on your dashboard.', links: ['favorites', 'search'] },
    any: { text: 'Favorites are for customer accounts: tap the heart on a profile to save it.', links: ['search'] } },
  { key: 'portfolio', patterns: [/\bportfolio\b/, /\b(upload|add)\b.*\b(photo|photos|pictures|work)\b/],
    professional: { text: 'Upload photos of your own work in Portfolio. Only your photos appear on your listing.', links: ['pro_portfolio'] },
    business: { text: 'Upload your logo, a cover photo and photos of your space in Photos & branding.', links: ['shop_photos'] },
    any: { text: 'Professionals add portfolio photos from their dashboard.', links: ['join'] } },
  { key: 'headshot', patterns: [/\b(headshot|profile (photo|picture)|avatar)\b/],
    professional: { text: 'Upload a clear photo of yourself in Profile & services. It appears on your profile and in search results.', links: ['pro_profile'] },
    any: { text: 'Professionals add a headshot from Profile & services in their dashboard.', links: [] } },
  { key: 'bio', patterns: [/\b(bio|biography|about me|description)\b/],
    professional: { text: 'Write your bio in the Details step of setup, along with your price range and experience. Keep it specific: what you specialize in and where you work.', links: ['pro_setup'] },
    business: { text: 'Edit your business description in Details & description. The AI Assistant tab can draft one from your page’s facts if it’s switched on for your account.', links: ['shop_details'] },
    any: { text: 'Professionals write their bio in guided setup.', links: [] } },
  { key: 'social', patterns: [/\b(instagram|tiktok|facebook|social)\b/],
    professional: { text: 'Add your Instagram, TikTok, Facebook or website in the Extras step of setup.', links: ['pro_extras'] },
    business: { text: 'Add your website and social links in Location, hours & links.', links: ['shop_details'] },
    any: { text: 'Professionals and businesses add their social links from their dashboard.', links: [] } },
  { key: 'license', patterns: [/\blicen[cs]e\b/, /\bverif(y|ied|ication)\b.*\b(badge|license|credential)\b/, /\bverified badge\b/],
    professional: { text: 'Add your license number and state in the Extras step. Tovara’s team checks it and shows a Verified badge when it’s confirmed. It’s optional.', links: ['pro_extras'] },
    any: { text: 'Professionals can submit a license for review; a Verified badge appears once Tovara’s team confirms it.', links: [] } },
  { key: 'analytics', patterns: [/\banalytics\b/, /\b(views|clicks|stats|statistics|insights)\b/],
    professional: { text: 'Analytics shows profile views, saves and booking-link clicks. A click means someone went to your booking page; Tovara can’t see whether they booked.', links: ['pro_analytics'] },
    business: { text: 'Business analytics shows page views and booking-link clicks over time.', links: ['shop_analytics'] },
    any: { text: 'Professionals and business owners see analytics in their dashboards.', links: [] } },
  { key: 'categories', patterns: [/\b(specialt(y|ies)|categor(y|ies)|services i offer)\b/],
    professional: { text: 'Choose your specialties in the Categories step and list your services in the Services step. Specialties decide which searches you appear in.', links: ['pro_setup'] },
    any: { text: `Tovara covers ${PROFESSIONAL_CATEGORIES.filter((c) => c.kind === 'profession').slice(0, 8).map((c) => c.plural.toLowerCase()).join(', ')} and more.`, links: ['search'] } },
  { key: 'report_listing', patterns: [/\b(wrong|incorrect|outdated|remove|delete|report)\b.*\b(listing|profile|page|info|information)\b/],
    any: { text: 'Use Report a listing to flag wrong or outdated information or ask for a correction or removal. Our team reviews every report.', links: ['report'] } },
  { key: 'tour', patterns: [/\b(tour|walkthrough|guide|show me around|get started|onboarding)\b/],
    any: { text: 'Choose Replay tour in this panel any time to see the walkthrough again.', links: [] } },
];

const normalize = (q) => String(q || '').toLowerCase().replace(/[’']/g, "'").replace(/[^a-z0-9$'\s]/g, ' ').replace(/\s+/g, ' ').trim();

function match(question, audience) {
  const q = normalize(question);
  if (!q) return null;
  for (const intent of INTENTS) {
    if (intent.patterns.some((p) => p.test(q))) {
      const a = intent[audience] || intent.any;
      if (!a) continue;
      return { intent: intent.key, text: a.text, links: a.links };
    }
  }
  return null;
}

// Short knowledge base for the AI path: the same approved answers, so the model works from Tovara's real behavior.
function knowledgeBase(audience) {
  return INTENTS.map((i) => { const a = i[audience] || i.any; return a ? `- ${i.key}: ${a.text}` : ''; }).filter(Boolean).join('\n');
}

module.exports = { LINKS, INTENTS, match, normalize, resolveLinks, knowledgeBase };
