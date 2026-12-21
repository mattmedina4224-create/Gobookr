'use strict';
// "Copy link" for the professional's shareable profile link.
document.querySelectorAll('[data-copy]').forEach((btn) => btn.addEventListener('click', async () => {
  const input = document.querySelector(btn.getAttribute('data-copy'));
  const status = btn.parentElement.querySelector('[data-copy-status]');
  if (!input) return;
  try { await navigator.clipboard.writeText(input.value); }
  catch (_) { input.select(); document.execCommand && document.execCommand('copy'); }
  if (status) status.textContent = 'Link copied';
}));
