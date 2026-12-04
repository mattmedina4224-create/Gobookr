// Tovara admin console: mobile navigation drawer and top-bar menus.
(() => {
  const body = document.body;
  const openBtn = document.querySelector('[data-ta-open]');
  const sidebar = document.getElementById('ta-sidebar');
  const setOpen = (open) => {
    body.classList.toggle('ta-drawer-open', open);
    if (openBtn) openBtn.setAttribute('aria-expanded', String(open));
    const scrim = document.querySelector('.ta-scrim'); if (scrim) scrim.hidden = !open;
    if (open && sidebar) { const first = sidebar.querySelector('a, summary, button'); if (first) first.focus(); }
    else if (openBtn && document.activeElement && sidebar && sidebar.contains(document.activeElement)) openBtn.focus();
  };
  if (openBtn) openBtn.addEventListener('click', () => setOpen(true));
  document.querySelectorAll('[data-ta-close]').forEach((el) => el.addEventListener('click', () => setOpen(false)));
  // One top-bar menu open at a time; click outside or Escape closes it.
  const menus = Array.from(document.querySelectorAll('.ta-menu'));
  menus.forEach((m) => m.addEventListener('toggle', () => { if (m.open) menus.forEach((o) => { if (o !== m) o.open = false; }); }));
  document.addEventListener('click', (ev) => { menus.forEach((m) => { if (m.open && !m.contains(ev.target)) m.open = false; }); });
  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape') return;
    menus.forEach((m) => { if (m.open) { m.open = false; const s = m.querySelector('summary'); if (s) s.focus(); } });
    if (body.classList.contains('ta-drawer-open')) setOpen(false);
  });
  // "/" focuses global search (when not typing elsewhere).
  document.addEventListener('keydown', (ev) => {
    if (ev.key !== '/' || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement && document.activeElement.tagName)) return;
    const q = document.getElementById('ta-q'); if (q) { ev.preventDefault(); q.focus(); }
  });
})();
