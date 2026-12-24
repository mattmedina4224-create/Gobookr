'use strict';

const db = require('../db');
const { getSubscription, graceDaysRemaining, isWithinGrace, isTrialActive, trialDaysRemaining } = require('./subscription');

function billingBannerForUser(currentUser) {
  if (!currentUser || currentUser.role !== 'pro') return '';

  try {
    const profile = db.prepare('SELECT id FROM pro_profiles WHERE user_id = ?').get(currentUser.id);
    if (!profile) return '';
    const team=require('./business-team');
    const invitation=team.inboxBanner(currentUser);
    if(team.coverage([Number(profile.id)]).length) return invitation;
    if(invitation) return invitation;
    const subscription = getSubscription(profile.id);
    if (!subscription) return '';

    if (subscription.status === 'trialing' && !isTrialActive(subscription)) {
      return `<div class="container" style="padding-top:16px;"><div class="alert error" role="alert"><strong>Your 30-day free trial has ended.</strong> Your public profile is hidden until billing is activated. Applicable taxes may be added. <a href="/dashboard/pro/billing" style="font-weight:800;">Activate for $20/month</a></div></div>`;
    }

    if (subscription.status === 'trialing' && isTrialActive(subscription) && !(subscription.stripe_customer_id && subscription.stripe_subscription_id)) {
      const days = trialDaysRemaining(subscription);
      if (days <= 7) {
        const timeLeft = days < 1 ? 'Less than 1 day left' : `${days} day${days === 1 ? '' : 's'} left`;
        return `<div class="container" style="padding-top:16px;"><div class="alert" role="status"><strong>${timeLeft} in your free trial.</strong> Keep your profile searchable after the trial for $20/month. Set up billing to continue your membership at $20/month after your trial, plus applicable taxes. <a href="/dashboard/pro/billing" style="font-weight:800;">Set up billing</a></div></div>`;
      }
      if (days <= 14) {
        return `<div class="container" style="padding-top:16px;"><div class="alert" role="status"><strong>${days} days left in your free trial.</strong> Your profile stays live during the trial. Add billing anytime to keep it searchable afterward for $20/month plus applicable taxes. <a href="/dashboard/pro/billing" style="font-weight:800;">Review membership</a></div></div>`;
      }
    }

    if (!['past_due', 'unpaid'].includes(subscription.status)) return '';

    if (isWithinGrace(subscription)) {
      const days = graceDaysRemaining(subscription);
      return `<div class="container" style="padding-top:16px;"><div class="alert error" role="alert"><strong>Payment issue:</strong> We could not process your membership payment. You have ${days} day${days === 1 ? '' : 's'} left in your 7-day grace period before your public profile is temporarily hidden. <a href="/dashboard/pro/billing" style="font-weight:800;">Update billing</a></div></div>`;
    }

    return `<div class="container" style="padding-top:16px;"><div class="alert error" role="alert"><strong>Your public profile is temporarily hidden.</strong> Your payment grace period has ended. Update your payment method to restore your listing. <a href="/dashboard/pro/billing" style="font-weight:800;">Fix billing</a></div></div>`;
  } catch (err) {
    console.error('Could not build billing banner', err);
    return '';
  }
}

function installBillingBanner(layoutModule) {
  if (!layoutModule || typeof layoutModule.layout !== 'function' || layoutModule.__billingBannerInstalled) return;
  const baseLayout = layoutModule.layout;
  layoutModule.layout = (args) => {
    const banner = billingBannerForUser(args && args.currentUser);
    return baseLayout({ ...args, body: banner + String((args && args.body) || '') });
  };
  layoutModule.__billingBannerInstalled = true;
}

module.exports = { billingBannerForUser, installBillingBanner };
