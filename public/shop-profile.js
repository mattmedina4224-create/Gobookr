'use strict';
// Business page: full-screen photo viewer, share, sticky booking bar and "Read more" for long descriptions.
// Without JavaScript, photos open as plain images and Share is hidden.
(() => {
  const root = document.querySelector('[data-business]');
  if (!root) return;
  const toast = root.querySelector('[data-toast]');
  let toastTimer = null;
  function say(text) {
    if (!toast) return;
    toast.textContent = text; toast.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { toast.hidden = true; }, 2600);
  }

  // ---- Share: the phone's share sheet when available, else copy the link.
  root.querySelectorAll('[data-share]').forEach((btn) => {
    btn.hidden = false;
    btn.addEventListener('click', async () => {
      const url = btn.getAttribute('data-share-url') || window.location.href;
      const title = btn.getAttribute('data-share-title') || document.title;
      if (navigator.share) {
        try { await navigator.share({ title, url }); return; } catch (err) { if (err && err.name === 'AbortError') return; }
      }
      try { await navigator.clipboard.writeText(url); say('Link copied'); }
      catch (_) { window.prompt('Copy this link', url); }
    });
  });

  // ---- Sticky booking bar (phones): tucked away while the in-page Book button is on screen.
  const sticky = root.querySelector('.bp-sticky'); const inline = root.querySelector('.bp-actions');
  if (sticky && inline && 'IntersectionObserver' in window) {
    sticky.classList.add('is-tucked');
    new IntersectionObserver((entries) => { for (const e of entries) sticky.classList.toggle('is-tucked', e.isIntersecting || e.boundingClientRect.top > 0); }).observe(inline);
  }

  // ---- Long bio: show the first lines, expand on request.
  const bio = root.querySelector('[data-bio]'); const bioToggle = root.querySelector('[data-bio-toggle]');
  if (bio && bioToggle) bioToggle.addEventListener('click', () => {
    const open = bio.classList.toggle('is-open');
    bioToggle.setAttribute('aria-expanded', String(open)); bioToggle.textContent = open ? 'Show less' : 'Read more';
  });

  // ---- Photo viewer
  const dialog = root.querySelector('[data-lightbox]');
  const dataEl = document.getElementById('bp-gallery-data');
  if (!dialog || !dataEl || typeof dialog.showModal !== 'function') return;
  let photos = [];
  try { photos = JSON.parse(dataEl.textContent || '[]'); } catch (_) { photos = []; }
  if (!photos.length) return;
  const img = dialog.querySelector('[data-lb-img]'); const caption = dialog.querySelector('[data-lb-caption]');
  const count = dialog.querySelector('.bp-lb-count');
  let index = 0; let opener = null;

  function show(i) {
    index = (i + photos.length) % photos.length;
    const photo = photos[index];
    img.src = photo.src; img.alt = photo.caption || `Photo ${index + 1} of ${photos.length}`;
    caption.textContent = photo.caption || ''; caption.hidden = !photo.caption;
    count.textContent = `${index + 1} / ${photos.length}`;
    // Warm the neighbours so swiping feels instant.
    [index + 1, index - 1].forEach((n) => { const p = photos[(n + photos.length) % photos.length]; if (p) { const pre = new Image(); pre.decoding = 'async'; pre.src = p.src; } });
  }
  function open(i, from) {
    opener = from || null; show(i);
    dialog.showModal(); document.documentElement.classList.add('bp-lb-open');
  }
  function close() { dialog.close(); }
  dialog.addEventListener('close', () => { document.documentElement.classList.remove('bp-lb-open'); img.removeAttribute('src'); if (opener) opener.focus(); });

  root.addEventListener('click', (event) => {
    const trigger = event.target.closest('[data-lightbox-index]');
    if (!trigger || event.metaKey || event.ctrlKey) return;
    event.preventDefault();
    open(Number(trigger.getAttribute('data-lightbox-index')) || 0, trigger);
  });
  dialog.querySelector('[data-lb-close]').addEventListener('click', close);
  const prev = dialog.querySelector('[data-lb-prev]'); const next = dialog.querySelector('[data-lb-next]');
  if (prev) prev.addEventListener('click', () => show(index - 1));
  if (next) next.addEventListener('click', () => show(index + 1));
  dialog.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowLeft') { event.preventDefault(); show(index - 1); }
    else if (event.key === 'ArrowRight') { event.preventDefault(); show(index + 1); }
  });
  // Tap the dark area to close; swipe left/right to move, down to close.
  dialog.addEventListener('click', (event) => { if (event.target === dialog || event.target.classList.contains('bp-lb-stage')) close(); });
  // Touch events, not pointer events: phones cancel a pointer as soon as the finger pans, so a pointer-based swipe
  // never finishes on iPhone Safari or Android Chrome. touchend always arrives. Two-finger pinch is left to the browser.
  let startX = 0; let startY = 0; let tracking = false;
  const swipe = (dx, dy) => {
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.2) show(index + (dx < 0 ? 1 : -1));
    else if (dy > 90 && Math.abs(dy) > Math.abs(dx)) close();
  };
  dialog.addEventListener('touchstart', (event) => {
    tracking = event.touches.length === 1 && (!window.visualViewport || window.visualViewport.scale <= 1.01);
    if (tracking) { startX = event.touches[0].clientX; startY = event.touches[0].clientY; }
  }, { passive: true });
  dialog.addEventListener('touchmove', (event) => { if (event.touches.length > 1) tracking = false; }, { passive: true });
  dialog.addEventListener('touchend', (event) => {
    if (!tracking) return; tracking = false;
    const t = event.changedTouches[0]; swipe(t.clientX - startX, t.clientY - startY);
  }, { passive: true });
  dialog.addEventListener('touchcancel', () => { tracking = false; }, { passive: true });
  // Pen and other non-touch pointers.
  dialog.addEventListener('pointerdown', (event) => { if (event.pointerType !== 'pen') return; tracking = true; startX = event.clientX; startY = event.clientY; });
  dialog.addEventListener('pointerup', (event) => { if (event.pointerType !== 'pen' || !tracking) return; tracking = false; swipe(event.clientX - startX, event.clientY - startY); });
})();

// Section nav: mark the section currently in view.
(() => {
  const links = [...document.querySelectorAll('.bp-tabs a')];
  if (!links.length || !('IntersectionObserver' in window)) return;
  const byId = new Map(links.map((a) => [a.getAttribute('href').slice(1), a]));
  const io = new IntersectionObserver((entries) => {
    entries.filter((en) => en.isIntersecting).forEach((en) => {
      links.forEach((a) => a.removeAttribute('aria-current'));
      const a = byId.get(en.target.id); if (!a) return;
      a.setAttribute('aria-current', 'true');
      const bar = a.parentElement; if (bar.scrollWidth > bar.clientWidth) bar.scrollTo({ left: Math.max(0, a.offsetLeft - 24), behavior: 'smooth' });
    });
  }, { rootMargin: '-35% 0px -60% 0px' });
  byId.forEach((_, id) => { const el = document.getElementById(id); if (el) io.observe(el); });
})();
