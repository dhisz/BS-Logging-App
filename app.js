/* app.js — Sugar Log screens and behaviour.
   Readings are stored in mg/dL; SugarUnits handles mg/dL ↔ mmol/L for display. */
(function () {
  'use strict';

  const APP_VERSION = 'v9.3';

  const $ = id => document.getElementById(id);
  const U = window.SugarUnits;
  const S = window.SugarSettings;
  const H = window.SugarHistory;
  const E = window.SugarEvents;
  const CGM = window.SugarCGM;
  const DAY = 86400000;

  const screens = {
    welcome: $('screen-welcome'),
    main: $('screen-main'),
    done: $('screen-done'),
    history: $('screen-history'),
    settings: $('screen-settings'),
    help: $('screen-help')
  };

  const input = $('reading');
  const btnLog = $('btn-log');
  const help = $('reading-help');

  // ---------- Formatting ----------
  const fmtDate = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  const fmtTime = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
  const fmtShort = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  const fmtShortYear = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  const whenText = d => fmtShort.format(d) + ' · ' + fmtTime.format(d);

  const pad = n => String(n).padStart(2, '0');
  /** Date → value for <input type="datetime-local"> */
  function toLocalInput(d) {
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  /** <input type="datetime-local"> value → Date (or null) */
  function fromLocalInput(v) {
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(v || '');
    return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) : null;
  }

  // ---------- Screens ----------
  function show(name) {
    Object.entries(screens).forEach(([key, el]) => {
      const on = key === name;
      el.hidden = !on;
      el.classList.toggle('active', on);
    });
    window.scrollTo(0, 0);
    if (name === 'main') {
      setTimeout(() => input.focus({ preventScroll: true }), 50);
    } else {
      const h = screens[name].querySelector('[tabindex="-1"]');
      if (h) h.focus({ preventScroll: true });
    }
  }

  // ---------- Units on screen ----------
  function applyUnits() {
    document.querySelectorAll('.unit-label').forEach(e => { e.textContent = U.label(); });
    input.placeholder = U.placeholder();
    input.inputMode = U.isMmol() ? 'decimal' : 'numeric';
    input.maxLength = U.isMmol() ? 4 : 3;
    input.value = '';
    btnLog.disabled = true;
    setHelp(U.help(), false);
    $('st-range').textContent = U.rangeText();
    $('legend-range').textContent = U.rangeText() + ' ' + U.label();
    $('btn-range-reset').textContent = 'Reset to standard (' +
      (U.isMmol() ? '3.9–10.0 mmol/L' : '70–180 mg/dL') + ')';
    document.querySelectorAll('.app-version').forEach(e => { e.textContent = APP_VERSION; });
  }

  // ---------- Live clock ----------
  function tick() {
    const now = new Date();
    $('clock-date').textContent = fmtDate.format(now);
    $('clock-time').textContent = fmtTime.format(now);
  }
  tick();
  setTimeout(() => { tick(); setInterval(tick, 60000); }, (60 - new Date().getSeconds()) * 1000 + 50);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });

  // ---------- Meal tag chips ----------
  function buildChips(box) {
    box.innerHTML = '';
    const btns = H.TAGS.map(t => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip';
      b.dataset.tag = t.key;
      b.textContent = t.label;
      b.setAttribute('aria-pressed', 'false');
      b.addEventListener('click', () => {
        const on = b.getAttribute('aria-pressed') !== 'true';
        btns.forEach(x => x.setAttribute('aria-pressed', 'false'));
        b.setAttribute('aria-pressed', String(on));
      });
      box.appendChild(b);
      return b;
    });
    return {
      get() { const b = btns.find(x => x.getAttribute('aria-pressed') === 'true'); return b ? b.dataset.tag : ''; },
      set(k) { btns.forEach(x => x.setAttribute('aria-pressed', String(x.dataset.tag === k))); }
    };
  }
  const logTags = buildChips($('log-tags'));
  const editTags = buildChips($('edit-tags'));

  // ---------- Reading time (for readings logged late) ----------
  let customWhen = null;     // Date, or null = "now"

  function resetWhen() {
    customWhen = null;
    $('when-text').textContent = 'Now';
    $('when-box').hidden = true;
    $('btn-when').setAttribute('aria-expanded', 'false');
  }

  $('btn-when').addEventListener('click', () => {
    const box = $('when-box');
    box.hidden = !box.hidden;
    $('btn-when').setAttribute('aria-expanded', String(!box.hidden));
    if (!box.hidden) {
      const wi = $('when-input');
      wi.max = toLocalInput(new Date());
      wi.value = toLocalInput(customWhen || new Date());
      wi.focus();
    }
  });

  $('when-input').addEventListener('change', () => {
    const d = fromLocalInput($('when-input').value);
    if (!d) return;
    if (d.getTime() > Date.now() + 60000) {
      toast('That time is in the future', 3000);
      $('when-input').value = toLocalInput(customWhen || new Date());
      return;
    }
    customWhen = d;
    $('when-text').textContent = whenText(d);
  });

  $('btn-when-now').addEventListener('click', resetWhen);

  // ---------- Entry validation ----------
  function setHelp(text, isError) {
    help.textContent = text;
    help.classList.toggle('error', !!isError);
    input.classList.toggle('invalid', !!isError);
  }

  input.addEventListener('input', () => {
    const cleaned = U.clean(input.value);
    if (cleaned !== input.value) input.value = cleaned;
    btnLog.disabled = U.parse(cleaned) === null;
    if (!U.isMmol() && cleaned.length === 1) setHelp('Keep going: at least 2 digits', false);
    else setHelp(U.help(), false);
  });

  // ---------- Log ----------
  let lastSaved = null;

  $('log-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const mg = U.parse(input.value);
    if (mg === null) {
      setHelp(U.isMmol() ? 'Please enter a number from 1.0 to 55.5' : 'Please enter 2 or 3 digits (10 to 999).', true);
      input.focus();
      return;
    }
    const when = customWhen || new Date();
    if (U.isUnusual(mg)) {
      const ok = await askConfirm('Is ' + U.show(mg) + ' ' + U.label() + ' right?',
        'That reading is unusually ' + (mg < 40 ? 'low' : 'high') + '. Check for a typo before logging it.',
        'Yes, log it', { cancelLabel: 'Fix it', danger: false });
      if (!ok) { input.focus(); input.select(); return; }
    }
    btnLog.disabled = true;
    try {
      const tag = logTags.get();
      const rec = await SugarDB.add(mg, when, tag);
      lastSaved = rec;
      $('done-number').textContent = U.show(rec.value);
      $('done-when').textContent = whenText(new Date(rec.id));
      $('done-tag').hidden = !tag;
      $('done-tag').textContent = H.tagLabel(tag);
      $('btn-add-ate').hidden = tag !== 'after';
      input.value = '';
      logTags.set('');
      resetWhen();
      setHelp(U.help(), false);
      show('done');
      updateCount();
      SugarDB.persist();
    } catch (err) {
      setHelp('Could not save. Please try again.', true);
      btnLog.disabled = false;
    }
  });

  $('btn-done').addEventListener('click', () => show('main'));
  $('btn-add-ate').addEventListener('click', () => {
    if (!lastSaved) return;
    // After-meal readings are usually 1–2 hours after eating: start the meal an hour earlier
    openEventSheet({ kind: 'meal', when: new Date(lastSaved.id - 60 * 60000), thenMain: true });
  });

  $('btn-undo').addEventListener('click', async () => {
    if (!lastSaved) return;
    await SugarDB.remove(lastSaved.id);
    toast('Entry ' + U.show(lastSaved.value) + ' removed');
    lastSaved = null;
    updateCount();
    show('main');
  });

  // ---------- Confirm box ----------
  function askConfirm(title, body, okLabel, opts) {
    opts = opts || {};
    return new Promise(resolve => {
      const box = $('confirm');
      const back = document.activeElement;
      $('confirm-title').textContent = title;
      $('confirm-body').textContent = body;
      $('confirm-ok').textContent = okLabel || 'Delete';
      $('confirm-ok').className = 'btn ' + (opts.danger === false ? 'btn-primary' : 'btn-danger');
      $('confirm-cancel').textContent = opts.cancelLabel || 'Cancel';
      box.hidden = false;
      $('confirm-cancel').focus();
      const done = ok => {
        box.hidden = true;
        $('confirm-ok').onclick = $('confirm-cancel').onclick = box.onclick = null;
        document.removeEventListener('keydown', onKey, true);
        if (back && back.focus) back.focus({ preventScroll: true });
        resolve(ok);
      };
      const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); done(false); } };
      $('confirm-ok').onclick = () => done(true);
      $('confirm-cancel').onclick = () => done(false);
      box.onclick = e => { if (e.target === box) done(false); };
      document.addEventListener('keydown', onKey, true);
    });
  }

  // ---------- Meals & activity: add / edit sheet ----------
  /** Single-choice chips (one always picked unless allowNone). */
  function buildPick(box, items, allowNone, onPick) {
    box.innerHTML = '';
    const btns = items.map(t => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip';
      b.dataset.key = t.key;
      b.textContent = t.label;
      b.setAttribute('aria-pressed', 'false');
      b.addEventListener('click', () => {
        const on = allowNone ? b.getAttribute('aria-pressed') !== 'true' : true;
        btns.forEach(x => x.setAttribute('aria-pressed', 'false'));
        b.setAttribute('aria-pressed', String(on));
        if (onPick) onPick(on ? t.key : '');
      });
      box.appendChild(b);
      return b;
    });
    return {
      get() { const b = btns.find(x => x.getAttribute('aria-pressed') === 'true'); return b ? b.dataset.key : ''; },
      set(k) { btns.forEach(x => x.setAttribute('aria-pressed', String(x.dataset.key === String(k)))); }
    };
  }

  const ev = { kind: 'meal', editing: null, typeTouched: false, thenMain: false };
  const mealPick = buildPick($('ev-meal-types'), E.MEAL_TYPES, false, () => { ev.typeTouched = true; });
  const actPick = buildPick($('ev-act-types'), E.ACT_TYPES, false);
  const minPick = buildPick($('ev-mins'), [15, 30, 45, 60].map(n => ({ key: String(n), label: n + ' min' })), true,
    k => { if (k) $('ev-min-custom').value = ''; });

  function setEvKind(kind) {
    ev.kind = kind;
    document.querySelectorAll('#ev-form [data-kind]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.kind === kind)));
    $('ev-meal').hidden = kind !== 'meal';
    $('ev-act').hidden = kind !== 'activity';
    $('ev-title').textContent = (ev.editing ? 'Edit ' : 'Add ') + (kind === 'meal' ? (ev.editing ? 'meal' : 'a meal') : 'activity');
  }
  document.querySelectorAll('#ev-form [data-kind]').forEach(b => b.addEventListener('click', () => setEvKind(b.dataset.kind)));

  async function fillRecentMeals() {
    const box = $('ev-recent');
    box.innerHTML = '';
    const list = await E.recentMeals(5);
    $('ev-recent-wrap').hidden = !list.length;
    list.forEach(m => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip chip-sm';
      b.textContent = m.text + (m.carbs ? ' · ' + m.carbs + ' g' : '');
      b.addEventListener('click', () => {
        $('ev-text-meal').value = m.text;
        if (m.carbs && !$('ev-carbs').value) $('ev-carbs').value = m.carbs;
      });
      box.appendChild(b);
    });
  }

  /** opts: { kind, when (Date), edit (event), thenMain } */
  function openEventSheet(opts) {
    opts = opts || {};
    const e = opts.edit || null;
    ev.editing = e;
    ev.typeTouched = !!e;
    ev.thenMain = !!opts.thenMain;
    const when = e ? new Date(e.id) : (opts.when || new Date());
    $('ev-when').max = toLocalInput(new Date());
    $('ev-when').value = toLocalInput(when);
    $('ev-text-meal').value = e && e.kind === 'meal' ? (e.text || '') : '';
    $('ev-text-act').value = e && e.kind === 'activity' ? (e.text || '') : '';
    $('ev-carbs').value = e && e.carbs ? e.carbs : '';
    mealPick.set(e && e.kind === 'meal' ? e.type : E.mealForTime(when));
    actPick.set(e && e.kind === 'activity' ? e.type : 'walk');
    const mins = e && e.minutes ? e.minutes : '';
    if ([15, 30, 45, 60].includes(mins)) { minPick.set(String(mins)); $('ev-min-custom').value = ''; }
    else { minPick.set(''); $('ev-min-custom').value = mins; }
    $('ev-msg').textContent = '';
    $('ev-msg').classList.remove('error');
    $('ev-delete').hidden = !e;
    setEvKind(e ? e.kind : (opts.kind || 'meal'));
    ccReset();
    fillRecentMeals();
    $('ev-sheet').hidden = false;
    $('ev-sheet').scrollTop = 0;
    $('ev-form').scrollTop = 0;
    const first = $('ev-form').querySelector(ev.kind === 'meal' ? '#ev-meal-types .chip[aria-pressed="true"]' : '#ev-act-types .chip[aria-pressed="true"]');
    if (first) first.focus({ preventScroll: true });
  }
  function closeEventSheet() {
    $('ev-sheet').hidden = true;
    ev.editing = null;
  }

  $('ev-when').addEventListener('change', () => {
    const d = fromLocalInput($('ev-when').value);
    if (d && !ev.typeTouched) mealPick.set(E.mealForTime(d));
  });
  ['ev-carbs', 'ev-min-custom'].forEach(id => $(id).addEventListener('input', () => {
    const c = $(id).value.replace(/\D/g, '').replace(/^0+/, '').slice(0, 3);
    if (c !== $(id).value) $(id).value = c;
    if (id === 'ev-min-custom' && c) minPick.set('');
  }));

  // ---------- Carb counter (inside Add meal) ----------
  // Add foods one at a time; the meal total is written into the Carbs box.
  // Only the total and the food names are saved with the meal.
  const F = window.SugarFoods;
  const cc = { items: [], autoText: '', manage: false };
  const SERV = [{ key: '0.5', label: '½' }, { key: '1', label: '1' }, { key: '1.5', label: '1½' }, { key: '2', label: '2' }];
  const servPick = buildPick($('cc-serv-chips'), SERV, true, k => { if (k) $('cc-serv').value = k; });
  const fmtG = n => (Math.round(n * 10) / 10) + ' g';
  const fmtServ = n => ({ 0.5: '½', 1.5: '1½', 2.5: '2½' })[n] || String(n);
  /** "12.5" / "12,5" → 12.5 (or NaN) */
  const dec = v => parseFloat(String(v).replace(',', '.'));

  function ccMsg(msg, isErr) {
    $('cc-msg').textContent = msg || '';
    $('cc-msg').classList.toggle('error', !!isErr);
  }

  function ccRenderFoods() {
    const box = $('cc-foods');
    box.innerHTML = '';
    const foods = F.all();
    $('cc-foods-wrap').hidden = !foods.length;
    if (!foods.length) { cc.manage = false; }
    $('cc-manage').textContent = cc.manage ? 'Done' : 'Edit';
    $('cc-manage').setAttribute('aria-pressed', String(cc.manage));
    foods.forEach(f => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip chip-sm' + (cc.manage ? ' chip-del' : '');
      b.textContent = (cc.manage ? '✕ ' : '') + f.name + ' · ' + fmtG(f.carbs);
      b.setAttribute('aria-label', cc.manage ? 'Remove ' + f.name + ' from My foods' : 'Add ' + f.name + ', ' + fmtG(f.carbs) + ' carbs per serving');
      b.addEventListener('click', () => {
        if (cc.manage) { F.remove(f.name); ccRenderFoods(); return; }
        // Same food again: one more serving
        const have = cc.items.find(i => !i.base && i.name.toLowerCase() === f.name.toLowerCase() && i.carbs === f.carbs);
        if (have) have.servings = F.r1(have.servings + 1);
        else cc.items.push({ name: f.name, carbs: f.carbs, fiber: f.fiber || 0, servings: 1 });
        F.touch(f.name);
        ccRender();
      });
      box.appendChild(b);
    });
  }

  function ccTotal() {
    const net = $('cc-net').checked;
    return cc.items.reduce((s, i) => s + F.itemCarbs(i, net), 0);
  }

  function ccRender() {
    const net = $('cc-net').checked;
    const list = $('cc-items');
    list.innerHTML = '';
    cc.items.forEach((it, idx) => {
      const li = document.createElement('li');
      li.className = 'cc-item';
      const name = document.createElement('div');
      name.className = 'cc-item-name';
      const fib = net && it.fiber ? ' − ' + fmtG(it.fiber) + ' fiber' : '';
      name.innerHTML = '';
      const strong = document.createElement('strong');
      strong.textContent = it.name || 'Food';
      const sub = document.createElement('span');
      sub.textContent = it.base ? 'Already in the Carbs box' : fmtServ(it.servings) + ' × ' + fmtG(it.carbs) + fib;
      name.append(strong, sub);
      li.appendChild(name);

      if (!it.base) {
        const step = (d, label, txt) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'cc-step';
          b.textContent = txt;
          b.setAttribute('aria-label', label + ' ' + (it.name || 'food'));
          b.addEventListener('click', () => {
            const n = F.r1(it.servings + d);
            if (n <= 0) cc.items.splice(idx, 1); else it.servings = n;
            ccRender();
          });
          return b;
        };
        li.append(step(-0.5, 'Half a serving less of', '−'), step(0.5, 'Half a serving more of', '+'));
      }
      const g = document.createElement('span');
      g.className = 'cc-item-g';
      g.textContent = fmtG(F.itemCarbs(it, net));
      li.appendChild(g);
      const x = document.createElement('button');
      x.type = 'button';
      x.className = 'cc-step cc-x';
      x.textContent = '✕';
      x.setAttribute('aria-label', 'Remove ' + (it.name || 'food') + ' from this meal');
      x.addEventListener('click', () => { cc.items.splice(idx, 1); ccRender(); });
      li.appendChild(x);
      list.appendChild(li);
    });

    const total = ccTotal();
    $('cc-total').textContent = fmtG(total);
    // Write the total into the Carbs box (whole grams, like the rest of the app)
    if (cc.items.length) { $('ev-carbs').value = Math.round(total) || ''; cc.wrote = true; }
    else if (cc.wrote) { $('ev-carbs').value = ''; cc.wrote = false; }
    // Fill "What did you eat?" with the food names, unless the user wrote their own
    const names = cc.items.filter(i => !i.base && i.name).map(i => i.name).join(', ').slice(0, 200);
    const t = $('ev-text-meal');
    if (!t.value.trim() || t.value === cc.autoText) { t.value = names; cc.autoText = names; }
  }

  function ccReset() {
    cc.items = [];
    cc.autoText = '';
    cc.manage = false;
    cc.wrote = false;
    $('cc').hidden = true;
    $('cc-toggle').setAttribute('aria-expanded', 'false');
    $('cc-toggle').textContent = 'Count carbs for me';
    ccClearForm();
    $('cc-net').checked = F.getNet();
    $('cc-fiber-wrap').hidden = !$('cc-net').checked;
    ccMsg('');
  }
  function ccClearForm() {
    $('cc-name').value = '';
    $('cc-per').value = '';
    $('cc-fiber').value = '';
    $('cc-serv').value = '1';
    servPick.set('1');
  }

  $('cc-toggle').addEventListener('click', () => {
    const open = $('cc').hidden;
    $('cc').hidden = !open;
    $('cc-toggle').setAttribute('aria-expanded', String(open));
    $('cc-toggle').textContent = open ? 'Hide carb counter' : 'Count carbs for me';
    if (open) {
      // Keep a number already typed in the Carbs box as the first line
      const already = Number($('ev-carbs').value || 0);
      if (already && !cc.items.length) cc.items.push({ name: 'Carbs entered', carbs: already, servings: 1, base: true });
      ccRenderFoods();
      ccRender();
      setTimeout(() => $('cc-name').focus({ preventScroll: true }), 30);
      $('cc').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  });

  ['cc-name', 'cc-per', 'cc-fiber', 'cc-serv'].forEach(id => $(id).addEventListener('input', () => { if ($('cc-msg').classList.contains('error')) ccMsg(''); }));
  ['cc-per', 'cc-fiber', 'cc-serv'].forEach(id => $(id).addEventListener('input', () => {
    const c = $(id).value.replace(',', '.').replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1');
    if (c !== $(id).value) $(id).value = c;
    if (id === 'cc-serv') servPick.set(SERV.some(s => s.key === c) ? c : '');
  }));

  $('cc-net').addEventListener('change', () => {
    F.setNet($('cc-net').checked);
    $('cc-fiber-wrap').hidden = !$('cc-net').checked;
    ccRender();
  });

  $('cc-manage').addEventListener('click', () => { cc.manage = !cc.manage; ccRenderFoods(); });

  $('cc-add').addEventListener('click', () => {
    const name = $('cc-name').value.trim();
    const per = dec($('cc-per').value);
    const serv = $('cc-serv').value === '' ? 1 : dec($('cc-serv').value);
    const fiber = $('cc-fiber').value === '' ? 0 : dec($('cc-fiber').value);
    if (!(per >= 0) || $('cc-per').value === '') { ccMsg('Enter the carbs per serving (from the label)', true); $('cc-per').focus(); return; }
    if (per > 300) { ccMsg('Carbs per serving should be 300 g or less', true); return; }
    if (!(serv > 0) || serv > 20) { ccMsg('Servings should be between 0.1 and 20', true); $('cc-serv').focus(); return; }
    if (!(fiber >= 0) || fiber > per) { ccMsg('Fiber can\'t be more than the carbs', true); $('cc-fiber').focus(); return; }
    const item = { name, carbs: F.r1(per), fiber: F.r1(fiber), servings: F.r1(serv) };
    if (ccTotal() + F.itemCarbs(item, $('cc-net').checked) > 400) { ccMsg('That would make the meal more than 400 g', true); return; }
    cc.items.push(item);
    if (name && $('cc-remember').checked) F.save({ name, carbs: item.carbs, fiber: item.fiber });
    ccClearForm();
    ccMsg('Added ' + (name || 'food') + ': ' + fmtG(F.itemCarbs(item, $('cc-net').checked)));
    ccRenderFoods();
    ccRender();
    $('cc-name').focus({ preventScroll: true });
  });
  // Enter in the food fields adds the food instead of saving the meal
  ['cc-name', 'cc-per', 'cc-serv', 'cc-fiber'].forEach(id => $(id).addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); $('cc-add').click(); }
  }));

  function evError(msg) { $('ev-msg').textContent = msg; $('ev-msg').classList.add('error'); }

  $('ev-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const date = fromLocalInput($('ev-when').value);
    if (!date) { evError('Pick a date and time'); return; }
    if (ev.editing && $('ev-when').value === toLocalInput(new Date(ev.editing.id))) date.setTime(ev.editing.id);
    if (date.getTime() > Date.now() + 60000) { evError('That time is in the future'); return; }
    let rec;
    if (ev.kind === 'meal') {
      const carbs = Number($('ev-carbs').value || 0);
      if (carbs > 400) { evError('Carbs should be 400 g or less'); return; }
      rec = { kind: 'meal', type: mealPick.get() || 'snack', text: $('ev-text-meal').value, carbs };
    } else {
      const minutes = Number(minPick.get() || $('ev-min-custom').value || 0);
      if (minutes > 600) { evError('Minutes should be 600 or less'); return; }
      rec = { kind: 'activity', type: actPick.get() || 'other', text: $('ev-text-act').value, minutes };
    }
    const wasEditing = !!ev.editing;
    if (wasEditing) await E.update(ev.editing.id, rec, date);
    else await E.add(rec, date);
    const thenMain = ev.thenMain;
    closeEventSheet();
    toast((rec.kind === 'meal' ? 'Meal' : 'Activity') + (wasEditing ? ' updated' : ' saved') + ': ' + E.summary(rec), 2600);
    updateCount();
    if (thenMain) show('main');
    if (!screens.history.hidden) renderHistory();
  });

  $('ev-cancel').addEventListener('click', closeEventSheet);
  $('ev-sheet').addEventListener('click', e => { if (e.target === $('ev-sheet')) closeEventSheet(); });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !$('ev-sheet').hidden && $('confirm').hidden) closeEventSheet();
  });

  $('ev-delete').addEventListener('click', async () => {
    const e = ev.editing;
    if (!e) return;
    const ok = await askConfirm('Delete this ' + (e.kind === 'meal' ? 'meal' : 'activity') + '?',
      E.summary(e) + (e.text ? ' (' + e.text + ')' : '') + ' on ' + whenText(new Date(e.id)) + '. This can\'t be undone.');
    if (!ok) return;
    await E.remove(e.id);
    closeEventSheet();
    toast('Entry deleted');
    updateCount();
    renderHistory();
  });

  $('btn-add-meal').addEventListener('click', () => openEventSheet({ kind: 'meal' }));
  $('btn-add-act').addEventListener('click', () => openEventSheet({ kind: 'activity' }));

  // ---------- History ----------
  let range = 'last5';      // 'last5' | 'today' | 7 | 30 | 60 | 90 | 'record' (everything)
  let win = null;
  let rangeReadings = [];
  let rangeStats = null;
  let rangeEvents = [];
  let rangePatterns = null;
  let allEvents = [];
  let rangeCgm = [];        // CGM points in the chart's time window (chart only, never in stats or reports)
  let cgmCount = 0;
  let chartTimer;
  const cgmOn = () => S.get().cgm === true;
  const zoomOn = () => S.get().zoom === true;   // "Zoom" switch: fit the y axis to the data

  const parseRange = v => (v === 'last5' || v === 'today' || v === 'record') ? v : Number(v);

  function renderList(items) {   // newest first
    const list = $('recent-list');
    list.innerHTML = '';
    if (!items.length) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = range === 'last5' ? 'No readings yet. Log one from the main screen, or import a CSV backup below.'
        : range === 'today' ? 'No readings today yet'
        : range === 'record' ? 'No readings yet. Log one from the main screen, or import a CSV backup below.'
        : 'No readings in the last ' + range + ' days';
      list.appendChild(li);
      return;
    }
    const EDIT_ICON = '<svg viewBox="0 0 24 24" width="18" height="18"><path d="M4 20h4l10.5-10.5a2.1 2.1 0 0 0-4-4L4 16v4Z M13.5 6.5l4 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>';
    items.forEach(r => {
      const d = new Date(r.id);
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'row-btn';
      if (r.kind) {   // a meal or activity
        btn.classList.add('ev-row');
        const ic = document.createElement('span');
        ic.className = 'ev-ic ' + (r.kind === 'meal' ? 'meal' : 'act');
        ic.setAttribute('aria-hidden', 'true');
        ic.textContent = r.kind === 'meal' ? 'M' : 'A';
        const main = document.createElement('span');
        main.className = 'ev-main';
        const title = document.createElement('span');
        title.className = 'ev-title';
        title.textContent = E.summary(r);
        main.appendChild(title);
        if (r.text) {
          const tx = document.createElement('span');
          tx.className = 'ev-text';
          tx.textContent = r.text;
          main.appendChild(tx);
        }
        const when = document.createElement('span');
        when.className = 'ev-when';
        when.textContent = whenText(d);
        main.appendChild(when);
        const chev = document.createElement('span');
        chev.className = 'chev';
        chev.setAttribute('aria-hidden', 'true');
        chev.innerHTML = EDIT_ICON;
        btn.setAttribute('aria-label', 'Edit ' + E.summary(r) + (r.text ? ', ' + r.text : '') + ', ' + when.textContent);
        btn.append(ic, main, chev);
        btn.addEventListener('click', () => openEventSheet({ edit: r }));
        li.appendChild(btn);
        list.appendChild(li);
        return;
      }
      const val = document.createElement('span');
      val.className = 'val' + (U.isOut(r.value) ? ' out' : '');
      val.textContent = U.show(r.value) + ' ';
      const unit = document.createElement('small');
      unit.textContent = U.label();
      val.appendChild(unit);
      const meta = document.createElement('span');
      meta.className = 'meta';
      const when = document.createElement('span');
      when.className = 'when';
      when.textContent = whenText(d);
      meta.appendChild(when);
      if (r.tag) {
        const tg = document.createElement('span');
        tg.className = 'tag';
        tg.textContent = H.tagLabel(r.tag);
        meta.appendChild(tg);
      }
      const chev = document.createElement('span');
      chev.className = 'chev';
      chev.setAttribute('aria-hidden', 'true');
      chev.innerHTML = EDIT_ICON;
      btn.setAttribute('aria-label', 'Edit reading ' + U.show(r.value) + ' ' + U.label() + ', ' + when.textContent + (r.tag ? ', ' + H.tagLabel(r.tag) : ''));
      btn.append(val, meta, chev);
      btn.addEventListener('click', () => openEditor(r));
      li.appendChild(btn);
      list.appendChild(li);
    });
  }

  function setText(id, t) { $(id).textContent = t; }

  function renderStats(st) {
    setText('st-count', st.n);
    setText('st-avg', st.n ? U.show(st.mean) : '–');
    setText('st-min', st.n ? U.show(st.min.value) : '–');
    setText('st-max', st.n ? U.show(st.max.value) : '–');
    const sub = range === 'today' ? fmtTime : range === 'record' ? fmtShortYear : fmtShort;
    setText('st-min-d', st.n ? sub.format(new Date(st.min.id)) : '');
    setText('st-max-d', st.n ? sub.format(new Date(st.max.id)) : '');
    setText('st-sd', st.sd == null ? '–' : (U.isMmol() ? (st.sd / 18).toFixed(1) : Math.round(st.sd)));
    setText('st-tir', st.n ? Math.round(st.pctInRange) + '%' : '–');
    setText('st-range', U.rangeText());
  }

  function patternRows(box, groups) {
    box.innerHTML = '';
    // Each row: a track with the target band shaded and a dot at the average.
    const sMin = 40, sMax = Math.max(250, U.hi() + 40, ...groups.map(g => (g.mean || 0) + 20));
    const pos = mg => ((Math.min(Math.max(mg, sMin), sMax) - sMin) / (sMax - sMin)) * 100;
    groups.forEach(g => {
      const row = document.createElement('div');
      row.className = 'pat-row';
      const name = document.createElement('div');
      name.className = 'pat-name';
      name.textContent = g.label;
      if (g.hint) {
        const hnt = document.createElement('small');
        hnt.textContent = g.hint;
        name.appendChild(hnt);
      }
      const track = document.createElement('div');
      track.className = 'pat-track';
      const band = document.createElement('span');
      band.className = 'pat-band';
      band.style.left = pos(U.lo()) + '%';
      band.style.width = (pos(U.hi()) - pos(U.lo())) + '%';
      track.appendChild(band);
      if (g.n) {
        const dot = document.createElement('span');
        dot.className = 'pat-dot' + (U.isOut(g.mean) ? ' out' : '');
        dot.style.left = pos(g.mean) + '%';
        track.appendChild(dot);
      }
      const val = document.createElement('div');
      val.className = 'pat-val' + (g.n && U.isOut(g.mean) ? ' out' : '');
      val.textContent = g.n ? U.show(g.mean) : '–';
      const n = document.createElement('small');
      n.textContent = g.n ? g.n + (g.n === 1 ? ' reading' : ' readings') : 'none';
      val.appendChild(n);
      row.append(name, track, val);
      box.appendChild(row);
    });
  }

  function renderPatterns(readings, events) {
    const p = H.patterns(readings, events);
    patternRows($('pat-time'), p.byTime);
    $('pat-tag-wrap').hidden = !p.anyTags;
    if (p.anyTags) patternRows($('pat-tag'), p.byTag);
    $('pat-ev-wrap').hidden = !p.anyEvents;
    if (p.anyEvents) patternRows($('pat-ev'), p.byEvent);
    return p;
  }

  function renderBackupNote(all) {
    const note = $('backup-note');
    if (!all.length) { note.hidden = true; return; }
    const last = SugarBackup.last();
    const now = Date.now();
    let text = '';
    if (last && now - last > 30 * DAY) {
      text = 'Last backup: ' + Math.floor((now - last) / DAY) + ' days ago.';
    } else if (!last && now - all[0].id > 14 * DAY) {
      text = 'Your readings aren\'t backed up yet.';
    }
    note.hidden = !text;
    $('backup-text').textContent = text;
  }

  function drawChart() {
    if (range === 'last5' || !win || screens.history.hidden) return;
    const cp = H.draw($('chart'), rangeReadings, win, allEvents, cgmOn() ? rangeCgm : [], zoomOn());
    // Legend: Carbs entry when bars are drawn; Meal badge only for meals still shown as badges
    document.querySelectorAll('.legend-carb').forEach(x => { x.hidden = !cp; });
    if (cp) $('legend-carb-text').textContent = 'Carbs, g per ' + cp.unit + ' (' + (cp.custom ? 'scale ' : 'up to ') + cp.max + ')';
    const inView = rangeEvents.filter(e => !(cp && e.kind === 'meal' && e.carbs > 0));
    document.querySelectorAll('.legend-ev').forEach((x, i) => {
      x.hidden = !inView.some(e => i === 0 ? e.kind === 'meal' : e.kind === 'activity');
    });
  }

  const fmtDayOnly = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
  async function renderCgmStatus() {
    const sum = await CGM.summary();
    cgmCount = sum.n || 0;
    $('cgm-status').textContent = cgmCount
      ? cgmCount.toLocaleString() + ' CGM readings from ' + sum.sources.join(' and ') + ', ' +
        fmtDayOnly.format(new Date(sum.first)) + ' to ' + fmtDayOnly.format(new Date(sum.last))
      : 'No CGM data yet.';
    $('btn-cgm-clear').hidden = !cgmCount;
    $('cgm-toggle-wrap').hidden = !cgmCount;
    $('cgm-toggle').checked = cgmOn();
    $('zoom-toggle').checked = zoomOn();
  }

  async function renderHistory() {
    document.querySelectorAll('#screen-history .seg-btn').forEach(b => {
      b.setAttribute('aria-selected', String(parseRange(b.dataset.range) === range));
    });
    const all = await SugarDB.all();
    allEvents = await E.all();
    renderBackupNote(all);
    await renderCgmStatus();
    if (range === 'last5') {
      $('range-view').hidden = true;
      $('range-caption').textContent = all.length ? 'Your most recent readings' : '';
      $('list-title').textContent = 'Last 5 readings';
      $('list-hint').textContent = 'Tap a reading to edit or delete it.';
      renderList(all.slice(-5).reverse());
      return;
    }
    // "All readings" starts at the first reading, meal or activity (CGM doesn't count)
    const firstT = Math.min(all.length ? all[0].id : Infinity, ...allEvents.map(e => e.id));
    win = H.windowFor(range, undefined, isFinite(firstT) ? firstT : undefined);
    rangeReadings = H.inWindow(all, win);
    rangeEvents = H.inWindow(allEvents, win);
    rangeCgm = (cgmCount && cgmOn()) ? await CGM.range(win.axisStart, win.axisEnd) : [];
    rangeStats = H.stats(rangeReadings);          // logged readings only: CGM never counts
    $('range-caption').textContent = range === 'today'
      ? 'Today, ' + fmtShort.format(new Date())
      : range === 'record'
        ? (rangeReadings.length || rangeEvents.length
            ? 'Everything since ' + fmtShortYear.format(new Date(win.start)) + ' (' + Math.max(1, Math.round((Date.now() - win.start) / DAY)) + ' days)'
            : 'No readings yet')
        : fmtShort.format(new Date(win.start)) + ' to today';
    $('range-view').hidden = false;
    $('list-title').textContent = rangeEvents.length ? 'Readings, meals & activity, newest first' : 'All readings, newest first';
    $('list-hint').textContent = rangeEvents.length ? 'Tap anything to edit or delete it.' : 'Tap a reading to edit or delete it.';
    const srcs = new Set(rangeCgm.map(p => p.src));
    document.querySelectorAll('.legend-cgm').forEach(x => { x.hidden = !srcs.has(x.dataset.src); });
    renderStats(rangeStats);
    rangePatterns = renderPatterns(rangeReadings, allEvents);
    renderList(rangeReadings.concat(rangeEvents).sort((a, b) => b.id - a.id));
    drawChart();
  }

  document.querySelectorAll('#screen-history .seg-btn').forEach(b => {
    b.addEventListener('click', () => { range = parseRange(b.dataset.range); renderHistory(); });
  });

  $('btn-history').addEventListener('click', async () => {
    show('history');
    await renderHistory();
  });

  $('btn-back').addEventListener('click', () => show('main'));

  window.addEventListener('resize', () => { clearTimeout(chartTimer); chartTimer = setTimeout(drawChart, 150); });

  // ---------- Tap a chart dot ----------
  $('chart').addEventListener('click', (e) => {
    const el = $('chart');
    const tip = el.querySelector('.c-tip');
    const sel = el.querySelector('.c-sel');
    const pts = el._pts || [];
    if (!tip || !pts.length) return;
    const box = el.getBoundingClientRect();
    const x = e.clientX - box.left, y = e.clientY - box.top;
    let best = null, bestD = Infinity;
    for (const p of pts) {
      const d = Math.hypot(p.x - x, (p.y - y) * 0.6);
      if (d < bestD) { bestD = d; best = p; }
    }
    if (!best || bestD > 34) { tip.hidden = true; sel.setAttribute('cx', -20); return; }
    tip.innerHTML = '';
    const line = (tag, text) => { const n = document.createElement(tag); n.textContent = text; tip.appendChild(n); };
    if (best.day) {  // a day's carb total
      const d = best.day;
      line('strong', d.g + ' g carbs');
      line('span', d.n + (d.n === 1 ? ' meal' : ' meals') + ' with carbs');
      line('span', fmtShort.format(new Date(d.t)));
    } else if (best.ev) {   // meal or activity marker
      const e = best.ev;
      line('strong', E.summary(e));
      if (e.text) line('span', e.text);
      line('span', whenText(new Date(e.id)));
    } else {
      const r = best.r;
      line('strong', U.show(r.value) + ' ' + U.label());
      line('span', whenText(new Date(r.id)));
      if (r.tag) line('span', H.tagLabel(r.tag));
    }
    tip.hidden = false;
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    const left = Math.min(Math.max(best.x - tw / 2, 4), el.clientWidth - tw - 4);
    let top = best.y < 60 ? best.y + 14 : best.y - th - 12;   // badges at the top: tip below
    if (top < 0) top = best.y + 14;
    tip.style.left = left + 'px';
    tip.style.top = top + 'px';
    sel.setAttribute('cx', best.x);
    sel.setAttribute('cy', best.y);
  });

  // ---------- Export / backup ----------
  async function deliverFile(f, isBackup) {
    const how = await SugarExport.deliver(f);
    if (how === 'downloaded') toast('Saved to your Downloads folder: ' + f.name, 4000);
    if (isBackup && how !== 'cancelled') { SugarBackup.mark(); renderHistory(); }
    return how;
  }

  async function doExport(kind, btn) {
    if (!rangeReadings.length && !rangeEvents.length && !(kind === 'pdf' && cgmOn() && rangeCgm.length)) { toast('Nothing in this range to export'); return; }
    let f;
    try {
      f = kind === 'csv'
        ? SugarExport.buildCSV(rangeReadings, win, rangeEvents)
        : SugarExport.buildPDF(rangeReadings, win, rangeStats, rangePatterns || H.patterns(rangeReadings, allEvents), rangeEvents,
            cgmOn() ? rangeCgm : [],   // CGM trace on the PDF chart only when "Show CGM" is on
           zoomOn());                 // PDF chart follows the Zoom switch too
    } catch (e) {
      toast(kind === 'pdf' ? 'PDF tool is still loading, try again in a moment' : 'Could not build the file');
      return;
    }
    btn.disabled = true;
    try { await deliverFile(f, false); } finally { btn.disabled = false; }
  }
  $('btn-csv').addEventListener('click', e => doExport('csv', e.currentTarget));
  $('btn-pdf').addEventListener('click', e => doExport('pdf', e.currentTarget));

  async function backupAll(btn) {
    const all = await SugarDB.all();
    const evs = await E.all();
    if (!all.length && !evs.length) { toast('There is nothing to back up yet'); return; }
    const f = SugarExport.buildCSV(all, H.windowFor('all'), evs);
    if (btn) btn.disabled = true;
    try { await deliverFile(f, true); } finally { if (btn) btn.disabled = false; }
  }
  $('btn-backup-all').addEventListener('click', e => backupAll(e.currentTarget));
  $('btn-backup-now').addEventListener('click', e => backupAll(e.currentTarget));

  // ---------- Edit a reading ----------
  let editing = null;

  function openEditor(r) {
    editing = r;
    const ev = $('edit-value');
    ev.value = U.show(r.value);
    ev.inputMode = U.isMmol() ? 'decimal' : 'numeric';
    $('edit-when').max = toLocalInput(new Date());
    $('edit-when').value = toLocalInput(new Date(r.id));
    editTags.set(r.tag || '');
    $('edit-msg').textContent = '';
    $('edit-msg').classList.remove('error');
    $('editor').hidden = false;
    ev.focus();
    ev.select();
  }
  function closeEditor() {
    $('editor').hidden = true;
    editing = null;
  }

  $('edit-value').addEventListener('input', () => {
    const ev = $('edit-value');
    const c = U.clean(ev.value);
    if (c !== ev.value) ev.value = c;
  });

  function editError(msg) {
    $('edit-msg').textContent = msg;
    $('edit-msg').classList.add('error');
  }

  $('edit-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!editing) return;
    const r = editing;
    const mg = U.parse($('edit-value').value);
    if (mg === null) { editError(U.isMmol() ? 'Enter a number from 1.0 to 55.5' : 'Enter 2 or 3 digits (10 to 999)'); return; }
    let date;
    if ($('edit-when').value === toLocalInput(new Date(r.id))) date = new Date(r.id);   // time unchanged: keep seconds
    else date = fromLocalInput($('edit-when').value);
    if (!date) { editError('Pick a date and time'); return; }
    if (date.getTime() > Date.now() + 60000) { editError('That time is in the future'); return; }
    if (mg !== r.value && U.isUnusual(mg)) {
      const ok = await askConfirm('Is ' + U.show(mg) + ' ' + U.label() + ' right?',
        'That reading is unusually ' + (mg < 40 ? 'low' : 'high') + '. Check for a typo.', 'Yes, save it', { cancelLabel: 'Fix it', danger: false });
      if (!ok) return;
    }
    // keep ids unique if another reading has exactly this time
    if (date.getTime() !== r.id) {
      const ids = new Set((await SugarDB.all()).map(x => x.id));
      let t = date.getTime();
      while (ids.has(t)) t++;
      date = new Date(t);
    }
    await SugarDB.update(r.id, mg, date, editTags.get());
    closeEditor();
    toast('Reading updated');
    updateCount();
    renderHistory();
  });

  $('edit-cancel').addEventListener('click', closeEditor);
  $('editor').addEventListener('click', e => { if (e.target === $('editor')) closeEditor(); });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !$('editor').hidden && $('confirm').hidden) closeEditor();
  });

  $('edit-delete').addEventListener('click', async () => {
    if (!editing) return;
    const r = editing;
    const ok = await askConfirm('Delete this reading?', U.show(r.value) + ' ' + U.label() + ' on ' + whenText(new Date(r.id)) + '. This can\'t be undone.');
    if (!ok) return;
    await SugarDB.remove(r.id);
    closeEditor();
    toast('Reading deleted');
    updateCount();
    renderHistory();
  });

  $('btn-delete-all').addEventListener('click', async () => {
    const n = await SugarDB.count();
    const m = await E.count();
    const c = await CGM.count();
    if (!n && !m && !c) { toast('There is nothing to delete'); return; }
    const parts = [];
    if (n) parts.push(n === 1 ? '1 reading' : n + ' readings');
    if (m) parts.push(m === 1 ? '1 meal or activity' : m + ' meals & activities');
    if (c) parts.push('all CGM data');
    const ok = await askConfirm('Delete ' + (parts.length > 2 ? parts.slice(0, -1).join(', ') + ' and ' + parts.slice(-1) : parts.join(' and ')) + '?',
      'Everything on this device will be erased. This can\'t be undone. To keep a copy, tap "Back up everything" first.', 'Delete all');
    if (!ok) return;
    for (const r of await SugarDB.all()) await SugarDB.remove(r.id);
    for (const e of await E.all()) await E.remove(e.id);
    await CGM.clear();
    toast('All data deleted');
    updateCount();
    renderHistory();
  });

  // ---------- Import CSV ----------
  $('btn-import').addEventListener('click', () => $('import-file').click());

  $('import-file').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (/\.(xlsx|xls|numbers|pdf)$/i.test(file.name)) {
      toast('Please choose a .csv file (Export CSV makes one)', 4000);
      return;
    }
    let text;
    try { text = await file.text(); } catch (err) { toast('Could not read that file', 3500); return; }
    if (looksLikeCgm(text)) {            // a Dexcom/Lingo file: CGM data, never logged readings
      await importCgmText(text);
      return;
    }
    const parsed = SugarImport.parse(text);
    if (!parsed.readings.length && !parsed.events.length) { toast('No readings found in that file', 3500); return; }
    const fresh = SugarImport.newOnly(parsed.readings, await SugarDB.all());
    const freshEv = SugarImport.newEventsOnly(parsed.events, await E.all());
    const dupes = (parsed.readings.length - fresh.length) + (parsed.events.length - freshEv.length);
    if (fresh.length) await SugarDB.addMany(fresh);
    if (freshEv.length) await E.addMany(freshEv);
    const got = [];
    if (fresh.length) got.push(fresh.length + (fresh.length === 1 ? ' reading' : ' readings'));
    if (freshEv.length) got.push(freshEv.length + (freshEv.length === 1 ? ' meal/activity' : ' meals & activities'));
    let msg = got.length ? 'Imported ' + got.join(' and ') : 'Nothing new to import';
    if (dupes) msg += ' · ' + dupes + ' already in the app';
    if (parsed.bad) msg += ' · ' + parsed.bad + (parsed.bad === 1 ? ' row' : ' rows') + ' skipped';
    toast(msg, 5000);
    updateCount();
    if ((fresh.length || freshEv.length) && range === 'last5') range = 90;
    renderHistory();
  });

  // ---------- Zoom: fit the chart's y axis to the readings ----------
  $('zoom-toggle').addEventListener('change', () => {
    S.set({ zoom: $('zoom-toggle').checked });
    renderHistory();
  });

  // ---------- CGM (Dexcom / Lingo) — chart only ----------
  $('cgm-toggle').addEventListener('change', () => {
    S.set({ cgm: $('cgm-toggle').checked });
    renderHistory();
  });

  $('btn-cgm-import').addEventListener('click', () => $('cgm-file').click());

  $('cgm-file').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (/\.(xlsx|xls|numbers|pdf|zip)$/i.test(file.name)) { toast('Please choose the .csv file from Dexcom Clarity or Lingo', 4500); return; }
    let text;
    try { text = await file.text(); } catch (err) { toast('Could not read that file', 3500); return; }
    await importCgmText(text);
  });

  async function importCgmText(text) {
    let parsed;
    try {
      parsed = CGM.parse(text);
    } catch (err) {
      toast(err && err.message ? err.message : 'Could not read that file', 4500);
      return;
    }
    const btn = $('btn-cgm-import');
    btn.disabled = true;
    try {
      const added = await CGM.addMany(parsed.points);
      const name = CGM.SOURCES[parsed.src];
      const ids = parsed.points.map(p => p.id);
      const span = fmtDayOnly.format(new Date(Math.min(...ids))) + ' to ' + fmtDayOnly.format(new Date(Math.max(...ids)));
      toast(added
        ? 'Imported ' + added.toLocaleString() + ' CGM readings from ' + name + ' (' + span + ')'
        : 'Those ' + name + ' readings are already in the app', 5000);
      if (added) {
        S.set({ cgm: true });                    // show what was just imported
        if (range === 'last5') range = 7;
        const newest = Math.max(...ids);
        if (Date.now() - newest > 7 * DAY && range !== 90) range = 90;
      }
      renderHistory();
    } finally {
      btn.disabled = false;
    }
  }

  /** A Dexcom Clarity or Lingo export (checked from its first line). */
  const looksLikeCgm = text => {
    const first = text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/)[0].toLowerCase();
    return (first.includes('event type') && first.includes('glucose value')) || first.includes('time of glucose reading');
  };

  $('btn-cgm-clear').addEventListener('click', async () => {
    const ok = await askConfirm('Remove all CGM data?',
      'The ' + cgmCount.toLocaleString() + ' imported CGM readings will be removed from this device. Your logged readings, meals and activity are not affected, and you can import the files again any time.',
      'Remove');
    if (!ok) return;
    await CGM.clear();
    toast('CGM data removed');
    renderHistory();
  });

  // ---------- Settings ----------
  function renderSettings() {
    const unit = S.get().unit;
    document.querySelectorAll('[data-set-unit]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.setUnit === unit)));
    $('set-lo').value = U.show(U.lo());
    $('set-hi').value = U.show(U.hi());
    $('set-lo').inputMode = $('set-hi').inputMode = U.isMmol() ? 'decimal' : 'numeric';
    $('range-msg').textContent = '';
    $('range-msg').classList.remove('error');
    renderCarbSettings(false);
  }

  // ---------- Settings: carbs on the chart ----------
  const CARB_VIEW_NAMES = { standard: 'Standard', combined: 'Day total with meals', strip: 'Separate strip', off: 'Off' };
  let carbPending = null;   // 'custom' while the user is editing numbers they haven't saved yet

  async function renderCarbSettings(keepFields) {
    const st = S.get();
    const view = st.carbView || 'standard';
    const scale = carbPending || st.carbScale || 'auto';
    document.querySelectorAll('[data-carb-view]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.carbView === view)));
    document.querySelectorAll('[data-carb-scale]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.carbScale === scale)));
    $('carb-scale-box').hidden = view === 'off';
    $('carb-scale-custom').hidden = scale !== 'custom';
    $('carb-scale-help').textContent = scale === 'custom'
      ? 'Fixed top numbers keep the bars the same size from week to week, so they are easy to compare. Bars over the top get a small ▲.'
      : 'Auto fits the biggest meal or day in view, so the tallest bar nearly reaches the top of the carb scale.';
    if (!keepFields) {
      $('carb-msg').textContent = '';
      $('carb-msg').classList.remove('error');
    }
    // Suggest numbers from the user's own last 30 days
    const sug = H.carbSuggest(await E.all());
    $('btn-carb-use').hidden = !sug;
    $('btn-carb-use').dataset.meal = sug ? sug.meal : '';
    $('btn-carb-use').dataset.day = sug ? sug.day : '';
    $('carb-suggest').textContent = sug
      ? 'Suggested from your last 30 days (' + sug.n + ' meals with carbs): ' + sug.meal + ' g per meal, ' + sug.day + ' g per day.'
      : 'Log carbs with a few meals and Sugar Log will suggest numbers that fit them. Until then, 120 g per meal and 300 g per day is a good place to start.';
    if (!keepFields) {
      $('set-cmeal').value = st.carbMaxMeal || (sug ? sug.meal : 120);
      $('set-cday').value = st.carbMaxDay || (sug ? sug.day : 300);
    }
  }

  document.querySelectorAll('[data-carb-view]').forEach(b => b.addEventListener('click', () => {
    S.set({ carbView: b.dataset.carbView });
    renderCarbSettings(true);
    toast('Carbs on the chart: ' + CARB_VIEW_NAMES[b.dataset.carbView]);
  }));

  document.querySelectorAll('[data-carb-scale]').forEach(b => b.addEventListener('click', () => {
    if (b.dataset.carbScale === 'auto') {
      carbPending = null;
      S.set({ carbScale: 'auto' });
      renderCarbSettings(false);
      toast('Carb scale: Auto');
    } else {
      carbPending = S.get().carbScale === 'custom' ? null : 'custom';
      renderCarbSettings(false);
      if (carbPending) { $('carb-msg').textContent = 'Tap Save scale to use these numbers.'; $('carb-msg').classList.remove('error'); }
    }
  }));

  ['set-cmeal', 'set-cday'].forEach(id => $(id).addEventListener('input', () => {
    const c = $(id).value.replace(/\D/g, '').replace(/^0+/, '');
    if (c !== $(id).value) $(id).value = c;
  }));

  $('btn-carb-use').addEventListener('click', () => {
    $('set-cmeal').value = $('btn-carb-use').dataset.meal;
    $('set-cday').value = $('btn-carb-use').dataset.day;
    $('carb-msg').textContent = 'Tap Save scale to use these numbers.';
    $('carb-msg').classList.remove('error');
  });

  function carbError(msg) { $('carb-msg').textContent = msg; $('carb-msg').classList.add('error'); }

  $('btn-carb-save').addEventListener('click', () => {
    const meal = Number($('set-cmeal').value), day = Number($('set-cday').value);
    if (!(meal >= 20 && meal <= 400)) { carbError('Per meal should be between 20 and 400 g'); $('set-cmeal').focus(); return; }
    if (!(day >= 50 && day <= 1500)) { carbError('Per day should be between 50 and 1500 g'); $('set-cday').focus(); return; }
    if (day < meal) { carbError('Per day should be at least as big as per meal'); $('set-cday').focus(); return; }
    carbPending = null;
    S.set({ carbScale: 'custom', carbMaxMeal: meal, carbMaxDay: day });
    renderCarbSettings(false);
    toast('Carb scale saved: ' + meal + ' g per meal, ' + day + ' g per day');
  });

  $('btn-settings').addEventListener('click', () => { carbPending = null; renderSettings(); show('settings'); });
  $('btn-set-back').addEventListener('click', () => show('main'));
  $('btn-open-help').addEventListener('click', () => show('help'));
  $('btn-help-back').addEventListener('click', () => show('settings'));

  document.querySelectorAll('[data-set-unit]').forEach(b => {
    b.addEventListener('click', () => {
      S.set({ unit: b.dataset.setUnit });
      applyUnits();
      renderSettings();
      toast('Showing readings in ' + U.label());
    });
  });

  ['set-lo', 'set-hi'].forEach(id => $(id).addEventListener('input', () => {
    const c = U.clean($(id).value);
    if (c !== $(id).value) $(id).value = c;
  }));

  function rangeError(msg) { $('range-msg').textContent = msg; $('range-msg').classList.add('error'); }

  $('btn-range-save').addEventListener('click', () => {
    const lo = U.parse($('set-lo').value), hi = U.parse($('set-hi').value);
    if (lo === null || hi === null) { rangeError('Enter both numbers in ' + U.label()); return; }
    if (lo < 40 || lo > 200) { rangeError('Low should be between ' + U.show(40) + ' and ' + U.show(200) + ' ' + U.label()); return; }
    if (hi < 80 || hi > 400) { rangeError('High should be between ' + U.show(80) + ' and ' + U.show(400) + ' ' + U.label()); return; }
    if (hi - lo < 20) { rangeError('High must be above low (by at least ' + U.show(20) + ' ' + U.label() + ')'); return; }
    S.set({ lo, hi });
    applyUnits();
    renderSettings();
    toast('Target range saved: ' + U.rangeText() + ' ' + U.label());
  });

  $('btn-range-reset').addEventListener('click', () => {
    S.resetRange();
    applyUnits();
    renderSettings();
    toast('Target range reset to ' + U.rangeText() + ' ' + U.label());
  });

  // ---------- First launch ----------
  document.querySelectorAll('[data-unit]').forEach(b => {
    b.addEventListener('click', () => {
      S.set({ unit: b.dataset.unit });
      applyUnits();
      show('main');
    });
  });

  // ---------- Misc ----------
  async function updateCount() {
    const n = await SugarDB.count();
    const m = await E.count();
    let t;
    if (!n && !m) t = 'Readings stay on this device only.';
    else {
      t = n + (n === 1 ? ' reading' : ' readings');
      if (m) t += ', ' + m + (m === 1 ? ' meal/activity' : ' meals & activities');
      t += ' saved on this device';
    }
    $('saved-count').textContent = 'Sugar Log ' + APP_VERSION + ' · ' + t;
  }

  let toastTimer;
  function toast(msg, ms) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), ms || 2200);
  }

  // ---------- Offline support + "new version" prompt ----------
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    let reloading = false;
    let userAsked = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (userAsked && !reloading) { reloading = true; location.reload(); }
    });

    const offer = worker => {
      $('update-bar').hidden = false;
      $('btn-update').onclick = () => {
        userAsked = true;
        $('btn-update').disabled = true;
        worker.postMessage({ type: 'SKIP_WAITING' });
        setTimeout(() => { if (!reloading) location.reload(); }, 3000);
      };
    };

    window.addEventListener('load', () => {
      navigator.serviceWorker.register('service-worker.js').then(reg => {
        // A version that finished downloading before this page opened: this page
        // was already loaded fresh from the network, so switch over quietly.
        if (reg.waiting && navigator.serviceWorker.controller) reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        // A version found while the app is open: ask before reloading.
        reg.addEventListener('updatefound', () => {
          const w = reg.installing;
          if (!w) return;
          w.addEventListener('statechange', () => {
            if (w.state === 'installed' && navigator.serviceWorker.controller) offer(w);
          });
        });
        const check = () => reg.update().catch(() => {});
        document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
        setInterval(check, 30 * 60000);
      }).catch(() => {});
    });
  }

  // ---------- Start ----------
  (async function start() {
    applyUnits();
    updateCount();
    if (!S.hasUnit()) {
      // Existing users (who already have readings) keep mg/dL without being asked.
      const n = await SugarDB.count();
      if (n > 0) { S.set({ unit: 'mgdl' }); applyUnits(); show('main'); }
      else show('welcome');
    } else {
      show('main');
    }
  })();
})();
