'use strict';

const db = require('../db');
const { layout } = require('../lib/layout');
const { send, redirect, flashFromQuery } = require('../lib/http');
const { escapeHtml } = require('../lib/util');
const { requireClaimProfile } = require('../lib/claims');
const { MAX_PENDING_CLAIMS } = require('../lib/shop-approval');

function pendingClaim(proId, userId) {
  return db.prepare("SELECT id FROM profile_claims WHERE pro_id = ? AND claimant_user_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 1").get(proId, userId);
}

module.exports = function (router) {
  router.get('/pro/:id/claim', async (ctx) => {
    const pro = requireClaimProfile(ctx, ctx.params.id, { allowOwner: true });
    if (!pro) return;

    if (ctx.currentUser && Number(pro.user_id) === Number(ctx.currentUser.id)) return redirect(ctx.res, '/dashboard/pro');
    const signedIn = Boolean(ctx.currentUser);
    const alreadyPending = signedIn ? Boolean(pendingClaim(pro.id, ctx.currentUser.id)) : false;
    if (pro.user_id || pro.claim_status === 'claimed') return send(ctx.res, layout({ title: 'Profile already claimed', robots: 'noindex,follow', currentUser: ctx.currentUser, session: ctx.session, body: `<section class="section container" style="max-width:640px;"><h1>This profile has already been claimed</h1><p>The professional manages this profile. If something on it is wrong, you can report it from the profile page.</p><p><a class="btn" href="/pro/${pro.id}">View profile</a></p></section>` }), 409);
    const actionHtml = alreadyPending
      ? `<div class="panel claim-status-card"><span class="badge category">Under review</span><h2>Claim request received</h2><p class="muted">We’re reviewing the ownership details you submitted. You can keep using Tovara while the profile remains public.</p><p class="muted claim-next-step"><strong>What happens next:</strong> after approval, this profile will be connected to your account and your 30-day professional trial will begin.</p></div>`
      : signedIn
        ? `<form class="claim-review-form" method="POST" action="/pro/${pro.id}/claim"><input type="hidden" name="_csrf" value="${escapeHtml(ctx.session?.csrf_token || '')}" /><div class="field"><label for="verification_method">How can we verify you?</label><select id="verification_method" name="verification_method" required><option value="">Choose one</option><option value="booking_profile">Booking profile or website</option><option value="social_account">Professional social account</option><option value="business_contact">Business email or phone</option><option value="license">Professional license</option><option value="other">Other proof</option></select></div><div class="field"><label for="verification_evidence">Verification details</label><textarea id="verification_evidence" name="verification_evidence" rows="4" maxlength="1000" required placeholder="Paste a public link or explain how Tovara can verify that this profile is yours."></textarea></div><button class="btn claim-submit" type="submit">Submit claim for review</button></form><p class="muted" style="margin-top:12px;">Tovara will verify ownership before transferring control of the listing. Your 30-day professional trial starts only after approval.</p>`
        : `<a class="btn" href="/signup?role=pro&claim=${pro.id}">Create an account to claim</a> <a class="btn secondary" href="/login?claim=${pro.id}">Log in</a>`;
    const steps = [
      ['Sign in or create a free account', 'Use the email you want to manage this profile with.'],
      ['Show us it’s you', 'Share your booking page, a professional social account, your license or business contact. Tovara reviews every claim.'],
      ['Make it yours', 'Add photos, services and prices. Your 30-day Tovara Professional trial starts after approval, then $20/month plus applicable taxes.'],
    ];
    const body = `<section class="section container tv-claim-page"><div class="tv-claim-layout"><div class="card tv-claim-main"><span class="badge category">Unclaimed profile</span><h1>Claim ${escapeHtml(pro.business_name)}</h1><p class="lede">If this is you, claim the profile to manage your information, photos, services and booking link on Tovara.</p><div class="tv-claim-listing"><strong>${escapeHtml(pro.business_name)}</strong>${pro.workplace_name ? `<span>${escapeHtml(pro.workplace_name)}</span>` : ''}<span class="muted">${escapeHtml(pro.city)}, ${escapeHtml(pro.state)}</span><a href="/pro/${pro.id}">View public profile</a></div>${actionHtml}</div><aside class="tv-claim-steps" aria-label="How claiming works"><h2>How claiming works</h2><ol>${steps.map(([t, d]) => `<li><strong>${t}</strong><span>${d}</span></li>`).join('')}</ol><p>Your profile stays public while we review. Nothing changes until ownership is confirmed.</p></aside></div></section>`;
    send(ctx.res, layout({ title: `Claim ${pro.business_name}`, robots: 'noindex,follow', currentUser: ctx.currentUser, session: ctx.session, flash: flashFromQuery(ctx.query), body }));
  });

  router.post('/pro/:id/claim', async (ctx) => {
    const pro = requireClaimProfile(ctx, ctx.params.id);
    if (!pro) return;
    if (!ctx.currentUser) return redirect(ctx.res, `/login?claim=${pro.id}`);

    const verificationMethod = String(ctx.body.verification_method || '').trim();
    const verificationEvidence = String(ctx.body.verification_evidence || '').trim().slice(0, 1000);
    const allowedMethods = new Set(['booking_profile', 'social_account', 'business_contact', 'license', 'other']);
    if (!allowedMethods.has(verificationMethod) || verificationEvidence.length < 3) {
      return redirect(ctx.res, `/pro/${pro.id}/claim?error=` + encodeURIComponent('Please choose a verification method and provide verification details.'));
    }

    // One person rarely has more than a few profiles to claim; many at once is a sign of trouble.
    const waiting = db.prepare("WITH fresh_read AS (SELECT 1) SELECT COUNT(*)::int AS n FROM profile_claims WHERE claimant_user_id = ? AND status = 'pending' AND pro_id <> ?").get(ctx.currentUser.id, pro.id);
    if (Number(waiting && waiting.n) >= MAX_PENDING_CLAIMS) return redirect(ctx.res, `/pro/${pro.id}/claim?error=` + encodeURIComponent(`You already have ${MAX_PENDING_CLAIMS} claims waiting. We’ll review those first.`));

    // Check ownership in the write itself, not just the potentially cached lookup.
    // The single statement locks the listing and makes repeated requests idempotent.
    const result = db.prepare(`WITH eligible_profile AS (
      UPDATE pro_profiles SET claim_status = 'claim_pending', claim_requested_at = CURRENT_TIMESTAMP
      WHERE id = ? AND user_id IS NULL AND claim_status IN ('unclaimed', 'claim_pending')
      RETURNING id
    )
    INSERT INTO profile_claims (pro_id, claimant_user_id, status, verification_method, verification_evidence, requested_at)
    SELECT id, ?, 'pending', ?, ?, CURRENT_TIMESTAMP FROM eligible_profile
    ON CONFLICT (pro_id, claimant_user_id) WHERE status = 'pending'
    DO UPDATE SET verification_method = EXCLUDED.verification_method,
                  verification_evidence = EXCLUDED.verification_evidence
    RETURNING id`).run(pro.id, ctx.currentUser.id, verificationMethod, verificationEvidence);
    if (!result.changes) return send(ctx.res, layout({ title: 'Profile not available to claim', robots: 'noindex,follow', currentUser: ctx.currentUser, session: ctx.session, body: `<section class="section container" style="max-width:640px;"><h1>This profile is not available to claim</h1><p>It may already be claimed or under review.</p><p><a class="btn" href="/pro/${pro.id}">View profile</a></p></section>` }), 409);
    redirect(ctx.res, `/pro/${pro.id}/claim`);
  });
};
