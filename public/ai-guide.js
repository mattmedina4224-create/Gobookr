/* Tovara AI Guide — walkthrough, setup checklist and help assistant.
 * Loaded only for signed-in accounts when the guide is switched on. No inline scripts; all text is inserted with
 * textContent; links come from the server and must be same-site paths. Progress lives on the server, so it follows
 * the account across devices. */
(() => {
  'use strict';
  const mount = document.getElementById('tovara-guide');
  if (!mount || window.__tovaraGuide) return;
  window.__tovaraGuide = true;
  const csrf = mount.getAttribute('data-csrf') || '';
  const path = location.pathname + location.search;
  const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let state = null;
  let panel = null; let launcher = null; let coach = null; let ring = null; let target = null;
  let view = 'tour';

  // ---- helpers ------------------------------------------------------------------------------------------------
  const el = (tag, attrs = {}, kids = []) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'text') n.textContent = v;
      else if (k === 'class') n.className = v;
      else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? '' : String(v));
    }
    for (const c of [].concat(kids)) if (c) n.append(c);
    return n;
  };
  const put = (parent, ...items) => { for (const i of items) if (i) parent.append(i); return parent; };
  const safeHref = (h) => (typeof h === 'string' && h.startsWith('/') && !h.startsWith('//') && !h.startsWith('/\\') ? h : (h === '#tovara-guide' ? '#tovara-guide' : '/'));
  const api = async (url, body) => {
    const opts = body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ ...body, _csrf: csrf }) } : { credentials: 'same-origin' };
    const res = await fetch(url, opts);
    let data = null; try { data = await res.json(); } catch (_) { data = null; }
    if (!res.ok) throw new Error((data && data.error) || 'Something went wrong. Please try again.');
    return data;
  };
  const progress = async (action, extra = {}) => {
    const out = await api('/guide/progress', { action, ...extra });
    if (out && out.state) state = out.state;
    return out;
  };
  const matches = (step) => { try { return new RegExp(step.match).test(path) || new RegExp(step.match).test(location.pathname); } catch (_) { return false; } };
  const visible = (n) => { if (!n) return false; if (n.closest('details:not([open])') && !n.closest('summary')) return false; const r = n.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(n).visibility !== 'hidden'; };
  const findTarget = (step) => {
    const q = (sel) => { try { return document.querySelector(sel); } catch (_) { return null; } };
    for (const sel of step.targets || []) { const n = q(sel); if (visible(n)) return n; }
    // A target inside a collapsed menu group: open the group so the person can see it.
    for (const sel of step.targets || []) { const n = q(sel); const d = n && n.closest('details:not([open])'); if (d) { d.open = true; if (visible(n)) return n; } }
    return null;
  };
  const currentIndex = () => Math.max(0, state.steps.findIndex((s) => s.key === state.currentStep));
  const onDashboardHome = () => /^\/dashboard\/(customer|pro)\/?$/.test(location.pathname) || (/^\/dashboard\/shop\/?$/.test(location.pathname) && !/[?&]tab=(?!overview)/.test(location.search) && !/[?&]step=/.test(location.search));
  const isDashboard = () => /^\/dashboard\//.test(location.pathname);

  // ---- launcher + panel -------------------------------------------------------------------------------------------
  function buildLauncher() {
    launcher = el('button', { type: 'button', class: 'tg-launcher', 'aria-expanded': 'false', 'aria-controls': 'tg-panel', onclick: () => togglePanel() }, [
      el('span', { class: 'tg-launcher-dot', 'aria-hidden': 'true' }), el('span', { text: 'Guide' }),
      el('span', { class: 'tg-launcher-pct', text: state.audience === 'customer' ? '' : `${state.checklist.percent}%` }),
    ]);
    launcher.setAttribute('aria-label', `Open Tovara AI Guide${state.audience === 'customer' ? '' : `, setup ${state.checklist.percent}% complete`}`);
    document.body.append(launcher);
    // Help/account menu entry in the dashboard header.
    const menu = document.querySelector('.gb-apphead-pop');
    if (menu) {
      const item = el('button', { type: 'button', role: 'menuitem', class: 'tg-menu-item', onclick: () => { const d = menu.closest('details'); if (d) d.open = false; openPanel('ask'); } }, [document.createTextNode('Tovara AI Guide'), el('small', { text: 'Tour, checklist and help' })]);
      const logout = menu.querySelector('form[action="/logout"]');
      menu.insertBefore(item, logout || null);
    }
  }

  function togglePanel() { if (panel && !panel.hidden) closePanel(); else openPanel(); }
  function openPanel(which) {
    if (which) view = which;
    if (!panel) { panel = el('section', { id: 'tg-panel', class: 'tg-panel', role: 'dialog', 'aria-modal': 'false', 'aria-labelledby': 'tg-title' }); document.body.append(panel); }
    panel.hidden = false; launcher.setAttribute('aria-expanded', 'true');
    renderPanel();
    const focusable = panel.querySelector('[data-autofocus]') || panel.querySelector('button, a, textarea, input');
    if (focusable) focusable.focus();
  }
  function closePanel() {
    if (!panel) return;
    panel.hidden = true; launcher.setAttribute('aria-expanded', 'false'); launcher.focus();
    // Closing the welcome without choosing counts as "later": it won't pop up again, and Resume is one tap away.
    if (state && state.status === 'not_started' && !state.needsChoice) progress('pause').catch(() => {});
  }

  function header() {
    const tabs = el('div', { class: 'tg-tabs', role: 'tablist', 'aria-label': 'Guide sections' }, [['tour', 'Tour'], ['checklist', 'Checklist'], ['ask', 'Ask']].map(([k, label]) =>
      el('button', { type: 'button', role: 'tab', class: 'tg-tab', 'aria-selected': String(view === k), onclick: () => { view = k; renderPanel(); } }, [label])));
    return el('header', { class: 'tg-head' }, [
      el('div', { class: 'tg-head-row' }, [
        el('h2', { id: 'tg-title', class: 'tg-title', text: 'Tovara AI Guide' }),
        el('button', { type: 'button', class: 'tg-icon-btn', 'aria-label': 'Close guide', onclick: closePanel, text: '×' }),
      ]), tabs,
    ]);
  }

  function renderPanel() {
    if (!panel || panel.hidden) return;
    panel.replaceChildren(header(), el('div', { class: 'tg-body' }, [state.needsChoice ? chooser() : view === 'checklist' ? checklistView(false) : view === 'ask' ? askView() : tourView()]));
  }

  // ---- account type choice (only when the account can't tell us) --------------------------------------------------
  function chooser(compact) {
    const pick = async (a) => { try { await progress('choose_audience', { audience: a }); view = 'tour'; refreshAll(); } catch (err) { alertIn(box, err.message); } };
    const box = el('div', { class: 'tg-stack' }, [
      compact ? null : el('p', { class: 'tg-lede', text: 'How will you use Tovara? The guide tailors itself to your answer.' }),
      el('div', { class: 'tg-choices' }, [
        el('button', { type: 'button', class: 'tg-choice', onclick: () => pick('customer') }, [el('strong', { text: 'Customer' }), el('span', { text: 'Find and book professionals' })]),
        el('button', { type: 'button', class: 'tg-choice', onclick: () => pick('professional') }, [el('strong', { text: 'Independent professional' }), el('span', { text: 'Claim or create my profile' })]),
        el('button', { type: 'button', class: 'tg-choice', onclick: () => pick('business') }, [el('strong', { text: 'Business owner' }), el('span', { text: 'Claim or manage my business' })]),
      ]),
    ]);
    return box;
  }
  const alertIn = (box, msg) => { const old = box.querySelector('.tg-error'); if (old) old.remove(); put(box, el('p', { class: 'tg-error', role: 'alert', text: msg })); };

  // ---- tour ------------------------------------------------------------------------------------------------------
  function tourView() {
    const box = el('div', { class: 'tg-stack' });
    const total = state.steps.length; const doneCount = state.steps.filter((s) => s.done).length;
    if (state.status === 'not_started' || state.status === 'skipped' || state.status === 'completed') {
      const first = state.status === 'not_started';
      put(box, 
        el('p', { class: 'tg-lede', text: first ? `Hi${state.name ? ' ' + state.name : ''}! I’ll show you around Tovara in ${total} short steps, tailored to your account.` : state.status === 'completed' ? 'You finished the tour. Replay it any time.' : 'You skipped the tour. Start it whenever you like.' }),
        doneCount ? el('p', { class: 'tg-note', text: `${doneCount} of ${total} steps are already done — I’ll skip past those.` }) : null,
        el('div', { class: 'tg-actions' }, [
          el('button', { type: 'button', class: 'tg-btn tg-btn-primary', 'data-autofocus': true, onclick: async () => { await safe(box, () => progress(first || state.status === 'skipped' ? 'start' : 'replay')); goToCurrent(); } }, [first ? 'Start the tour' : state.status === 'completed' ? 'Replay tour' : 'Start tour']),
          first ? el('button', { type: 'button', class: 'tg-btn tg-btn-ghost', onclick: async () => { await safe(box, () => progress('skip')); renderPanel(); } }, ['Skip for now']) : null,
        ]),
      );
      if (state.audience === 'customer' && first) put(box, el('p', { class: 'tg-note' }, [document.createTextNode('Here to offer services or list a business? '), el('button', { type: 'button', class: 'tg-link', onclick: () => { state.needsChoice = true; renderPanel(); }, text: 'Change account type' })]));
      return box;
    }
    const i = currentIndex(); const step = state.steps[i];
    if (!step) { put(box, el('p', { text: 'No steps to show.' })); return box; }
    put(box, 
      el('p', { class: 'tg-count', text: `Step ${i + 1} of ${total}${step.done ? ' · already done' : ''}` }),
      el('div', { class: 'tg-bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(total), 'aria-valuenow': String(i + 1), 'aria-label': 'Tour progress' }, [barFill((100 * (i + 1)) / total)]),
      el('h3', { class: 'tg-step-title', text: step.title }), el('p', { text: step.body }),
      step.action === 'choose_categories' ? categoryPicker(box) : null,
      matches(step) ? null : el('a', { class: 'tg-btn tg-btn-primary', href: safeHref(step.go), 'data-autofocus': true }, ['Take me there']),
      step.cta && matches(step) ? el('a', { class: 'tg-btn tg-btn-secondary', href: safeHref(step.cta.href) }, [step.cta.label]) : null,
      el('div', { class: 'tg-actions' }, [
        el('button', { type: 'button', class: 'tg-btn tg-btn-ghost', disabled: i === 0, onclick: () => move(-1) }, ['Back']),
        el('button', { type: 'button', class: 'tg-btn tg-btn-primary', 'data-autofocus': matches(step) || null, onclick: () => move(1) }, [i === total - 1 ? 'Finish' : 'Next']),
      ]),
      el('div', { class: 'tg-actions tg-actions-quiet' }, [
        el('button', { type: 'button', class: 'tg-link', onclick: async () => { await safe(box, () => progress('pause', { step: step.key })); clearHighlight(); closePanel(); } }, ['Pause — resume later']),
        el('button', { type: 'button', class: 'tg-link', onclick: async () => { await safe(box, () => progress('skip', { step: step.key })); clearHighlight(); renderPanel(); refreshChecklist(); } }, ['Skip tour']),
      ]),
    );
    return box;
  }
  const barFill = (pct) => { const f = el('span', { class: 'tg-bar-fill' }); f.style.width = `${Math.max(0, Math.min(100, pct))}%`; return f; };
  async function safe(box, fn) { try { return await fn(); } catch (err) { alertIn(box, err.message); throw err; } }

  async function move(dir) {
    const i = currentIndex(); const cur = state.steps[i];
    if (dir > 0 && cur && !cur.done) { try { await progress('step_done', { step: cur.key }); } catch (_) { /* keep going */ } }
    let j = i + dir;
    // Forward skips steps that are already done (work the person finished elsewhere).
    while (dir > 0 && j < state.steps.length && state.steps[j].done) j++;
    if (j >= state.steps.length) { await progress('complete'); clearHighlight(); renderPanel(); refreshChecklist(); return; }
    if (j < 0) j = 0;
    await progress('step_view', { step: state.steps[j].key });
    goToCurrent();
  }

  function goToCurrent() {
    const step = state.steps[currentIndex()];
    if (!step) return renderPanel();
    if (!matches(step)) { location.href = safeHref(step.go); return; }
    highlight(step); openPanel('tour');
  }

  // ---- highlight (a ring around the real element; no backdrop, nothing blocks the page) ---------------------------
  function highlight(step) {
    clearHighlight();
    target = findTarget(step);
    if (!target) return;
    target.scrollIntoView({ block: window.innerWidth <= 640 ? 'start' : 'center', behavior: reduceMotion ? 'auto' : 'smooth' });
    ring = el('div', { class: 'tg-ring', 'aria-hidden': 'true' });
    document.body.append(ring); placeRing();
    target.setAttribute('data-tg-highlight', '');
    window.addEventListener('resize', placeRing); document.addEventListener('scroll', placeRing, { passive: true, capture: true });
  }
  function placeRing() {
    if (!ring || !target) return;
    const r = target.getBoundingClientRect(); const pad = 6;
    // Viewport coordinates on a fixed ring: correct for normal, sticky and fixed elements (like the business sidebar).
    Object.assign(ring.style, { top: `${r.top - pad}px`, left: `${r.left - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });
  }
  function clearHighlight() {
    if (ring) ring.remove(); ring = null;
    if (target) target.removeAttribute('data-tg-highlight'); target = null;
    window.removeEventListener('resize', placeRing); document.removeEventListener('scroll', placeRing, { capture: true });
  }

  // ---- customer service preferences ------------------------------------------------------------------------------
  function categoryPicker(box) {
    const chosen = new Set(state.preferences.categories || []);
    const wrap = el('fieldset', { class: 'tg-cats' }, [el('legend', { class: 'tg-sr', text: 'Services you’re interested in' })]);
    for (const c of state.categories) {
      const id = `tg-cat-${c.value}`;
      wrap.append(el('label', { class: 'tg-chip', for: id }, [el('input', { type: 'checkbox', id, value: c.value, checked: chosen.has(c.value) || null }), el('span', { text: c.label })]));
    }
    const save = el('button', { type: 'button', class: 'tg-btn tg-btn-secondary', onclick: async () => {
      const cats = [...wrap.querySelectorAll('input:checked')].map((n) => n.value);
      try { await progress('set_categories', { categories: cats }); save.textContent = 'Saved'; refreshChecklist(); } catch (err) { alertIn(box, err.message); }
    } }, ['Save my services']);
    return el('div', { class: 'tg-stack' }, [wrap, save]);
  }

  // ---- checklist (panel and dashboard card) ------------------------------------------------------------------------
  function checklistView(asCard) {
    const c = state.checklist;
    const box = el('div', { class: 'tg-stack' });
    const items = c.items.filter((i) => !i.dismissed || !i.done);
    put(box, 
      el('div', { class: 'tg-check-head' }, [
        state.audience === 'customer' ? null : el('span', { class: 'tg-pct', text: `${c.percent}%` }),
        el('div', {}, [el('p', { class: 'tg-check-title', text: state.audience === 'customer' ? 'Get started' : state.audience === 'business' ? 'Business page setup' : 'Profile setup' }), el('p', { class: 'tg-note', text: state.recommendation })]),
      ]),
      el('div', { class: 'tg-bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(c.percent), 'aria-label': 'Setup progress' }, [barFill(c.percent)]),
    );
    const list = el('ul', { class: 'tg-list' });
    for (const i of items) {
      if (i.dismissed) continue;
      const label = i.action === 'choose_categories' ? el('button', { type: 'button', class: 'tg-link', onclick: () => { view = 'checklist'; openPanel('checklist'); const p = panel.querySelector('.tg-body'); p.append(categoryPicker(p)); } }, [i.label]) : el('a', { href: safeHref(i.href) }, [i.label]);
      list.append(el('li', { class: `tg-item${i.done ? ' is-done' : ''}` }, [
        el('span', { class: 'tg-tick', 'aria-hidden': 'true', text: i.done ? '✓' : '' }),
        i.done ? el('span', { text: i.label }) : label,
        i.optional ? el('span', { class: 'tg-opt', text: 'Optional' }) : null,
        i.done || !asCard ? null : el('button', { type: 'button', class: 'tg-icon-btn tg-dismiss', 'aria-label': `Hide “${i.label}”`, onclick: async () => { try { await progress('dismiss', { step: i.key }); refreshChecklist(); } catch (_) {} }, text: '×' }),
        el('span', { class: 'tg-sr', text: i.done ? ' (done)' : ' (to do)' }),
      ]));
    }
    put(box, list);
    const hidden = c.items.filter((i) => i.dismissed && !i.done);
    if (hidden.length) put(box, el('p', { class: 'tg-note' }, [document.createTextNode(`${hidden.length} hidden. `), el('button', { type: 'button', class: 'tg-link', onclick: async () => { for (const h of hidden) await progress('restore', { step: h.key }); refreshChecklist(); renderPanel(); } }, ['Show them'])]));
    const tourBtn = state.status === 'active' || state.status === 'paused'
      ? el('button', { type: 'button', class: 'tg-btn tg-btn-secondary', onclick: async () => { await progress('resume'); goToCurrent(); } }, ['Resume guided tour'])
      : el('button', { type: 'button', class: 'tg-btn tg-btn-secondary', onclick: () => openPanel('tour') }, [state.status === 'completed' ? 'Replay tour' : 'Take the tour']);
    const next = c.next && !c.next.done ? (c.next.action === 'choose_categories' ? null : el('a', { class: 'tg-btn tg-btn-primary', href: safeHref(c.next.href) }, ['Next: ' + c.next.label])) : null;
    put(box, el('div', { class: 'tg-actions' }, [next, tourBtn, asCard ? el('button', { type: 'button', class: 'tg-btn tg-btn-ghost', onclick: () => openPanel('ask') }, ['Ask a question']) : null]));
    return box;
  }

  function refreshChecklist() {
    const old = document.getElementById('tovara-guide-checklist');
    if (!onDashboardHome()) { if (old) old.remove(); return; }
    const allDone = state.checklist.items.every((i) => i.done || i.dismissed);
    if (allDone && state.status === 'completed') { if (old) old.remove(); return; }
    const card = el('section', { id: 'tovara-guide-checklist', class: 'tg-card', 'aria-label': 'Setup checklist from Tovara AI Guide' }, [checklistView(true)]);
    if (old) old.replaceWith(card);
    else {
      const host = document.querySelector('.pro-main') || document.querySelector('.customer-dashboard') || document.querySelector('.ta-main, .tb-main') || document.querySelector('main');
      const anchor = host && (host.querySelector('.pro-page-header, .customer-dashboard-hero, .ta-page-head, h1'));
      if (anchor && anchor.parentNode === host) anchor.after(card); else if (host) host.prepend(card);
    }
    if (launcher) { const pct = launcher.querySelector('.tg-launcher-pct'); if (pct && state.audience !== 'customer') pct.textContent = `${state.checklist.percent}%`; }
  }

  // ---- ask ----------------------------------------------------------------------------------------------------------
  const SUGGEST = {
    customer: ['How do I find a barber near me?', 'How does booking work?', 'How do I save a favorite?'],
    professional: ['How do I claim my profile?', 'How can I improve my profile?', 'How do I add my booking link?', 'What does my subscription include?'],
    business: ['How do I add my employees?', 'How do I post a job?', 'How do I claim my business?'],
  };
  let lastAnswer = null;
  function askView() {
    const box = el('div', { class: 'tg-stack' });
    const out = el('div', { class: 'tg-answer', 'aria-live': 'polite' });
    const input = el('textarea', { id: 'tg-q', class: 'tg-input', rows: '2', maxlength: '300', placeholder: 'Ask how to do something on Tovara', 'data-autofocus': true });
    const send = async (q) => {
      const text = String(q || input.value || '').trim();
      if (text.length < 2) { input.focus(); return; }
      btn.disabled = true; out.replaceChildren(el('p', { class: 'tg-note', text: 'Looking that up…' }));
      try { const r = await api('/guide/ask', { question: text }); lastAnswer = r.answer; renderAnswer(out, r.answer); out.scrollIntoView({ block: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' }); }
      catch (err) { out.replaceChildren(el('p', { class: 'tg-error', role: 'alert', text: err.message })); }
      finally { btn.disabled = false; }
    };
    const btn = el('button', { type: 'submit', class: 'tg-btn tg-btn-primary' }, ['Ask']);
    const form = el('form', { class: 'tg-ask', onsubmit: (ev) => { ev.preventDefault(); send(); } }, [el('label', { for: 'tg-q', class: 'tg-sr', text: 'Your question' }), input, btn]);
    input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); send(); } });
    put(box, 
      el('p', { class: 'tg-note', text: state.ai ? 'Answers come from Tovara’s help guide; questions it doesn’t cover may get an AI answer. The guide can explain and link, but never changes anything for you.' : 'Answers come from Tovara’s help guide. The guide can explain and link, but never changes anything for you.' }),
      form, el('div', { class: 'tg-suggest' }, (SUGGEST[state.audience] || []).map((s) => el('button', { type: 'button', class: 'tg-chip-btn', onclick: () => { input.value = s; send(s); } }, [s]))), out,
    );
    if (lastAnswer) renderAnswer(out, lastAnswer);
    return box;
  }
  function renderAnswer(out, a) {
    const links = el('div', { class: 'tg-actions' }, (a.links || []).map((l) => el('a', { class: 'tg-btn tg-btn-secondary', href: safeHref(l.href) }, [l.label])));
    const label = a.source === 'ai' ? (a.demo ? 'Preview sample answer (not AI)' : 'AI answer — check details on the page it links to') : a.source === 'faq' ? 'From Tovara help' : '';
    const fb = el('div', { class: 'tg-feedback' }, [el('span', { class: 'tg-note', text: 'Helpful?' }),
      el('button', { type: 'button', class: 'tg-link', onclick: (ev) => { progress('helpful').catch(() => {}); ev.target.parentNode.replaceChildren(el('span', { class: 'tg-note', text: 'Thanks!' })); } }, ['Yes']),
      el('button', { type: 'button', class: 'tg-link', onclick: (ev) => { progress('not_helpful').catch(() => {}); ev.target.parentNode.replaceChildren(el('span', { class: 'tg-note', text: 'Thanks — we’ll use that to improve the guide.' })); } }, ['No'])]);
    out.replaceChildren(); put(out, label ? el('p', { class: 'tg-source', text: label }) : null, el('p', { text: a.text }), links, fb);
  }

  // ---- wiring -------------------------------------------------------------------------------------------------------
  function refreshAll() { renderPanel(); refreshChecklist(); if (state.status === 'active') { const s = state.steps[currentIndex()]; if (s && matches(s)) highlight(s); } }

  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && panel && !panel.hidden) { clearHighlight(); closePanel(); } });

  (async () => {
    try { state = await api('/guide/state'); } catch (_) { return; }
    if (!state || !state.enabled) return;
    buildLauncher();
    refreshChecklist();
    // Customers: visiting search counts as having explored it.
    if (state.audience === 'customer' && /^\/search/.test(location.pathname)) {
      const s = state.steps.find((x) => x.key === 'c_search');
      if (s && !s.done) progress('step_done', { step: 'c_search' }).then(refreshChecklist).catch(() => {});
    }
    if (state.status === 'active') {
      const step = state.steps[currentIndex()];
      if (step && matches(step)) { highlight(step); openPanel('tour'); progress('step_view', { step: step.key }).catch(() => {}); }
    } else if ((state.status === 'not_started' && isDashboard()) || state.needsChoice) {
      openPanel(state.needsChoice ? 'tour' : 'tour'); // welcome once, on a dashboard; dismissible
    }
  })();
})();
