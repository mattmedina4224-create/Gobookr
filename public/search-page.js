'use strict';
// Results page behaviour: loading feedback, "Show more" without a page reload, one open filter menu at a time.
(() => {
  const page = document.querySelector('[data-search-page]');
  if (!page) return;
  const skeletons = (n) => Array.from({ length: n }, () => '<div class="tv-skeleton" aria-hidden="true"><i></i><i></i><i></i></div>').join('');

  // Phones: the search box collapses to a one-line summary so results start near the top; tap to edit.
  const summary = page.querySelector('[data-search-summary]');
  const refine = page.querySelector('#tv-refine');
  if (summary && refine && window.matchMedia && window.matchMedia('(max-width: 760px)').matches && page.querySelector('.tv-results-head')) {
    summary.hidden = false; page.classList.add('tv-compact');
    summary.addEventListener('click', () => {
      const open = page.classList.toggle('tv-refine-open');
      summary.setAttribute('aria-expanded', String(open));
      if (open) { const q = refine.querySelector('input[name="q"]'); if (q) q.focus(); }
    });
  }

  // Any navigation that reloads results (search, filters, tabs) dims the old results right away.
  function loading() { page.classList.add('is-loading'); page.setAttribute('aria-busy', 'true'); }
  page.addEventListener('submit', loading);
  page.addEventListener('click', (event) => {
    const a = event.target.closest('a[href^="/search"]');
    if (!a || a.hasAttribute('data-load-more') || event.metaKey || event.ctrlKey || event.shiftKey || event.button) return;
    loading();
  });
  // Restored from the back/forward cache: never leave the page dimmed.
  window.addEventListener('pageshow', () => { page.classList.remove('is-loading'); page.removeAttribute('aria-busy'); });

  // Filter menus: opening one closes the others; tapping outside or Escape closes.
  const menus = Array.from(page.querySelectorAll('[data-chip-menu]'));
  menus.forEach((menu) => menu.addEventListener('toggle', () => { if (menu.open) menus.forEach((other) => { if (other !== menu) other.open = false; }); }));
  document.addEventListener('click', (event) => { menus.forEach((menu) => { if (menu.open && !menu.contains(event.target)) menu.open = false; }); });
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') menus.forEach((menu) => { if (menu.open) { menu.open = false; menu.querySelector('summary').focus(); } }); });
  // The phone bottom sheet's backdrop is the details element itself.
  menus.forEach((menu) => menu.addEventListener('click', (event) => { if (event.target === menu) menu.open = false; }));

  // "Show more" appends the next page in place, keeping scroll position; the link still works without JS.
  page.addEventListener('click', async (event) => {
    const more = event.target.closest('[data-load-more]');
    if (!more) return;
    event.preventDefault();
    const box = more.closest('[data-more]');
    const grid = box && box.previousElementSibling && box.previousElementSibling.matches('.tv-results') ? box.previousElementSibling : null;
    if (!grid) { window.location.href = more.href; return; }
    more.setAttribute('aria-disabled', 'true'); more.textContent = 'Loading…';
    const placeholder = document.createElement('div'); placeholder.style.display = 'contents'; placeholder.innerHTML = skeletons(3); grid.appendChild(placeholder);
    try {
      const response = await fetch(more.href, { headers: { Accept: 'text/html' } });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
      const nextGrid = doc.querySelector('[data-results-wrap] .tv-results');
      const nextMore = doc.querySelector('[data-results-wrap] [data-more]');
      placeholder.remove();
      if (nextGrid) {
        const first = nextGrid.firstElementChild;
        grid.append(...Array.from(nextGrid.children));
        if (first) { const link = first.querySelector('a'); if (link) link.focus({ preventScroll: true }); }
      }
      if (nextMore) box.replaceWith(nextMore); else box.remove();
    } catch (_) {
      window.location.href = more.href;
    }
  });
})();
