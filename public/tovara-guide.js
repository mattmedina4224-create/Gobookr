/* Tovara Guide (browser). Loaded only for signed-in people. Reads the person's own guide state from
   /api/guide/state and saves progress to their account, so it resumes on any device.
   Everything is built with DOM methods and textContent: server text is never parsed as HTML, and links are only
   followed when they are same-site paths. Nothing here submits a form, buys, publishes or changes a setting. */
(() => {
  'use strict';
  if (window.__tovaraGuide) return;
  window.__tovaraGuide = true;
  const script = document.currentScript;
  const csrf = (script && script.dataset.csrf) || (document.querySelector('input[name="_csrf"]') || {}).value || '';
  const path = location.pathname;
  const params = new URLSearchParams(location.search);
  const DASH_HOME = path === '/dashboard/customer' || path === '/dashboard/pro' || (path === '/dashboard/shop' && ['', 'overview'].includes(params.get('tab') || ''));
  // New professionals land on profile setup, so the welcome can appear there too.
  const WELCOME_PAGE = DASH_HOME || path === '/dashboard/pro/onboarding';
  const IN_DASH = /^\/dashboard\/(customer|pro|shop)(\/|$)/.test(path) || path === '/following';
  const mobile = () => window.matchMedia('(max-width: 640px)').matches;
  const device = () => (mobile() ? 'mobile' : 'desktop');

  let S = null;
  let panel = null; let launch = null; let card = null; let tip = null; let ring = null; let tab = 'checklist';

  // ---- helpers -------------------------------------------------------------------------------------------------
  function h(tag, attrs, ...kids) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v === true ? '' : String(v));
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) node.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    return node;
  }
  const safeHref = (x) => (typeof x === 'string' && x.startsWith('/') && !x.startsWith('//') && !/[\\\s]/.test(x) ? x : '/');
  const stepById = (id) => (S && S.steps ? S.steps.find((s) => s.id === id) : null);
  const remaining = () => S.steps.filter((s) => !s.done && !s.dismissed);
  function samePage(href) {
    const u = new URL(safeHref(href), location.origin);
    if (u.pathname !== path) return false;
    if (u.pathname === '/dashboard/shop') return (u.searchParams.get('tab') || '') === (params.get('tab') || '');
    if (u.pathname === '/dashboard/pro/onboarding') return (u.searchParams.get('step') || '') === (params.get('step') || '') || !u.searchParams.get('step');
    return true;
  }

  async function load() {
    try {
      const res = await fetch('/api/guide/state', { credentials: 'same-origin', headers: { accept: 'application/json' } });
      if (!res.ok) return null;
      S = await res.json();
      return S;
    } catch (_) { return null; }
  }
  async function post(action, extra = {}) {
    try {
      const res = await fetch('/api/guide', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ _csrf: csrf, action, device: device(), ...extra }) });
      return res.ok;
    } catch (_) { return false; }
  }
  async function act(action, extra) { await post(action, extra); await load(); render(); }

  // ---- account menu entry ------------------------------------------------------------------------------------
  function addMenuEntries() {
    const open = (e) => { e.preventDefault(); const d = e.target.closest('details'); if (d) d.open = false; openPanel(); };
    document.querySelectorAll('.gb-account-panel, .gb-apphead-pop').forEach((menu) => {
      if (menu.querySelector('.tg-menu-item')) return;
      const btn = h('button', { type: 'button', class: 'tg-menu-item', role: menu.classList.contains('gb-apphead-pop') ? 'menuitem' : null, onclick: open }, 'Help and setup guide');
      const form = menu.querySelector('form');
      form ? menu.insertBefore(btn, form) : menu.append(btn);
    });
    document.querySelectorAll('.ta-menu-list').forEach((list) => {
      if (list.querySelector('.tg-menu-item')) return;
      list.append(h('li', {}, h('a', { href: '#guide', class: 'tg-menu-item', onclick: open }, h('span', {}, 'Help and setup guide'))));
    });
  }

  // ---- checklist pieces ----------------------------------------------------------------------------------------
  function progressRow() {
    return h('div', { class: 'tg-card-meta' },
      h('div', { class: 'tg-bar', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': S.percent, 'aria-label': S.percentLabel }, h('span', { style: `width:${Math.max(0, Math.min(100, Number(S.percent) || 0))}%` })),
      h('span', {}, h('strong', {}, `${S.percent}%`), ' ', h('span', { class: 'tg-muted' }, S.percentLabel.toLowerCase())));
  }
  function stepList(items, { compact = false } = {}) {
    return h('ul', { class: 'tg-list' }, items.map((s) => h('li', { class: s.done ? 'tg-done' : s.pending ? 'tg-pending' : '' },
      h('span', { class: 'tg-check', 'aria-hidden': 'true' }),
      s.done || s.pending ? h('span', { class: 'tg-t' }, s.title) : h('a', { href: safeHref(s.href), onclick: (e) => { if (!compact) return; e.preventDefault(); startAt(s.id); } }, s.title),
      h('span', { class: 'tg-hidden' }, s.done ? ' (done)' : s.pending ? ' (in review)' : ' (to do)'),
      s.pending ? h('span', { class: 'tg-muted' }, 'In review') : null)));
  }
  function nextBlock() {
    const next = stepById(S.next);
    if (!next) return h('p', { class: 'tg-muted' }, 'You’re all set. You can replay the tour any time from Help in your account menu.');
    return h('div', { class: 'tg-next' },
      h('div', {}, h('span', { class: 'tg-next-label' }, 'Next'), h('strong', { style: 'display:block' }, next.title), h('p', {}, next.body)),
      next.pending ? h('span', { class: 'tg-muted' }, 'Tovara is reviewing your claim.') : h('button', { type: 'button', class: 'tg-btn', onclick: () => startAt(next.id) }, next.kind === 'field' ? 'Do this now' : 'Show me'));
  }

  // ---- dashboard checklist card --------------------------------------------------------------------------------
  function renderCard() {
    if (card) { card.remove(); card = null; }
    if (!DASH_HOME || S.checklistHidden || S.status === 'new') return;
    if (!remaining().length && S.status === 'completed') return;
    const open = remaining();
    const done = S.steps.filter((s) => s.done);
    const show = open.slice(1, 5);
    card = h('section', { class: 'tg-root tg-card', 'aria-labelledby': 'tg-card-title' },
      h('div', { class: 'tg-card-head' },
        h('div', {}, h('h2', { id: 'tg-card-title' }, S.type === 'customer' ? 'Get started on Tovara' : S.type === 'pro' ? 'Finish your profile' : 'Set up your business'),
          h('p', { class: 'tg-muted', style: 'margin:0' }, `${done.length} of ${S.total} done`)),
        h('button', { type: 'button', class: 'tg-x', 'aria-label': 'Hide this checklist', title: 'Hide checklist', onclick: () => act('hide_checklist') }, '×')),
      progressRow(), nextBlock(),
      show.length ? stepList(show) : null,
      h('div', { class: 'tg-card-actions' },
        h('button', { type: 'button', class: 'tg-link', onclick: openPanel }, `See all ${S.total} steps`),
        S.status === 'paused' || S.status === 'skipped' ? h('button', { type: 'button', class: 'tg-link', onclick: () => resumeTour() }, 'Resume tour') : null));
    const spot = findCardSpot();
    if (spot) spot.parent.insertBefore(card, spot.before); else card = null;
  }
  function findCardSpot() {
    const hero = document.querySelector('.customer-dashboard-hero, .tb-hero');
    if (hero) return { parent: hero.parentNode, before: hero.nextSibling };
    const col = document.querySelector('.dash-layout > div:last-child');
    if (col) { const h1 = col.querySelector('h1'); let after = h1; while (after && after.nextElementSibling && after.nextElementSibling.matches('p')) after = after.nextElementSibling; return after ? { parent: after.parentNode, before: after.nextSibling } : { parent: col, before: col.firstChild }; }
    const main = document.querySelector('.ta-content, #main-content .container, #main-content');
    return main ? { parent: main, before: main.firstChild } : null;
  }

  // ---- launcher and panel ------------------------------------------------------------------------------------
  function renderLauncher() {
    if (launch) { launch.remove(); launch = null; }
    if (!IN_DASH || tip) return;
    launch = h('button', { type: 'button', class: 'tg-root tg-launch', 'aria-haspopup': 'dialog', 'aria-expanded': panel ? 'true' : 'false', onclick: () => (panel ? closePanel() : openPanel()) },
      h('span', { class: 'tg-dot', 'aria-hidden': 'true' }), 'Guide', remaining().length ? h('small', {}, `${S.percent}%`) : null);
    document.body.append(launch);
  }
  function openPanel() { if (!S || !S.enabled) return; closeTip(); renderPanel(true); }
  function closePanel() { if (panel) { panel.remove(); panel = null; } renderLauncher(); }
  function renderPanel(focus) {
    if (panel) panel.remove();
    const body = h('div', { class: 'tg-panel-body', id: 'tg-panel-body' });
    const tabBtn = (key, label) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(tab === key), onclick: () => { tab = key; renderPanel(false); } }, label);
    panel = h('section', { class: 'tg-root tg-panel', role: 'dialog', 'aria-modal': 'false', 'aria-labelledby': 'tg-panel-title' },
      h('div', { class: 'tg-panel-head' }, h('h2', { id: 'tg-panel-title' }, 'Tovara guide'), h('button', { type: 'button', class: 'tg-x', 'aria-label': 'Close guide', onclick: closePanel }, '×')),
      h('div', { class: 'tg-tabs', role: 'tablist' }, tabBtn('checklist', 'Checklist'), tabBtn('ask', 'Ask a question')), body);
    if (tab === 'checklist') {
      const dismissed = S.steps.filter((s) => s.dismissed && !s.done);
      body.append(h('p', { class: 'tg-muted', style: 'margin:0' }, S.typeLabel), progressRow(), nextBlock(), stepList(S.steps.filter((s) => !s.dismissed || s.done), { compact: true }),
        dismissed.length ? h('p', { class: 'tg-more tg-muted' }, `${dismissed.length} hidden: `, ...dismissed.map((s, i) => [i ? ', ' : '', h('button', { type: 'button', class: 'tg-link', onclick: () => act('restore', { step: s.id }).then(() => renderPanel(false)) }, s.title)])) : null,
        h('div', { class: 'tg-controls' },
          h('button', { type: 'button', class: 'tg-btn', onclick: () => resumeTour() }, S.status === 'active' && S.currentStep ? 'Continue tour' : S.status === 'completed' ? 'Replay tour' : S.status === 'new' ? 'Start tour' : 'Resume tour'),
          S.status !== 'new' && S.status !== 'completed' ? h('button', { type: 'button', class: 'tg-btn tg-quiet', onclick: () => act('replay').then(() => startAt(S.next || (S.steps[0] || {}).id)) }, 'Start over') : null,
          S.checklistHidden ? h('button', { type: 'button', class: 'tg-btn tg-quiet', onclick: () => act('show_checklist').then(() => renderPanel(false)) }, 'Show checklist on dashboard') : null));
    } else {
      body.append(askView());
    }
    document.body.append(panel);
    if (launch) launch.setAttribute('aria-expanded', 'true');
    if (focus) (panel.querySelector('.tg-btn, [role="tab"]') || panel).focus();
    panel.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closePanel(); if (launch) launch.focus(); } });
  }

  // ---- ask -----------------------------------------------------------------------------------------------------
  const SUGGEST = {
    customer: ['How does booking work?', 'Are my favorites private?', 'How do I find someone near me?'],
    pro: ['What does Tovara Professional cost?', 'How do I get a verified badge?', 'Where do I add my booking link?'],
    business: ['How do I invite my team?', 'How do I publish my page?', 'How do I post a job?'],
  };
  function askView() {
    const out = h('div', { 'aria-live': 'polite' });
    const input = h('input', { type: 'text', name: 'q', maxlength: 300, autocomplete: 'off', placeholder: 'Ask about Tovara', 'aria-label': 'Your question' });
    async function ask(q) {
      q = String(q || '').trim(); if (!q) return;
      input.value = q; out.replaceChildren(h('p', { class: 'tg-muted' }, 'Looking that up…'));
      let data = null;
      try {
        const res = await fetch('/api/guide/ask', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ _csrf: csrf, question: q }) });
        data = await res.json().catch(() => null);
        if (!res.ok) data = { answer: (data && data.error) || 'The guide couldn’t answer just now. Your checklist still shows every step.', links: [] };
      } catch (_) { data = { answer: 'You seem to be offline. Your checklist still works, and answers will come back when you reconnect.', links: [] }; }
      const links = Array.isArray(data.links) ? data.links.slice(0, 3) : [];
      out.replaceChildren(h('div', { class: 'tg-answer' }, h('p', {}, String(data.answer || '')),
        links.length ? h('ul', {}, links.map((l) => h('li', {}, h('a', { href: safeHref(l.href) }, String(l.label || 'Open'))))) : null,
        data.source === 'ai' ? h('small', {}, data.demo ? 'Preview sample, not a real AI answer.' : 'Written by AI from Tovara’s help notes. Check the linked page for details.') : null));
    }
    const form = h('form', { onsubmit: (e) => { e.preventDefault(); ask(input.value); } }, input, h('button', { type: 'submit', class: 'tg-btn' }, 'Ask'));
    return h('div', { class: 'tg-ask' },
      h('p', { class: 'tg-muted', style: 'margin:0' }, 'Quick answers about using Tovara. The guide can point you to the right page; it never changes anything for you.'),
      form, h('div', { class: 'tg-q' }, (SUGGEST[S.type] || []).map((q) => h('button', { type: 'button', onclick: () => ask(q) }, q))), out);
  }

  // ---- welcome -----------------------------------------------------------------------------------------------
  function renderWelcome() {
    if (!(S.welcome && WELCOME_PAGE)) return false;
    post('seen');
    const intro = { customer: 'Find trusted local professionals, save your favorites and see how booking works. It takes about two minutes.', pro: 'Let’s get your profile ready for customers. We’ll go step by step and skip anything you’ve already done.', business: 'Let’s set up your business page and team. We’ll go step by step and skip anything you’ve already done.' }[S.type];
    const close = () => { tip && tip.remove(); tip = null; renderLauncher(); };
    tip = h('section', { class: 'tg-root tg-tip tg-docked tg-welcome', role: 'dialog', 'aria-modal': 'false', 'aria-labelledby': 'tg-welcome-title' },
      h('span', { class: 'tg-type' }, S.typeLabel),
      h('h3', { id: 'tg-welcome-title' }, 'Welcome to Tovara'),
      h('p', {}, intro),
      S.done > 0 ? h('p', { class: 'tg-muted', style: 'margin-top:8px' }, `${S.done} of ${S.total} steps are already done. We’ll skip those.`) : null,
      h('div', { class: 'tg-tip-actions' },
        h('button', { type: 'button', class: 'tg-btn', onclick: () => { close(); post('start').then(() => startAt(S.next || (S.steps[0] || {}).id)); } }, 'Start the tour'),
        h('button', { type: 'button', class: 'tg-btn tg-quiet', onclick: () => { close(); act('skip'); } }, 'Not now')),
      h('p', { class: 'tg-muted', style: 'margin:10px 0 0;font-size:var(--gb-text-xs)' }, 'You can open the guide any time from Help in your account menu.'));
    document.body.append(tip);
    tip.querySelector('.tg-btn').focus({ preventScroll: true });
    return true;
  }

  // ---- tour ------------------------------------------------------------------------------------------------------
  function closeTip() { if (tip) { tip.remove(); tip = null; } if (ring) { ring.remove(); ring = null; } window.removeEventListener('resize', place); }
  async function startAt(id) {
    if (!id) return;
    closePanel();
    await post('step', { step: id });
    const s = stepById(id);
    if (s && !samePage(s.href)) { location.assign(safeHref(s.href)); return; }
    await load(); showStep(id);
  }
  function resumeTour() {
    if (S.status === 'completed') return act('replay').then(() => startAt(S.next || (S.steps[0] || {}).id));
    const id = (S.currentStep && stepById(S.currentStep) && !stepById(S.currentStep).done ? S.currentStep : null) || S.next || (S.steps[0] || {}).id;
    return post('resume').then(() => startAt(id));
  }
  function findTarget(selectors) {
    const visible = (n) => n && !n.closest('.tg-root') && n.getClientRects().length;
    for (const sel of selectors || []) {
      if (sel.startsWith('legend=')) {
        const want = sel.slice(7).toLowerCase();
        const legend = [...document.querySelectorAll('fieldset > legend')].find((l) => l.textContent.trim().toLowerCase().startsWith(want));
        if (visible(legend && legend.parentElement)) return legend.parentElement;
        continue;
      }
      try { const node = [...document.querySelectorAll(sel)].find(visible); if (node) return node; } catch (_) { /* bad selector: try the next */ }
    }
    return null;
  }
  let current = null;
  function place() {
    if (!tip || !current) return;
    if (ring) {
      const r = current.getBoundingClientRect();
      Object.assign(ring.style, { top: `${r.top + scrollY - 6}px`, left: `${r.left + scrollX - 6}px`, width: `${r.width + 12}px`, height: `${r.height + 12}px` });
    }
    if (mobile() || tip.classList.contains('tg-docked')) return;
    const r = current.getBoundingClientRect(); const w = tip.offsetWidth; const hgt = tip.offsetHeight;
    let top = r.bottom + scrollY + 14; let left = Math.min(Math.max(16, r.left + scrollX), scrollX + document.documentElement.clientWidth - w - 16);
    if (r.bottom + hgt + 30 > innerHeight && r.top > hgt + 30) top = r.top + scrollY - hgt - 14;
    Object.assign(tip.style, { top: `${top}px`, left: `${left}px` });
  }
  function showStep(id) {
    closeTip();
    const list = S.steps.filter((s) => !s.dismissed);
    const i = list.findIndex((s) => s.id === id);
    const s = list[i];
    if (!s) return;
    if (!samePage(s.href)) { renderLauncher(); return; }
    const target = findTarget(s.target);
    current = target;
    const next = list.slice(i + 1).find((x) => !x.done) || null;
    const prev = i > 0 ? list[i - 1] : null;
    const chips = s.choose === 'categories' ? h('div', { class: 'tg-chips', role: 'group', 'aria-label': 'Services you’re interested in' },
      S.categories.map((c) => h('label', {}, h('input', { type: 'checkbox', value: c.value, checked: S.prefs.categories.includes(c.value) }), c.label))) : null;
    const finishStep = async () => {
      if (chips) { await post('categories', { categories: [...chips.querySelectorAll('input:checked')].map((x) => x.value) }); }
      else if (s.kind === 'explore' && !s.done) await post('done', { step: s.id });
      await load();
      const fresh = S.steps.filter((x) => !x.dismissed);
      const after = fresh.slice(fresh.findIndex((x) => x.id === s.id) + 1).find((x) => !x.done);
      if (after) startAt(after.id); else { closeTip(); act('finish'); }
    };
    tip = h('section', { class: `tg-root tg-tip${target ? '' : ' tg-docked'}`, role: 'dialog', 'aria-modal': 'false', 'aria-labelledby': 'tg-tip-title' },
      h('span', { class: 'tg-tip-count' }, `Step ${i + 1} of ${list.length}${s.done ? ' · done' : ''}`),
      h('h3', { id: 'tg-tip-title' }, s.title), h('p', {}, s.body),
      !target && s.kind === 'field' && !s.done ? h('p', { class: 'tg-muted', style: 'margin-top:8px' }, 'Make the change on this page and save it. The checklist updates when you do.') : null,
      chips,
      h('div', { class: 'tg-tip-actions' },
        h('button', { type: 'button', class: 'tg-btn', onclick: finishStep }, chips ? 'Save and continue' : next ? (s.kind === 'field' && !s.done ? 'Next step' : 'Next') : 'Finish'),
        prev ? h('button', { type: 'button', class: 'tg-btn tg-quiet', onclick: () => startAt(prev.id) }, 'Back') : null,
        h('span', { class: 'tg-spacer' }),
        h('button', { type: 'button', class: 'tg-link', onclick: () => { closeTip(); act('pause'); } }, 'Pause'),
        h('button', { type: 'button', class: 'tg-link', onclick: () => { closeTip(); act('skip'); } }, 'End tour')));
    if (target) {
      const tall = target.getBoundingClientRect().height > window.innerHeight * 0.6;
      if (!tall) { ring = h('div', { class: 'tg-ring', 'aria-hidden': 'true' }); document.body.append(ring); }
      else tip.classList.add('tg-docked');
      const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
      // Leave room for sticky headers when scrolling a target to the top.
      if (tall || mobile()) window.scrollTo({ top: Math.max(0, target.getBoundingClientRect().top + scrollY - 96), behavior });
      else target.scrollIntoView({ block: 'center', behavior });
    }
    document.body.append(tip);
    if (launch) { launch.remove(); launch = null; }
    place(); setTimeout(place, 350);
    window.addEventListener('resize', place);
    tip.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeTip(); act('pause'); } });
    tip.querySelector('.tg-btn').focus({ preventScroll: true });
  }

  // ---- render ------------------------------------------------------------------------------------------------
  function render() {
    if (!S || !S.enabled) return;
    addMenuEntries();
    renderCard();
    if (panel) renderPanel(false);
    if (!tip) renderLauncher();
  }

  async function init() {
    await load();
    if (!S || !S.enabled) return;
    addMenuEntries();
    renderCard();
    if (renderWelcome()) return;
    if (S.status === 'active' && S.currentStep) { const s = stepById(S.currentStep); if (s && samePage(s.href)) { showStep(s.id); return; } }
    renderLauncher();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
