'use strict';
// Search box suggestions (homepage and results page).
//   What:  trades and services appear instantly from the bundled catalog; professional and business names
//          follow from /api/search/suggest (debounced, cancelled when you keep typing, cached at the edge).
//   Where: "Use my current location", then city and ZIP matches from /api/search/places.
// Keyboard: arrows move, Enter picks, Escape closes. Works as a plain form without JavaScript.
(() => {
  const PROFESSION_HINTS = [
    ['barber', 'Barbers', ['barber', 'barbers', 'barbershop', 'fade']], ['stylist', 'Hairstylists', ['hair', 'stylist', 'hairstylist', 'hairdresser', 'salon']],
    ['colorist', 'Colorists', ['colorist', 'color', 'colour']], ['nail_technician', 'Nail technicians', ['nail', 'nails', 'manicure', 'manicurist']],
    ['eyelash_technician', 'Lash technicians', ['lash', 'lashes', 'eyelash']], ['eyebrow_technician', 'Brow specialists', ['brow', 'brows', 'eyebrow']],
    ['waxing_specialist', 'Waxing specialists', ['wax', 'waxing']], ['esthetician', 'Estheticians', ['esthetician', 'aesthetician', 'facial', 'skin', 'skincare']],
    ['massage_therapist', 'Massage therapists', ['massage', 'masseuse', 'lmt']], ['tattoo_artist', 'Tattoo artists', ['tattoo', 'tattoos', 'tattooist']],
    ['makeup_artist', 'Makeup artists', ['makeup', 'mua', 'make up']], ['permanent_makeup_artist', 'Permanent makeup artists', ['pmu', 'permanent makeup']],
    ['threading_specialist', 'Threading specialists', ['threading']], ['spray_tan_specialist', 'Spray tan specialists', ['spray tan', 'tan', 'tanning']],
    ['wedding_services', 'Wedding beauty pros', ['wedding', 'bridal']],
  ];
  const ICONS = {
    search: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="11" cy="11" r="6.5" stroke="currentColor" stroke-width="2"/><path d="m20 20-4.2-4.2" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    pin: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 21s-6.5-6.1-6.5-11a6.5 6.5 0 1 1 13 0c0 4.9-6.5 11-6.5 11Z" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="10" r="2.4" stroke="currentColor" stroke-width="2"/></svg>',
    locate: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 2v3M12 19v3M2 12h3M19 12h3" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="12" r="6" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="2" fill="currentColor"/></svg>',
    trade: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h10" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  };
  let catalogPromise = null;
  function catalog() {
    if (!catalogPromise) catalogPromise = fetch('/service-catalog.json').then((r) => (r.ok ? r.json() : { entries: [] })).then((d) => (Array.isArray(d.entries) ? d.entries : [])).catch(() => []);
    return catalogPromise;
  }
  const norm = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  function escapeHtml(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function highlight(label, query) {
    const safe = escapeHtml(label); const q = norm(query);
    if (!q) return safe;
    const at = label.toLowerCase().indexOf(q);
    return at < 0 ? safe : escapeHtml(label.slice(0, at)) + '<mark>' + escapeHtml(label.slice(at, at + q.length)) + '</mark>' + escapeHtml(label.slice(at + q.length));
  }
  function professionMatches(query) {
    const q = norm(query); if (q.length < 2) return [];
    return PROFESSION_HINTS.filter(([, label, words]) => norm(label).startsWith(q) || words.some((w) => w.startsWith(q) || q === w)).slice(0, 2).map(([value, label]) => ({ kind: 'profession', value, label }));
  }

  function attach(field) {
    const input = field.querySelector('input[role="combobox"]');
    const list = field.querySelector('[role="listbox"]');
    if (!input || !list) return;
    const mode = field.getAttribute('data-suggest');
    const form = input.form;
    let items = []; let active = -1; let revision = 0; let controller = null; let timer = null;
    const status = document.createElement('span'); status.className = 'tv-sr'; status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite'); field.appendChild(status);

    function close() { list.hidden = true; active = -1; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); }
    function paint(groups, { loading = false, note = '' } = {}) {
      items = []; const parts = [];
      for (const group of groups) {
        if (!group.items.length) continue;
        if (group.title) parts.push(`<div class="tv-suggest-group" role="presentation">${escapeHtml(group.title)}</div>`);
        for (const item of group.items) {
          const index = items.push(item) - 1;
          const icon = item.kind === 'pro' || item.kind === 'business' ? escapeHtml((item.label || '?').trim().charAt(0).toUpperCase()) : ICONS[item.icon || 'search'];
          parts.push(`<div class="tv-suggest-option" role="option" id="${input.id}-opt-${index}" data-index="${index}" data-kind="${item.kind}" aria-selected="false"><span class="tv-suggest-icon">${icon}</span><span class="tv-suggest-text"><span>${highlight(item.label, mode === 'what' ? input.value : '')}</span>${item.detail ? `<span class="tv-suggest-detail">${escapeHtml(item.detail)}</span>` : ''}</span></div>`);
        }
      }
      if (loading) parts.push('<div class="tv-suggest-loading" role="presentation">Looking up names…</div>');
      if (note) parts.push(`<div class="tv-suggest-note" role="presentation">${note}</div>`);
      if (!parts.length) { close(); status.textContent = ''; return; }
      list.innerHTML = parts.join(''); list.hidden = false; active = -1;
      input.setAttribute('aria-expanded', 'true'); input.removeAttribute('aria-activedescendant');
      status.textContent = items.length ? `${items.length} suggestion${items.length === 1 ? '' : 's'}. Use the arrow keys to choose.` : '';
    }
    function move(step) {
      if (!items.length) return;
      active = active < 0 ? (step > 0 ? 0 : items.length - 1) : (active + step + items.length) % items.length;
      list.querySelectorAll('[role="option"]').forEach((el) => el.setAttribute('aria-selected', String(Number(el.dataset.index) === active)));
      const el = document.getElementById(`${input.id}-opt-${active}`);
      if (el) { input.setAttribute('aria-activedescendant', el.id); el.scrollIntoView({ block: 'nearest' }); }
    }
    function submit() { if (form) { if (typeof form.requestSubmit === 'function') form.requestSubmit(); else form.submit(); } }
    function setHidden(name, value) {
      if (!form) return;
      let el = form.querySelector(`input[type="hidden"][name="${name}"]`);
      if (!el && value) { el = document.createElement('input'); el.type = 'hidden'; el.name = name; form.appendChild(el); }
      if (el) { if (value) el.value = value; else el.remove(); }
    }
    function choose(index) {
      const item = items[index]; if (!item) return;
      revision++; close();
      if (item.href) { window.location.href = item.href; return; }
      if (item.kind === 'locate') { useLocation(); return; }
      if (item.kind === 'place') { input.value = item.value; clearGeo(); submit(); return; }
      if (item.kind === 'profession') { input.value = item.label; setHidden('category', ''); submit(); return; }
      input.value = item.label; setHidden('category', ''); submit();
    }
    function clearGeo() { if (!form) return; const lat = form.querySelector('[data-geo-lat], input[name="lat"]'); const lon = form.querySelector('[data-geo-lon], input[name="lon"]'); if (lat) lat.value = ''; if (lon) lon.value = ''; }
    function useLocation() {
      if (!navigator.geolocation) { paint([], { note: 'Location isn’t available in this browser. Type a city or ZIP instead.' }); return; }
      input.value = 'Finding your location…';
      navigator.geolocation.getCurrentPosition((pos) => {
        if (!form) return;
        const put = (name, v) => { let el = form.querySelector(`input[name="${name}"]`); if (!el) { el = document.createElement('input'); el.type = 'hidden'; el.name = name; form.appendChild(el); } el.value = v; };
        put('lat', pos.coords.latitude.toFixed(5)); put('lon', pos.coords.longitude.toFixed(5));
        input.value = 'Current location'; submit();
      }, () => { input.value = ''; input.focus(); paint([], { note: 'We couldn’t get your location. Type a city or ZIP instead.' }); }, { enableHighAccuracy: false, timeout: 8000, maximumAge: 300000 });
    }

    async function updateWhat() {
      const current = ++revision; const query = input.value.trim();
      if (query.length < 2) { close(); return; }
      const entries = await catalog();
      if (current !== revision) return;
      const local = (window.SpecialtySuggestions ? window.SpecialtySuggestions.suggest(entries, query, 5) : []).map((label) => ({ kind: 'service', label }));
      const trades = professionMatches(query).map((p) => ({ ...p, icon: 'trade' }));
      paint([{ title: 'Professions', items: trades }, { title: 'Services & specialties', items: local }], { loading: true });
      if (controller) controller.abort();
      controller = typeof AbortController === 'function' ? new AbortController() : null;
      clearTimeout(timer);
      timer = setTimeout(async () => {
        try {
          const near = form && form.querySelector('input[name="city"]') ? form.querySelector('input[name="city"]').value : '';
          const response = await fetch(`/api/search/suggest?q=${encodeURIComponent(query)}${near && near !== 'Current location' ? '&near=' + encodeURIComponent(near) : ''}`, controller ? { signal: controller.signal } : undefined);
          const data = response.ok ? await response.json() : {};
          if (current !== revision) return;
          const seen = new Set(local.map((i) => i.label.toLowerCase()));
          const services = local.concat((data.services || []).filter((s) => !seen.has(String(s.label).toLowerCase())).map((s) => ({ kind: 'service', label: s.label, detail: s.trade || '' }))).slice(0, 6);
          const tradeIds = new Set(trades.map((t) => t.value));
          const allTrades = trades.concat((data.professions || []).filter((p) => !tradeIds.has(p.value)).map((p) => ({ kind: 'profession', value: p.value, label: p.label, icon: 'trade' }))).slice(0, 3);
          paint([
            { title: 'Professions', items: allTrades },
            { title: data.corrected ? `Services · showing “${data.corrected}”` : 'Services & specialties', items: services },
            { title: 'Professionals', items: (data.pros || []).map((p) => ({ kind: 'pro', label: p.label, detail: p.detail, href: p.href })) },
            { title: 'Businesses', items: (data.businesses || []).map((b) => ({ kind: 'business', label: b.label, detail: b.detail, href: b.href })) },
          ], { note: '' });
        } catch (err) {
          if (err && err.name === 'AbortError') return;
          if (current === revision) paint([{ title: 'Professions', items: trades }, { title: 'Services & specialties', items: local }]);
        }
      }, 160);
    }
    async function updateWhere() {
      const current = ++revision; const query = input.value.trim();
      const locate = { kind: 'locate', label: 'Use my current location', icon: 'locate' };
      if (!query || query === 'Current location') { paint([{ title: '', items: [locate] }]); return; }
      clearTimeout(timer);
      timer = setTimeout(async () => {
        try {
          const response = await fetch('/api/search/places?q=' + encodeURIComponent(query));
          const data = response.ok ? await response.json() : { places: [] };
          if (current !== revision) return;
          paint([{ title: '', items: [locate] }, { title: 'Places', items: (data.places || []).map((p) => ({ kind: 'place', label: p.label, value: p.value, detail: p.detail || '', icon: 'pin' })) }]);
        } catch (_) { /* keep typing; the form still works */ }
      }, 120);
    }
    const update = mode === 'where' ? updateWhere : updateWhat;

    input.addEventListener('input', () => { if (mode === 'where') clearGeo(); update(); });
    input.addEventListener('focus', () => { if (mode === 'where' || input.value.trim().length >= 2) update(); });
    input.addEventListener('blur', () => { setTimeout(() => { if (!field.contains(document.activeElement)) { revision++; close(); } }, 120); });
    list.addEventListener('pointerdown', (e) => e.preventDefault());
    list.addEventListener('click', (e) => { const el = e.target.closest('[role="option"]'); if (el) choose(Number(el.dataset.index)); });
    input.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { if (list.hidden) { update(); return; } e.preventDefault(); move(e.key === 'ArrowDown' ? 1 : -1); }
      else if (e.key === 'Enter' && !list.hidden && active >= 0) { e.preventDefault(); choose(active); }
      else if (e.key === 'Escape' && !list.hidden) { e.preventDefault(); e.stopPropagation(); revision++; close(); }
      else if (e.key === 'Tab') { revision++; close(); }
    });
    const locateBtn = field.querySelector('[data-locate]');
    if (locateBtn) locateBtn.addEventListener('click', () => { revision++; close(); useLocation(); });
    if (form) form.addEventListener('submit', () => { revision++; close(); if (mode === 'where' && input.value === 'Current location' && !(form.querySelector('input[name="lat"]') || {}).value) input.value = ''; });
  }

  document.querySelectorAll('[data-suggest]').forEach(attach);
  document.querySelectorAll('[data-use-location]').forEach((btn) => btn.addEventListener('click', () => {
    const where = document.querySelector('[data-suggest="where"] input[role="combobox"]');
    if (where) { where.focus(); where.dispatchEvent(new Event('focus')); }
  }));
})();
