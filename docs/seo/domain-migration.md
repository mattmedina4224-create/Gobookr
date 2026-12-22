# Moving gobookr.com to gettovara.com

Status on Dec 22, 2026: gettovara.com is **not registered** (Vercel's registry lookup reports it as available) and is
not attached to the Vercel project. gobookr.com DNS is at GoDaddy (`ns15/ns16.domaincontrol.com`). Nothing was changed.

## Before the move
1. Owner clears the Tovara trademark question and registers gettovara.com (and www).
2. Verify gobookr.com in Search Console and submit its sitemap. This is the baseline.
3. Launch the SEO release on gobookr.com and leave it for 4 to 6 weeks, or move first if gobookr.com has almost no
   Google traffic yet. Search Console shows which. Do not do both in the same week.
4. Add both hosts to the Vercel project without making them primary. Check HTTPS.
5. Add the new address to: Google sign-in, Meta and Square callback URLs, Stripe webhook and return URLs, the Supabase
   allow lists, and the email sender (SPF, DKIM, DMARC on the new domain).

## Move day
1. Set `PUBLIC_SITE_ORIGIN=https://gettovara.com` and `APP_URL=https://gettovara.com`, then redeploy.
2. In Vercel, make gettovara.com primary and redirect gobookr.com, www.gobookr.com and www.gettovara.com to it with
   permanent (308) redirects that keep the path.
3. **Keep webhooks working:** update the Stripe webhook address first. Stripe does not follow redirects.
4. Verify gettovara.com in Search Console, submit its sitemap, then run Change of Address on the gobookr.com property.
5. Everyone is signed out once, because login cookies belong to the old host.

## After
- Keep the gobookr.com registration and redirects for at least a year, preferably for good.
- Check Pages and Performance in Search Console weekly for 8 weeks. A temporary dip is normal.

## Rollback
Unset `PUBLIC_SITE_ORIGIN`, restore `APP_URL`, make gobookr.com primary again and remove its redirect.
Browsers can cache permanent redirects, so test with 307 for the first hour before switching to 308.
