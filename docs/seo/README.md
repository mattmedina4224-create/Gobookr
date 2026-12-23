# Local SEO: how it works

## Pages

| Address | What it is |
|---|---|
| `/discover` | All states, Colorado cities first |
| `/discover/co` | Every qualifying city in a state |
| `/discover/co/denver` | City page: services, specialties, listings |
| `/discover/co/denver/barbers` | One trade in one city |
| `/discover/co/denver/skin-fades` | One specialty in one city |

Slugs, headings and specialty terms live in `lib/seo-local.js`. Old `/discover/denver/barber` links redirect (301).

## When a page exists

- At least 5 listings (`MIN_LISTINGS`), 3 of which can be booked, called or visited online (`MIN_CONTACTABLE`).
- A professional counts with a booking page, a website or an owner. A business counts with a phone, website, booking
  link or street address. Closed businesses and name-only licence rows never count.
- City names that are really streets, suites or census labels are ignored.
- Specialty pages match only what a listing says about itself: name, services, specialties, About text.
- Anything below the bar redirects (302) to live search, which is `noindex`.

New states and cities need no code: pages appear when imported listings cross the bar.

## What Google may index

- Profiles: professionals with a booking page, website or owner; businesses that are claimed or have a phone, website
  or booking link. Others stay public and claimable but are `noindex` until they gain a detail.
- `noindex`: city and filtered searches, claim, report, login and sign-up pages, openings on days with none.
- Sitemaps contain only indexable pages: `core`, `places`, `pros`, `shops`, 5,000 addresses per file, cached a day.
- Preview deployments disallow everything in robots.txt.

## Database cost

- Counting happens in Postgres and only qualifying rows come back.
- Counts are kept in memory for an hour per server instance, and sitemaps are cached at the edge for a day.
- A listing page loads 30 cards with named columns. There is no `SELECT *`.
- If the national count query passes about 3 seconds, store its result in a summary table refreshed after each import.

## Settings

- `PUBLIC_SITE_ORIGIN`: the address used in canonicals, sitemaps and structured data. Default `https://gobookr.com`.
- `APP_URL`: only Stripe's return pages read this in production. Share, invite and email links use the public address.
- `GOOGLE_SITE_VERIFICATION`: Search Console HTML-tag token.
