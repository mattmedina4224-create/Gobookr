(() => {
  // Keep the current tab/step visible on narrow screens.
  document.querySelector('.sd-tabs [aria-current], .sd-steps [aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'center' });

  // Dialogs (e.g. Leave business): open, close, Escape, backdrop click.
  document.querySelectorAll('[data-open-dialog]').forEach((btn) => btn.addEventListener('click', () => {
    const d = document.getElementById(btn.dataset.openDialog);
    if (d && typeof d.showModal === 'function') { d.showModal(); d.querySelector('[data-close-dialog]')?.focus(); }
    else if (d) d.setAttribute('open', '');
  }));
  document.querySelectorAll('dialog').forEach((d) => {
    d.querySelectorAll('[data-close-dialog]').forEach((b) => b.addEventListener('click', () => d.close()));
    d.addEventListener('click', (ev) => { if (ev.target === d) d.close(); });
  });
  document.querySelector('.wp-departed')?.focus();

  // Confirm destructive actions.
  document.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-confirm]');
    if (btn && !window.confirm(btn.dataset.confirm)) ev.preventDefault();
  });

  // Copy buttons next to read-only inputs.
  document.querySelectorAll('[data-copy]').forEach((btn) => btn.addEventListener('click', async () => {
    const input = btn.parentElement.querySelector('input, textarea');
    try { await navigator.clipboard.writeText(input.value); } catch (_) { input.select(); document.execCommand('copy'); }
    const label = btn.textContent; btn.textContent = 'Copied'; setTimeout(() => { btn.textContent = label; }, 1600);
  }));

  // Hours: "Closed" disables that day's times; copy Monday to weekdays.
  document.querySelectorAll('[data-closed-toggle]').forEach((box) => box.addEventListener('change', () => {
    box.closest('.sd-hours-row').querySelectorAll('input[type="time"]').forEach((t) => { t.disabled = box.checked; });
  }));
  document.querySelector('[data-copy-weekday-hours]')?.addEventListener('click', () => {
    const get = (d, k) => document.querySelector(`[name="hours_${d}_${k}"]`);
    ['tue', 'wed', 'thu', 'fri'].forEach((d) => {
      get(d, 'open').value = get('mon', 'open').value; get(d, 'close').value = get('mon', 'close').value;
      get(d, 'closed').checked = get('mon', 'closed').checked; get(d, 'closed').dispatchEvent(new Event('change'));
    });
  });

  // Description length hint.
  const desc = document.querySelector('textarea[name="description"]'), counter = document.querySelector('[data-count="description"]');
  if (desc && counter) { const upd = () => { const n = desc.value.trim().length; counter.textContent = n >= 80 ? `${n} characters` : `${n} characters · aim for at least 80`; }; desc.addEventListener('input', upd); upd(); }

  // Cover reposition: live preview of the focal point.
  const range = document.querySelector('[data-cover-range]'), cover = document.querySelector('[data-cover-preview]');
  if (range && cover) range.addEventListener('input', () => { cover.style.objectPosition = `50% ${range.value}%`; });

  // Uploads: resize in the browser, then send as JSON (CSRF token included).
  const LIMITS = { logo: 600, cover: 2400, photo: 1800 };
  const webp = (() => { try { return document.createElement('canvas').toDataURL('image/webp').startsWith('data:image/webp'); } catch (_) { return false; } })();
  async function decode(file) {
    if ('createImageBitmap' in window) { try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (_) { /* fall through */ } }
    return new Promise((resolve, reject) => { const img = new Image(); img.onload = () => resolve(img); img.onerror = () => reject(new Error('This photo format is not supported. Try a JPG or PNG.')); img.src = URL.createObjectURL(file); });
  }
  async function prepare(file, max) {
    const img = await decode(file);
    const w = img.width || img.naturalWidth, h = img.height || img.naturalHeight;
    const scale = Math.min(1, max / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
    const c = canvas.getContext('2d'); c.imageSmoothingQuality = 'high'; c.drawImage(img, 0, 0, canvas.width, canvas.height);
    let quality = 0.86, data = canvas.toDataURL(webp ? 'image/webp' : 'image/jpeg', quality);
    while (data.length > 3.9e6 && quality > 0.5) { quality -= 0.12; data = canvas.toDataURL(webp ? 'image/webp' : 'image/jpeg', quality); }
    return { data: data.slice(data.indexOf(',') + 1), width: canvas.width, height: canvas.height };
  }
  document.querySelectorAll('[data-uploader]').forEach((box) => {
    const input = box.querySelector('input[type="file"]'), status = box.querySelector('.sd-upload-status'), label = box.querySelector('.sd-upload-btn');
    input.addEventListener('change', async () => {
      const files = [...input.files]; if (!files.length) return;
      const purpose = box.dataset.purpose; let done = 0, failed = '';
      label.classList.add('is-busy');
      for (const file of files) {
        status.textContent = files.length > 1 ? `Uploading ${done + 1} of ${files.length}…` : 'Uploading…';
        try {
          if (file.size > 40 * 1024 * 1024) throw new Error('That photo is too large. Choose one under 40 MB.');
          const img = await prepare(file, LIMITS[purpose] || 1800);
          const res = await fetch('/dashboard/shop/media', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ _csrf: box.dataset.csrf, shop: box.dataset.shop, purpose, image_data: img.data, width: img.width, height: img.height }) });
          const out = await res.json().catch(() => ({}));
          if (!res.ok || !out.ok) throw new Error(out.error || (res.status === 403 ? 'Your session expired. Refresh the page and try again.' : 'Upload failed. Please try again.'));
          done++;
        } catch (err) { failed = err.message || 'Upload failed.'; break; }
      }
      label.classList.remove('is-busy');
      if (failed && !done) { status.textContent = failed; status.classList.add('is-error'); input.value = ''; return; }
      const msg = purpose === 'photo' ? `${done} photo${done === 1 ? '' : 's'} added.` + (failed ? ' ' + failed : '') : purpose === 'logo' ? 'Logo updated.' : 'Cover photo updated. Drag the slider to reposition it.';
      const url = new URL(location.href); url.searchParams.delete('error'); url.searchParams.set('success', msg);
      location.href = url.toString();
    });
  });
})();

// Gallery order: drag a photo (mouse) or its handle (touch) to a new place; saved straight away.
// The ↑/↓ buttons do the same without JavaScript.
(() => {
  const list = document.querySelector('[data-photo-order]');
  if (!list || list.children.length < 2) return;
  const status = document.querySelector('[data-order-status]');
  const ids = () => [...list.querySelectorAll('.sd-photo')].map((li) => li.dataset.id);
  let saved = ids().join(','), dragging = null;
  const renumber = () => [...list.querySelectorAll('.sd-photo')].forEach((li, i, all) => {
    const pos = li.querySelector('.sd-photo-pos'); if (pos) pos.textContent = String(i + 1);
    const up = li.querySelector('[formaction$="dir=up"]'), down = li.querySelector('[formaction$="dir=down"]');
    if (up) up.disabled = i === 0; if (down) down.disabled = i === all.length - 1;
  });
  async function save() {
    const now = ids(); if (now.join(',') === saved) return;
    if (status) status.textContent = 'Saving order…';
    try {
      const res = await fetch('/dashboard/shop/photos/order', { method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ _csrf: list.dataset.csrf, shop: list.dataset.shop, ids: now }) });
      const out = await res.json().catch(() => ({}));
      if (!res.ok || !out.ok) throw new Error(out.error || 'We couldn’t save that order. Refresh and try again.');
      saved = now.join(','); if (status) status.textContent = 'Order saved.';
    } catch (err) { if (status) status.textContent = err.message; }
  }
  const itemAt = (x, y) => { const li = document.elementFromPoint(x, y)?.closest('.sd-photo'); return li && li !== dragging && list.contains(li) ? li : null; };
  list.addEventListener('pointerdown', (ev) => {
    const handle = ev.pointerType === 'mouse' ? ev.target.closest('.sd-photo-thumb') : ev.target.closest('[data-grip]');
    const li = handle?.closest('.sd-photo');
    if (!li || ev.button > 0) return;
    ev.preventDefault(); dragging = li; li.classList.add('is-dragging'); try { li.setPointerCapture?.(ev.pointerId); } catch (_) { /* synthetic pointer */ }
  });
  // While dragging near the top or bottom of the screen, scroll so far-away positions can be reached.
  let lastY = null, scroller = null;
  const autoscroll = () => {
    if (!dragging || lastY == null) { scroller = null; return; }
    const edge = 90, h = window.innerHeight;
    const step = lastY < edge ? -Math.ceil((edge - lastY) / 6) : lastY > h - edge ? Math.ceil((lastY - (h - edge)) / 6) : 0;
    if (step) window.scrollBy(0, step);
    scroller = requestAnimationFrame(autoscroll);
  };
  list.addEventListener('pointermove', (ev) => {
    if (!dragging) return;
    lastY = ev.clientY; if (!scroller) scroller = requestAnimationFrame(autoscroll);
    const over = itemAt(ev.clientX, ev.clientY); if (!over) return;
    const r = over.getBoundingClientRect();
    const sameRow = Math.abs(ev.clientY - (r.top + r.height / 2)) < r.height / 2;
    const after = sameRow ? ev.clientX > r.left + r.width / 2 : ev.clientY > r.top + r.height / 2;
    list.insertBefore(dragging, after ? over.nextSibling : over); renumber();
  });
  const end = () => { if (!dragging) return; dragging.classList.remove('is-dragging'); dragging = null; lastY = null; renumber(); save(); };
  list.addEventListener('pointerup', end); list.addEventListener('pointercancel', end);
  list.addEventListener('dragstart', (ev) => ev.preventDefault());
})();
