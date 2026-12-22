'use strict';
// Portfolio order: drag a photo by its handle (mouse or finger) and drop it where it belongs; the new order is
// saved immediately. The ↑/↓ buttons do the same without JavaScript.
(() => {
  const list = document.querySelector('[data-portfolio-order]');
  document.querySelectorAll('[data-confirm]').forEach((btn) => btn.closest('form').addEventListener('submit', (e) => {
    if (!window.confirm(btn.getAttribute('data-confirm'))) e.preventDefault();
  }));
  if (!list || !list.querySelector('[draggable="true"]')) return;
  const status = document.querySelector('[data-order-status]');
  const csrf = list.getAttribute('data-csrf') || '';
  let dragging = null; let saved = '';
  const order = () => Array.from(list.querySelectorAll('.pf-item')).map((li) => li.getAttribute('data-id')).join(',');
  saved = order();

  function renumber() {
    const items = Array.from(list.querySelectorAll('.pf-item'));
    items.forEach((li, i) => {
      const pos = li.querySelector('.pf-pos'); if (pos) pos.textContent = String(i + 1);
      const buttons = li.querySelectorAll('.pf-actions form button');
      if (buttons[0]) buttons[0].disabled = i === 0;
      if (buttons[1]) buttons[1].disabled = i === items.length - 1;
    });
  }
  async function save() {
    const now = order(); if (now === saved) return;
    if (status) status.textContent = 'Saving…';
    try {
      const body = new URLSearchParams({ _csrf: csrf, order: now });
      const res = await fetch('/dashboard/pro/portfolio/order', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, credentials: 'same-origin', body });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      saved = now; if (status) status.textContent = 'Order saved.';
    } catch (_) { if (status) status.textContent = 'We couldn’t save that order. Please try again.'; }
  }
  function itemAt(x, y) {
    const el = document.elementFromPoint(x, y);
    const li = el && el.closest('.pf-item');
    return li && li !== dragging && list.contains(li) ? li : null;
  }
  list.addEventListener('pointerdown', (event) => {
    // Mouse: drag the whole photo. Touch: drag by the handle, so swiping over photos still scrolls the page.
    const handle = event.pointerType === 'mouse' ? event.target.closest('.pf-thumb') : event.target.closest('.pf-grip');
    const li = handle && handle.closest('.pf-item');
    if (!li || event.button > 0) return;
    event.preventDefault();
    dragging = li; li.classList.add('is-dragging'); li.setPointerCapture && li.setPointerCapture(event.pointerId);
  });
  list.addEventListener('pointermove', (event) => {
    if (!dragging) return;
    const over = itemAt(event.clientX, event.clientY);
    if (!over) return;
    const rect = over.getBoundingClientRect();
    const after = (event.clientY - rect.top) / rect.height > 0.5 || (rect.height > 0 && event.clientX > rect.left + rect.width / 2 && Math.abs(event.clientY - (rect.top + rect.height / 2)) < rect.height / 2);
    list.insertBefore(dragging, after ? over.nextSibling : over);
    renumber();
  });
  function end() { if (!dragging) return; dragging.classList.remove('is-dragging'); dragging = null; renumber(); save(); }
  list.addEventListener('pointerup', end); list.addEventListener('pointercancel', end);
  list.addEventListener('dragstart', (e) => e.preventDefault()); // use pointer events, not native DnD ghost images
})();
