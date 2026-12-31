/* Tovara shared scheduler: shop calendar (My Business) and customer booking. No dependencies. */
(function () {
  'use strict';
  var STEP = 15, ROW = 18; // minutes per row, pixels per row
  function $(sel, el) { return (el || document).querySelector(sel); }
  function el(tag, attrs, html) { var n = document.createElement(tag); for (var k in attrs || {}) { if (attrs[k] != null) n.setAttribute(k, attrs[k]); } if (html != null) n.innerHTML = html; return n; }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function label(min) { var h = Math.floor(min / 60) % 24, m = min % 60, h12 = h % 12 === 0 ? 12 : h % 12; return h12 + (m ? ':' + (m < 10 ? '0' : '') + m : '') + (h < 12 ? 'am' : 'pm'); }
  function clock(min) { var h = Math.floor(min / 60), m = min % 60; return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m; }
  function parseClock(s) { var m = /^(\d{1,2}):(\d{2})/.exec(s || ''); return m ? Number(m[1]) * 60 + Number(m[2]) : null; }
  function addDays(date, n) { var p = date.split('-').map(Number); return new Date(Date.UTC(p[0], p[1] - 1, p[2] + n)).toISOString().slice(0, 10); }
  function longDate(date) { return new Date(date + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' }); }
  function shortDay(date) { return new Date(date + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }); }
  function dayNum(date) { return new Date(date + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }); }
  function money(c, t) { return c == null ? '' : (t === 'from' ? 'From $' : '$') + (c % 100 ? (c / 100).toFixed(2) : c / 100); }

  /* ================================================================ shop calendar */
  var root = $('[data-scheduler]');
  if (root) calendar(root);

  function calendar(root) {
    var shop = root.getAttribute('data-shop'), csrf = root.getAttribute('data-csrf');
    var day = JSON.parse($('#sch-day').textContent);
    var board = $('[data-board]', root), people = $('[data-people]', root), status = $('[data-status]', root);
    var filter = $('[data-filter]', root), dateInput = $('[data-date]', root), sheet = $('[data-sheet]'), sheetBody = $('[data-sheet-body]');
    var params = new URLSearchParams(location.search);
    var only = params.get('member') || root.getAttribute('data-member') || '';
    var mq = window.matchMedia('(max-width: 760px)');
    var focusMember = only || '';

    function say(msg, bad) { status.textContent = msg || ''; status.className = 'sch-status' + (bad ? ' is-error' : ''); if (msg) setTimeout(function () { if (status.textContent === msg) status.textContent = ''; }, 6000); }
    function api(path, body) {
      body = Object.assign({ _csrf: csrf, shop: shop }, body || {});
      return fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, credentials: 'same-origin', body: JSON.stringify(body) })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw new Error(j.error || 'Something went wrong.'); return j; }); });
    }
    function load(date) {
      return fetch('/dashboard/schedule/day?shop=' + encodeURIComponent(shop) + '&date=' + encodeURIComponent(date), { credentials: 'same-origin', headers: { Accept: 'application/json' } })
        .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || 'Could not load the day.'); return j; }); })
        .then(function (d) { day = d; render(); var u = new URL(location.href); u.searchParams.set('date', d.date); if (only) u.searchParams.set('member', only); else u.searchParams.delete('member'); history.replaceState(null, '', u); })
        .catch(function (err) { say(err.message, true); });
    }

    function shown() {
      var list = day.members;
      if (only) list = list.filter(function (m) { return String(m.id) === String(only); });
      else if (mq.matches && list.length > 1) { var f = list.filter(function (m) { return String(m.id) === String(focusMember); })[0] || list[0]; focusMember = f.id; list = [f]; }
      return list;
    }

    function render() {
      dateInput.value = day.date;
      $('[data-daylabel]', root).textContent = longDate(day.date) + (day.date === day.today ? ' · Today' : '');
      if (filter) {
        filter.innerHTML = '<option value="">All team</option>' + day.members.map(function (m) { return '<option value="' + m.id + '"' + (String(m.id) === String(only) ? ' selected' : '') + '>' + esc(m.name) + '</option>'; }).join('');
      }
      // iPhone: one barber at a time, switched with these chips (swipe the board too).
      people.innerHTML = day.members.length > 1 && !only ? day.members.map(function (m) {
        var n = day.entries.filter(function (x) { return x.member_id === m.id && x.kind !== 'block'; }).length;
        return '<button type="button" class="sch-person' + (String(m.id) === String(focusMember) ? ' is-on' : '') + '" data-person="' + m.id + '" aria-pressed="' + (String(m.id) === String(focusMember)) + '">' + esc(m.name) + '<span>' + n + '</span></button>';
      }).join('') : '';
      var cols = shown();
      var g0 = day.grid.start, g1 = day.grid.end, rows = (g1 - g0) / STEP;
      if (!cols.length) { board.innerHTML = '<div class="sch-empty"><p>No team members to show.</p>' + (day.can_manage ? '<p><a href="/dashboard/schedule/staff?shop=' + shop + '">Add staff hours</a> after your professionals join My Team.</p>' : '') + '</div>'; return; }
      var html = '<div class="sch-grid" style="--rows:' + rows + ';--cols:' + cols.length + '">';
      html += '<div class="sch-corner"></div>' + cols.map(function (m) { return '<div class="sch-colhead"><strong>' + esc(m.name) + '</strong><span>' + (m.hours.length ? m.hours.map(function (h) { return label(h[0]) + '–' + label(h[1]); }).join(', ') : 'Off today') + '</span></div>'; }).join('');
      html += '<div class="sch-times-col">';
      for (var t = g0; t < g1; t += 60) html += '<div class="sch-hour" style="top:' + ((t - g0) / STEP * ROW) + 'px">' + label(t) + '</div>';
      html += '</div>';
      cols.forEach(function (m) {
        html += '<div class="sch-col" data-col="' + m.id + '">';
        for (var i = 0; i < rows; i++) {
          var s = g0 + i * STEP, open = m.hours.some(function (h) { return s >= h[0] && s < h[1]; }), brk = m.breaks.some(function (b) { return s >= b.start && s < b.end; });
          var cls = 'sch-cell' + (open ? ' is-open' : '') + (brk ? ' is-break' : '') + (s % 60 === 0 ? ' is-hour' : '');
          html += day.can_manage ? '<button type="button" class="' + cls + '" data-slot="' + s + '" data-m="' + m.id + '" aria-label="' + esc(m.name) + ' at ' + label(s) + '"></button>' : '<div class="' + cls + '"></div>';
        }
        m.breaks.forEach(function (b) { html += '<div class="sch-break" style="top:' + ((b.start - g0) / STEP * ROW) + 'px;height:' + ((b.end - b.start) / STEP * ROW) + 'px"><span>' + esc(b.label) + '</span></div>'; });
        day.entries.filter(function (x) { return x.member_id === m.id; }).forEach(function (x) {
          var top = (Math.max(x.start, g0) - g0) / STEP * ROW, h = Math.max(ROW, (Math.min(x.end, g1) - Math.max(x.start, g0)) / STEP * ROW - 2);
          var title = x.kind === 'block' ? (x.block_reason || 'Blocked') : esc(x.customer_name || 'Customer');
          var sub = x.kind === 'block' ? label(x.start) + '–' + label(x.end) : label(x.start) + ' · ' + esc(x.service_name) + (x.source === 'online' ? ' · Online' : '');
          html += '<button type="button" class="sch-entry is-' + x.kind + (x.source === 'online' ? ' is-online' : '') + (x.end - x.start <= 30 ? ' is-short' : '') + '" data-entry="' + x.id + '" style="top:' + top + 'px;height:' + h + 'px"' + (day.can_manage ? '' : ' disabled') + '>' +
            '<strong>' + title + '</strong><span>' + sub + '</span>' + (x.is_test ? '<i>Test</i>' : '') + '</button>';
        });
        if (day.date === day.today && day.now_min >= g0 && day.now_min < g1) html += '<div class="sch-now" style="top:' + ((day.now_min - g0) / STEP * ROW) + 'px" aria-hidden="true"></div>';
        html += '</div>';
      });
      html += '</div>';
      board.innerHTML = html;
      // Open today's calendar at the current time (the board scrolls; the header stays put).
      if (day.date === day.today && !board.dataset.scrolled) { board.dataset.scrolled = '1'; board.scrollTop = Math.max(0, (day.now_min - 60 - g0) / STEP * ROW); }
    }

    // ---- sheets ----
    function memberById(id) { return day.members.filter(function (m) { return String(m.id) === String(id); })[0]; }
    function serviceOptions(m, selected) {
      var mine = day.services.filter(function (s) { return m.services.indexOf(s.id) >= 0; });
      if (!mine.length) return '<option value="">No services set for ' + esc(m.name) + '</option>';
      return mine.map(function (s) { return '<option value="' + s.id + '"' + (String(s.id) === String(selected) ? ' selected' : '') + '>' + esc(s.name) + ' · ' + s.duration + ' min' + (s.price_cents != null ? ' · ' + money(s.price_cents, s.price_type) : '') + '</option>'; }).join('');
    }
    function open(html, onSubmit) {
      sheetBody.innerHTML = html;
      sheetBody.onsubmit = function (ev) {
        ev.preventDefault();
        var btn = ev.submitter || $('[type=submit]', sheetBody);
        var action = btn && btn.value;
        if (action === 'close') return sheet.close();
        var fd = {}; new FormData(sheetBody).forEach(function (v, k) { fd[k] = v; });
        var buttons = sheetBody.querySelectorAll('button'); buttons.forEach(function (b) { b.disabled = true; });
        Promise.resolve(onSubmit(action, fd, btn)).then(function (keep) { if (!keep) sheet.close(); }).catch(function (err) {
          var e = $('[data-err]', sheetBody); if (e) { e.textContent = err.message; e.hidden = false; }
        }).then(function () { buttons.forEach(function (b) { b.disabled = false; }); });
      };
      if (typeof sheet.showModal === 'function') sheet.showModal(); else sheet.setAttribute('open', '');
      var first = $('input:not([type=hidden]),select,textarea', sheetBody); if (first && !mq.matches) first.focus();
    }
    function tabs(active) {
      return '<div class="sch-seg" role="tablist">' + [['appointment', 'Appointment'], ['walk_in', 'Walk-in'], ['block', 'Block time']].map(function (t) {
        return '<button type="button" role="tab" class="' + (t[0] === active ? 'is-on' : '') + '" aria-selected="' + (t[0] === active) + '" data-kind="' + t[0] + '">' + t[1] + '</button>'; }).join('') + '</div>';
    }
    function nowSlot() { return Math.floor(day.now_min / 5) * 5; }
    function slotSheet(memberId, start, kind) {
      var m = memberById(memberId);
      kind = kind || 'appointment';
      if (kind === 'walk_in' && day.date === day.today) start = nowSlot();
      var head = '<header class="sch-sheet-head"><h2 id="sch-sheet-title">' + esc(m.name) + ' · ' + label(start) + '</h2><button class="sch-icon" value="close" aria-label="Close">×</button></header>' + tabs(kind);
      var who = '<label class="field"><span>Barber</span><select name="member_id">' + day.members.map(function (x) { return '<option value="' + x.id + '"' + (x.id === m.id ? ' selected' : '') + '>' + esc(x.name) + '</option>'; }).join('') + '</select></label>';
      var time = '<div class="field-row"><label class="field"><span>Date</span><input type="date" name="date" value="' + day.date + '" required></label><label class="field"><span>Start</span><input type="time" name="start" step="300" value="' + clock(start) + '" required></label></div>';
      var body;
      if (kind === 'block') {
        body = '<label class="field"><span>Reason</span><select name="block_reason"><option>Lunch</option><option>Break</option><option>Time off</option><option>Meeting</option><option>Personal</option><option>Other</option></select></label>' + who + time +
          '<label class="field"><span>Length</span><select name="duration_minutes"><option value="15">15 min</option><option value="30">30 min</option><option value="45">45 min</option><option value="60" selected>1 hour</option><option value="90">1.5 hours</option><option value="120">2 hours</option><option value="240">4 hours</option><option value="rest">Rest of the day</option></select></label>' +
          '<label class="field"><span>Note (optional)</span><input name="notes" maxlength="500"></label>';
      } else {
        body = '<label class="field"><span>Service</span><select name="service_id" required data-svc>' + serviceOptions(m) + '</select></label>' + who + time +
          '<label class="field"><span>Customer name' + (kind === 'walk_in' ? ' (optional)' : '') + '</span><input name="customer_name" maxlength="80"' + (kind === 'walk_in' ? ' placeholder="Walk-in"' : ' required') + ' autocomplete="off"></label>' +
          '<div class="field-row"><label class="field"><span>Mobile phone</span><input name="customer_phone" inputmode="tel" maxlength="30" autocomplete="off"></label><label class="field"><span>Email</span><input name="customer_email" type="email" maxlength="254" autocomplete="off"></label></div>' +
          '<label class="field"><span>Note (optional)</span><input name="notes" maxlength="500"></label>';
      }
      var go = kind === 'block' ? 'Block time' : kind === 'walk_in' ? 'Start walk-in' : 'Book appointment';
      open(head + '<div class="sch-sheet-fields">' + body + '</div><p class="sch-err" data-err hidden role="alert"></p><footer class="sch-sheet-foot"><button class="btn secondary" value="close">Close</button><button class="btn" type="submit" value="save">' + go + '</button></footer>', function (action, fd) {
        fd.kind = kind;
        if (kind === 'block' && fd.duration_minutes === 'rest') {
          var mm = memberById(fd.member_id), s = parseClock(fd.start), end = Math.max.apply(null, (mm.hours.length ? mm.hours.map(function (h) { return h[1]; }) : [day.grid.end]));
          fd.duration_minutes = Math.max(15, end - s);
        }
        return api('/dashboard/schedule/entries', fd).then(function (r) { say((kind === 'block' ? 'Blocked ' : 'Booked ') + label(parseClock(fd.start)) + ' with ' + r.entry.member_name + '.'); return load(fd.date || day.date); });
      });
      sheetBody.querySelectorAll('[data-kind]').forEach(function (b) { b.onclick = function () { slotSheet(m.id, start, b.getAttribute('data-kind')); }; });
      var memberSel = $('select[name=member_id]', sheetBody), svc = $('[data-svc]', sheetBody);
      if (memberSel && svc) memberSel.onchange = function () { svc.innerHTML = serviceOptions(memberById(memberSel.value), svc.value); };
    }
    function entrySheet(x) {
      var m = memberById(x.member_id);
      var isBlock = x.kind === 'block';
      var head = '<header class="sch-sheet-head"><h2 id="sch-sheet-title">' + (isBlock ? esc(x.block_reason || 'Blocked') : esc(x.customer_name || 'Customer')) + '</h2><button class="sch-icon" value="close" aria-label="Close">×</button></header>' +
        '<p class="sch-sheet-meta">' + label(x.start) + '–' + label(x.end) + ' · ' + esc(m.name) + (isBlock ? '' : ' · ' + esc(x.service_name)) + (x.kind === 'walk_in' ? ' · Walk-in' : x.source === 'online' ? ' · Booked online' : '') + (x.is_test ? ' · Test' : '') + '</p>' +
        (!isBlock && x.customer_phone ? '<p class="sch-sheet-meta"><a href="tel:' + esc(x.customer_phone.replace(/[^\d+]/g, '')) + '">' + esc(x.customer_phone) + '</a>' + (x.customer_email ? ' · ' + esc(x.customer_email) : '') + '</p>' : '');
      var who = '<label class="field"><span>Barber</span><select name="member_id">' + day.members.map(function (o) { return '<option value="' + o.id + '"' + (o.id === x.member_id ? ' selected' : '') + '>' + esc(o.name) + '</option>'; }).join('') + '</select></label>';
      var time = '<div class="field-row"><label class="field"><span>Date</span><input type="date" name="date" value="' + day.date + '" required></label><label class="field"><span>Start</span><input type="time" name="start" step="300" value="' + clock(x.start) + '" required></label></div>';
      var fields = isBlock
        ? '<label class="field"><span>Reason</span><input name="block_reason" maxlength="40" value="' + esc(x.block_reason) + '"></label>' + who + time + '<label class="field"><span>Length (minutes)</span><input type="number" name="duration_minutes" min="5" max="1440" step="5" value="' + (x.end - x.start) + '"></label>'
        : '<label class="field"><span>Service</span><select name="service_id" data-svc>' + serviceOptions(m, x.service_id) + '</select></label>' + who + time +
          '<label class="field"><span>Customer name</span><input name="customer_name" maxlength="80" value="' + esc(x.customer_name) + '"></label>' +
          '<div class="field-row"><label class="field"><span>Mobile phone</span><input name="customer_phone" inputmode="tel" maxlength="30" value="' + esc(x.customer_phone) + '"></label><label class="field"><span>Email</span><input name="customer_email" type="email" maxlength="254" value="' + esc(x.customer_email) + '"></label></div>';
      fields += '<label class="field"><span>Note</span><input name="notes" maxlength="500" value="' + esc(x.notes) + '"></label>';
      open(head + '<div class="sch-sheet-fields">' + fields + '</div><p class="sch-err" data-err hidden role="alert"></p><footer class="sch-sheet-foot"><button class="btn danger-ghost" value="cancel" type="submit">' + (isBlock ? 'Remove block' : 'Cancel appointment') + '</button><button class="btn" type="submit" value="save">Save changes</button></footer>', function (action, fd, btn) {
        if (action === 'cancel') {
          if (!btn.dataset.armed) { btn.dataset.armed = '1'; btn.textContent = isBlock ? 'Tap again to remove' : 'Tap again to cancel'; return true; }
          return api('/dashboard/schedule/entries/' + x.id + '/cancel', {}).then(function () { say(isBlock ? 'Block removed.' : 'Appointment cancelled.'); return load(day.date); });
        }
        fd.version = x.version;
        if (!isBlock && String(fd.service_id) === String(x.service_id)) fd.duration_minutes = x.end - x.start; // keep a stretched length unless the service changes
        return api('/dashboard/schedule/entries/' + x.id, fd).then(function (r) { say('Saved. ' + r.entry.member_name + ' at ' + label(parseClock(fd.start)) + (fd.date !== day.date ? ' on ' + dayNum(fd.date) : '') + '.'); return load(day.date); });
      });
      var memberSel = $('select[name=member_id]', sheetBody), svc = $('[data-svc]', sheetBody);
      if (memberSel && svc) memberSel.onchange = function () { svc.innerHTML = serviceOptions(memberById(memberSel.value), svc.value); };
    }

    board.addEventListener('click', function (ev) {
      var cell = ev.target.closest('[data-slot]'), ent = ev.target.closest('[data-entry]');
      if (ent && day.can_manage) { var x = day.entries.filter(function (y) { return String(y.id) === ent.getAttribute('data-entry'); })[0]; if (x) entrySheet(x); return; }
      if (cell) slotSheet(cell.getAttribute('data-m'), Number(cell.getAttribute('data-slot')));
    });
    people.addEventListener('click', function (ev) { var b = ev.target.closest('[data-person]'); if (b) { focusMember = b.getAttribute('data-person'); render(); } });
    // Swipe left/right on the board to move between barbers on a phone.
    var sx = null;
    board.addEventListener('touchstart', function (ev) { sx = ev.touches[0].clientX; }, { passive: true });
    board.addEventListener('touchend', function (ev) {
      if (sx == null || !mq.matches || only) return; var dx = ev.changedTouches[0].clientX - sx; sx = null;
      if (Math.abs(dx) < 70) return;
      var i = day.members.findIndex(function (m) { return String(m.id) === String(focusMember); }), n = day.members.length;
      focusMember = day.members[(i + (dx < 0 ? 1 : -1) + n) % n].id; render();
    });
    root.querySelectorAll('[data-day]').forEach(function (b) { b.onclick = function () { load(addDays(day.date, Number(b.getAttribute('data-day')))); }; });
    $('[data-today]', root).onclick = function () { board.dataset.scrolled = ''; load(day.today); };
    dateInput.onchange = function () { if (dateInput.value) load(dateInput.value); };
    if (filter) filter.onchange = function () { only = filter.value; render(); var u = new URL(location.href); if (only) u.searchParams.set('member', only); else u.searchParams.delete('member'); history.replaceState(null, '', u); };
    mq.addEventListener ? mq.addEventListener('change', render) : mq.addListener(render);
    // Keep a busy shop's screen current: refresh every minute when no sheet is open.
    setInterval(function () { if (!sheet.open && document.visibilityState === 'visible') load(day.date); }, 60000);
    render();
  }

  /* ================================================================ customer booking */
  var book = $('[data-booking]');
  if (book) booking(book);

  function booking(book) {
    var boot = JSON.parse($('#sch-book').textContent);
    var form = $('[data-book-form]', book), servicesEl = $('[data-services]', book), membersEl = $('[data-members]', book), daysEl = $('[data-days]', book), timesEl = $('[data-times]', book), details = $('[data-details]', book);
    var pick = { service: boot.pick.service || '', member: boot.pick.member || 'any', date: boot.pick.date || boot.today, slot: null };
    function radio(name, value, title, sub, checked) {
      return '<label class="sch-option"><input type="radio" name="' + name + '" value="' + esc(value) + '"' + (checked ? ' checked' : '') + '><span><strong>' + esc(title) + '</strong>' + (sub ? '<small>' + esc(sub) + '</small>' : '') + '</span></label>';
    }
    function drawServices() {
      servicesEl.innerHTML = boot.services.map(function (s) { return radio('pick_service', s.id, s.name, s.duration + ' min' + (s.price ? ' · ' + s.price : ''), String(s.id) === String(pick.service)); }).join('');
    }
    function drawMembers() {
      var able = boot.members.filter(function (m) { return !pick.service || m.services.indexOf(Number(pick.service)) >= 0; });
      if (pick.member !== 'any' && !able.some(function (m) { return String(m.id) === String(pick.member); })) pick.member = 'any';
      membersEl.innerHTML = radio('pick_member', 'any', 'First available', 'Any barber who does this service', pick.member === 'any') + able.map(function (m) { return radio('pick_member', m.id, m.name, '', String(m.id) === String(pick.member)); }).join('');
    }
    function drawDays() {
      var html = '';
      for (var i = 0; i < 14; i++) { var d = addDays(boot.today, i); html += '<button type="button" class="sch-daychip' + (d === pick.date ? ' is-on' : '') + '" data-d="' + d + '" aria-pressed="' + (d === pick.date) + '"><span>' + (i === 0 ? 'Today' : shortDay(d)) + '</span><strong>' + dayNum(d) + '</strong></button>'; }
      html += '<label class="sch-later"><span>Later</span><input type="date" min="' + boot.today + '" max="' + boot.max + '" value="' + pick.date + '" data-later></label>';
      daysEl.innerHTML = html;
    }
    function drawTimes() {
      pick.slot = null; details.hidden = true;
      if (!pick.service) { timesEl.innerHTML = '<p class="muted">Choose a service first.</p>'; return; }
      timesEl.innerHTML = '<p class="muted">Finding open times…</p>';
      var q = '?service=' + encodeURIComponent(pick.service) + '&date=' + encodeURIComponent(pick.date) + (pick.member !== 'any' ? '&member=' + encodeURIComponent(pick.member) : '');
      fetch('/shop/' + boot.shop + '/appointments/times' + q, { headers: { Accept: 'application/json' } }).then(function (r) { return r.json(); }).then(function (j) {
        if (j.error) { timesEl.innerHTML = '<p class="muted">' + esc(j.error) + '</p>'; return; }
        if (!j.slots.length) { timesEl.innerHTML = '<p class="muted">No open times on ' + esc(longDate(pick.date)) + '. Try another day' + (pick.member !== 'any' ? ' or First available' : '') + '.</p>'; return; }
        timesEl.innerHTML = '<div class="sch-timegrid">' + j.slots.map(function (s) { return '<button type="button" class="sch-time" data-t="' + s.time + '" data-m="' + s.member_id + '">' + s.label + '</button>'; }).join('') + '</div>';
      }).catch(function () { timesEl.innerHTML = '<p class="muted">Could not load times. Check your connection and try again.</p>'; });
    }
    servicesEl.addEventListener('change', function (ev) { pick.service = ev.target.value; drawMembers(); drawTimes(); });
    membersEl.addEventListener('change', function (ev) { pick.member = ev.target.value; drawTimes(); });
    daysEl.addEventListener('click', function (ev) { var b = ev.target.closest('[data-d]'); if (b) { pick.date = b.getAttribute('data-d'); drawDays(); drawTimes(); } });
    daysEl.addEventListener('change', function (ev) { if (ev.target.matches('[data-later]') && ev.target.value) { pick.date = ev.target.value; drawDays(); drawTimes(); } });
    timesEl.addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-t]'); if (!b) return;
      timesEl.querySelectorAll('.sch-time').forEach(function (x) { x.classList.toggle('is-on', x === b); x.setAttribute('aria-pressed', String(x === b)); });
      var svc = boot.services.filter(function (s) { return String(s.id) === String(pick.service); })[0];
      var m = boot.members.filter(function (x) { return String(x.id) === b.getAttribute('data-m'); })[0];
      form.service_id.value = pick.service; form.choice.value = pick.member; form.member_id.value = b.getAttribute('data-m'); form.date.value = pick.date; form.start.value = b.getAttribute('data-t');
      $('[data-summary]', book).innerHTML = '<strong>' + esc(svc.name) + '</strong> with ' + esc(m ? m.name : 'your barber') + '<br>' + esc(longDate(pick.date)) + ' at ' + esc(b.textContent);
      details.hidden = false; details.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    form.addEventListener('submit', function () { var b = $('[type=submit]', form); setTimeout(function () { b.disabled = true; b.textContent = 'Booking…'; }, 0); });
    drawServices(); drawMembers(); drawDays(); drawTimes();
  }
})();
