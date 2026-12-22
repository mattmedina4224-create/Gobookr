'use strict';
// Profile completeness for professionals: what is done, and the next most valuable steps, with the reason each
// one helps customers choose (and book). Pure: callers pass the counts they already loaded.
const STEPS = [
  { key: 'booking', weight: 20, label: 'Connect your booking link', why: 'Customers can book you straight from your profile.', href: '/dashboard/pro/profile#booking_url' },
  { key: 'photo', weight: 15, label: 'Add a professional headshot', why: 'A real face builds trust before someone books.', href: '/dashboard/pro/profile#profile-photo-form' },
  { key: 'portfolio', weight: 15, label: 'Show at least 3 photos of your work', why: 'Your work is what customers compare first.', href: '/dashboard/pro/portfolio' },
  { key: 'services', weight: 15, label: 'List your services with prices', why: 'Clear prices remove the main reason people hesitate.', href: '/dashboard/pro/profile#name' },
  { key: 'bio', weight: 10, label: 'Write a short About section (2–3 sentences)', why: 'Tell people what you specialise in and what to expect.', href: '/dashboard/pro/profile#bio' },
  { key: 'featured', weight: 5, label: 'Pick a featured photo', why: 'It becomes the cover of your profile and link previews.', href: '/dashboard/pro/portfolio' },
  { key: 'workplace', weight: 5, label: 'Add where you work', why: 'Directions and nearby searches depend on it.', href: '/dashboard/pro/profile#workplace_name' },
  { key: 'experience', weight: 5, label: 'Add your years of experience or license', why: 'Credentials reassure first-time customers.', href: '/dashboard/pro/profile#years_experience' },
  { key: 'handle', weight: 5, label: 'Choose your professional handle', why: 'Makes you easy to recognise and find again.', href: '/dashboard/pro/profile#professional_handle' },
  { key: 'workplace_detail', weight: 5, label: 'Add your street address', why: 'Customers get directions and accurate distances.', href: '/dashboard/pro/profile#street_address' },
];

function completion(pro, counts = {}) {
  const photos = Number(counts.photos || 0); const services = Number(counts.services || 0);
  const priced = Number(counts.pricedServices || 0);
  const done = {
    booking: Boolean(String(pro.booking_url || '').trim()),
    photo: Boolean(String(pro.profile_photo_url || '').trim()),
    portfolio: photos >= 3,
    services: services > 0 && priced > 0, // a free consultation alongside priced services is fine
    bio: String(pro.bio || '').trim().length >= 120,
    featured: Boolean(counts.featured) && photos > 0,
    workplace: Boolean(String(pro.workplace_name || '').trim() && String(pro.city || '').trim()),
    experience: Number(pro.years_experience) > 0 || Boolean(String(pro.license_number || '').trim()) || Number(pro.license_verified) > 0,
    handle: Boolean(String(pro.professional_handle || '').trim()),
    workplace_detail: Boolean(String(pro.street_address || '').trim()),
  };
  // A partial portfolio still counts for something.
  const partial = { portfolio: Math.min(photos, 3) / 3 };
  let earned = 0; const total = STEPS.reduce((sum, s) => sum + s.weight, 0);
  for (const step of STEPS) earned += step.weight * (done[step.key] ? 1 : (partial[step.key] || 0));
  const percent = Math.round((earned / total) * 100);
  const next = STEPS.filter((s) => !done[s.key]).map((s) => ({ ...s, detail: s.key === 'portfolio' && photos ? `${photos} of 3 added` : '' }));
  return { percent, done, next, steps: STEPS };
}

module.exports = { completion, STEPS };
