/* app.js — Sugar Log screens and behaviour.
   Readings are stored in mg/dL; SugarUnits handles mg/dL ↔ mmol/L for display. */
(function () {
  'use strict';

  const APP_VERSION = 'v7.1';

  const $ = id => document.getElementById(id);
  const U = window.SugarUnits;
  const S = window.SugarSettings;
  const H = window.SugarHistory;
  const DAY = 86400000;

  const screens = {
    welcome: $('screen-welcome'),
    main: $('screen-main'),
    done: $('screen-done'),
    history: $('screen-history'),
    settings: $('screen-settings')
  };

  const input = $('reading');
  const btnLog = $('btn-log');
  const help = $('reading-help');

  // ---------- Formatting ----------
  const fmtDate = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  const fmtTime = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
  const fmtShort = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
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

  // ---------- History ----------
  let range = 'last5';      // 'last5' | 'today' | 7 | 30 | 60 | 90
  let win = null;
  let rangeReadings = [];
  let rangeStats = null;
  let chartTimer;

  const parseRange = v => (v === 'last5' || v === 'today') ? v : Number(v);

  function renderList(items) {   // newest first
    const list = $('recent-list');
    list.innerHTML = '';
    if (!items.length) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = range === 'last5' ? 'No readings yet. Log one from the main screen, or import a CSV backup below.'
        : range === 'today' ? 'No readings today yet'
        : 'No readings in the last ' + range + ' days';
      list.appendChild(li);
      return;
    }
    items.forEach(r => {
      const d = new Date(r.id);
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'row-btn';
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
      chev.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18"><path d="M4 20h4l10.5-10.5a2.1 2.1 0 0 0-4-4L4 16v4Z M13.5 6.5l4 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>';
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
    const sub = range === 'today' ? fmtTime : fmtShort;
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

  function renderPatterns(readings) {
    const p = H.patterns(readings);
    patternRows($('pat-time'), p.byTime);
    $('pat-tag-wrap').hidden = !p.anyTags;
    if (p.anyTags) patternRows($('pat-tag'), p.byTag);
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
    H.draw($('chart'), rangeReadings, win);
  }

  async function renderHistory() {
    document.querySelectorAll('#screen-history .seg-btn').forEach(b => {
      b.setAttribute('aria-selected', String(parseRange(b.dataset.range) === range));
    });
    const all = await SugarDB.all();
    renderBackupNote(all);
    if (range === 'last5') {
      $('range-view').hidden = true;
      $('range-caption').textContent = all.length ? 'Your most recent readings' : '';
      $('list-title').textContent = 'Last 5 readings';
      renderList(all.slice(-5).reverse());
      return;
    }
    win = H.windowFor(range);
    rangeReadings = H.inWindow(all, win);
    rangeStats = H.stats(rangeReadings);
    $('range-caption').textContent = range === 'today'
      ? 'Today, ' + fmtShort.format(new Date())
      : fmtShort.format(new Date(win.start)) + ' to today';
    $('range-view').hidden = false;
    $('list-title').textContent = 'All readings, newest first';
    renderStats(rangeStats);
    renderPatterns(rangeReadings);
    renderList(rangeReadings.slice().reverse());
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
    const r = best.r;
    tip.innerHTML = '';
    const v = document.createElement('strong');
    v.textContent = U.show(r.value) + ' ' + U.label();
    const w = document.createElement('span');
    w.textContent = whenText(new Date(r.id));
    tip.append(v, w);
    if (r.tag) {
      const t = document.createElement('span');
      t.textContent = H.tagLabel(r.tag);
      tip.appendChild(t);
    }
    tip.hidden = false;
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    const left = Math.min(Math.max(best.x - tw / 2, 4), el.clientWidth - tw - 4);
    let top = best.y - th - 12;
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
    if (!rangeReadings.length) { toast('No readings in this range to export'); return; }
    let f;
    try {
      f = kind === 'csv'
        ? SugarExport.buildCSV(rangeReadings, win)
        : SugarExport.buildPDF(rangeReadings, win, rangeStats, H.patterns(rangeReadings));
    } catch (e) {
      toast(kind === 'pdf' ? 'PDF tool is still loading, try again in a moment' : 'Could not build the file');
      return;
    }
    btn.disabled = true;
    try { await deliverFile(f, kind === 'csv' && range === 90); } finally { btn.disabled = false; }
  }
  $('btn-csv').addEventListener('click', e => doExport('csv', e.currentTarget));
  $('btn-pdf').addEventListener('click', e => doExport('pdf', e.currentTarget));

  async function backupAll(btn) {
    const all = await SugarDB.all();
    if (!all.length) { toast('There are no readings to back up yet'); return; }
    const f = SugarExport.buildCSV(all, H.windowFor('all'));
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
    if (!n) { toast('There are no readings to delete'); return; }
    const ok = await askConfirm(n === 1 ? 'Delete your only reading?' : 'Delete all ' + n + ' readings?',
      'Every reading on this device will be erased. This can\'t be undone. To keep a copy, tap "Back up all readings" first.', 'Delete all');
    if (!ok) return;
    const all = await SugarDB.all();
    for (const r of all) await SugarDB.remove(r.id);
    toast('All readings deleted');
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
    const parsed = SugarImport.parse(text);
    if (!parsed.readings.length) { toast('No readings found in that file', 3500); return; }
    const existing = await SugarDB.all();
    const fresh = SugarImport.newOnly(parsed.readings, existing);
    const dupes = parsed.readings.length - fresh.length;
    if (fresh.length) await SugarDB.addMany(fresh);
    let msg = fresh.length ? 'Imported ' + fresh.length + (fresh.length === 1 ? ' reading' : ' readings') : 'Nothing new to import';
    if (dupes) msg += ' · ' + dupes + ' already in the app';
    if (parsed.bad) msg += ' · ' + parsed.bad + (parsed.bad === 1 ? ' row' : ' rows') + ' skipped';
    toast(msg, 5000);
    updateCount();
    if (fresh.length && range === 'last5') range = 90;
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
  }

  $('btn-settings').addEventListener('click', () => { renderSettings(); show('settings'); });
  $('btn-set-back').addEventListener('click', () => show('main'));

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
    $('saved-count').textContent = 'Sugar Log ' + APP_VERSION + ' · ' + (n === 0
      ? 'Readings stay on this device only.'
      : n + (n === 1 ? ' reading' : ' readings') + ' saved on this device');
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
