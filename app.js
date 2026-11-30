/* app.js — Phase 1: Main screen + Log Completed screen.
   History is a simple placeholder until phase 2 (chart, stats, 30/60/90, export). */
(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const screens = {
    main: $('screen-main'),
    done: $('screen-done'),
    history: $('screen-history')
  };

  const input = $('reading');
  const btnLog = $('btn-log');
  const help = $('reading-help');
  const HELP_TEXT = 'Enter 2 or 3 digits, e.g. 98 or 145';
  const VALID = /^[1-9][0-9]{1,2}$/;   // 2–3 digits, no leading zero → 10 to 999 mg/dL

  let lastSaved = null;

  // ---------- Formatting ----------
  const fmtDate = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  const fmtTime = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
  const fmtShort = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });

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

  // ---------- Live clock ----------
  function tick() {
    const now = new Date();
    $('clock-date').textContent = fmtDate.format(now);
    $('clock-time').textContent = fmtTime.format(now);
  }
  tick();
  // Update on the minute boundary, then every minute.
  setTimeout(() => { tick(); setInterval(tick, 60000); }, (60 - new Date().getSeconds()) * 1000 + 50);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });

  // ---------- Entry validation ----------
  function setHelp(text, isError) {
    help.textContent = text;
    help.classList.toggle('error', !!isError);
    input.classList.toggle('invalid', !!isError);
  }

  input.addEventListener('input', () => {
    // Keep digits only; drop a leading zero; max 3 characters.
    const cleaned = input.value.replace(/\D/g, '').replace(/^0+/, '').slice(0, 3);
    if (cleaned !== input.value) input.value = cleaned;
    btnLog.disabled = !VALID.test(cleaned);
    if (cleaned.length === 1) setHelp('Keep going: at least 2 digits', false);
    else setHelp(HELP_TEXT, false);
  });

  // ---------- Log ----------
  $('log-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = input.value;
    if (!VALID.test(v)) {
      setHelp('Please enter 2 or 3 digits (10 to 999).', true);
      input.focus();
      return;
    }
    btnLog.disabled = true;
    try {
      const rec = await SugarDB.add(Number(v), new Date());
      lastSaved = rec;
      $('done-number').textContent = rec.value;
      const d = new Date(rec.id);
      $('done-when').textContent = fmtShort.format(d) + ' · ' + fmtTime.format(d);
      input.value = '';
      setHelp(HELP_TEXT, false);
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
    toast('Entry ' + lastSaved.value + ' removed');
    lastSaved = null;
    updateCount();
    show('main');
  });

  // ---------- History ----------
  const H = window.SugarHistory;
  let range = 'last5';      // 'last5' | 'today' | 7 | 30 | 60 | 90
  let win = null;           // time window for the current chart view
  let rangeReadings = [];   // oldest first, for the current chart view
  let rangeStats = null;
  let chartTimer;

  function renderList(items) {   // items newest first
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
      const out = r.value < H.TARGET_LO || r.value > H.TARGET_HI;
      const li = document.createElement('li');
      const val = document.createElement('span');
      val.className = 'val' + (out ? ' out' : '');
      val.textContent = r.value + ' ';
      const unit = document.createElement('small');
      unit.textContent = 'mg/dL';
      val.appendChild(unit);
      const when = document.createElement('span');
      when.className = 'when';
      when.textContent = fmtShort.format(d) + ' · ' + fmtTime.format(d);
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'row-del';
      del.setAttribute('aria-label', 'Delete reading ' + r.value + ' from ' + when.textContent);
      del.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13M10 11v6M14 11v6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      del.addEventListener('click', () => deleteOne(r, when.textContent));
      li.append(val, when, del);
      list.appendChild(li);
    });
  }

  // ---------- Delete ----------
  function askConfirm(title, body, okLabel) {
    return new Promise(resolve => {
      const box = $('confirm');
      const back = document.activeElement;
      $('confirm-title').textContent = title;
      $('confirm-body').textContent = body;
      $('confirm-ok').textContent = okLabel || 'Delete';
      box.hidden = false;
      $('confirm-cancel').focus();
      const done = ok => {
        box.hidden = true;
        $('confirm-ok').onclick = $('confirm-cancel').onclick = box.onclick = document.onkeydown = null;
        if (back && back.focus) back.focus({ preventScroll: true });
        resolve(ok);
      };
      $('confirm-ok').onclick = () => done(true);
      $('confirm-cancel').onclick = () => done(false);
      box.onclick = e => { if (e.target === box) done(false); };
      document.onkeydown = e => { if (e.key === 'Escape') done(false); };
    });
  }

  async function deleteOne(r, whenText) {
    const ok = await askConfirm('Delete this reading?', r.value + ' mg/dL on ' + whenText + '. This can\'t be undone.');
    if (!ok) return;
    await SugarDB.remove(r.id);
    toast('Reading deleted');
    updateCount();
    renderHistory();
  }

  $('btn-delete-all').addEventListener('click', async () => {
    const n = await SugarDB.count();
    if (!n) { toast('There are no readings to delete'); return; }
    const ok = await askConfirm(n === 1 ? 'Delete your only reading?' : 'Delete all ' + n + ' readings?',
      'Every reading on this phone will be erased. This can\'t be undone. To keep a copy, export a CSV first.', 'Delete all');
    if (!ok) return;
    const all = await SugarDB.all();
    for (const r of all) await SugarDB.remove(r.id);
    toast('All readings deleted');
    updateCount();
    renderHistory();
  });

  function setText(id, t) { $(id).textContent = t; }

  function renderStats(st) {
    setText('st-count', st.n);
    setText('st-avg', st.n ? Math.round(st.mean) : '–');
    setText('st-min', st.n ? st.min.value : '–');
    setText('st-max', st.n ? st.max.value : '–');
    const sub = range === 'today' ? fmtTime : fmtShort;
    setText('st-min-d', st.n ? sub.format(new Date(st.min.id)) : '');
    setText('st-max-d', st.n ? sub.format(new Date(st.max.id)) : '');
    setText('st-sd', st.sd == null ? '–' : Math.round(st.sd));
    setText('st-tir', st.n ? Math.round(st.pctInRange) + '%' : '–');
  }

  function drawChart() {
    if (range === 'last5' || !win || screens.history.hidden) return;
    H.draw($('chart'), rangeReadings, win);
  }

  async function renderHistory() {
    document.querySelectorAll('.seg-btn').forEach(b => {
      b.setAttribute('aria-selected', String(parseRange(b.dataset.range) === range));
    });
    const all = await SugarDB.all();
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
    renderList(rangeReadings.slice().reverse());
    drawChart();
  }

  document.querySelectorAll('.seg-btn').forEach(b => {
    b.addEventListener('click', () => { range = parseRange(b.dataset.range); renderHistory(); });
  });

  $('btn-history').addEventListener('click', async () => {
    show('history');
    await renderHistory();
  });

  $('btn-back').addEventListener('click', () => show('main'));

  window.addEventListener('resize', () => { clearTimeout(chartTimer); chartTimer = setTimeout(drawChart, 150); });

  // ---------- Export ----------
  // Files are built synchronously inside the tap so the phone's share menu is allowed to open.
  async function doExport(kind, btn) {
    if (!rangeReadings.length) { toast('No readings in this range to export'); return; }
    let f;
    try {
      f = kind === 'csv'
        ? SugarExport.buildCSV(rangeReadings, win)
        : SugarExport.buildPDF(rangeReadings, win, rangeStats);
    } catch (e) {
      toast(kind === 'pdf' ? 'PDF tool is still loading, try again in a moment' : 'Could not build the file');
      return;
    }
    btn.disabled = true;
    try {
      const how = await SugarExport.deliver(f);
      if (how === 'downloaded') toast((kind === 'pdf' ? 'PDF' : 'CSV') + ' saved to your downloads');
    } finally {
      btn.disabled = false;
    }
  }
  $('btn-csv').addEventListener('click', e => doExport('csv', e.currentTarget));
  $('btn-pdf').addEventListener('click', e => doExport('pdf', e.currentTarget));

  function parseRange(v) { return (v === 'last5' || v === 'today') ? v : Number(v); }

  // ---------- Import CSV ----------
  $('btn-import').addEventListener('click', () => $('import-file').click());

  $('import-file').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';                       // let the same file be picked again later
    if (!file) return;
    if (/\.(xlsx|xls|numbers|pdf)$/i.test(file.name)) {
      toast('Please choose a .csv file (Export CSV makes one)', 4000);
      return;
    }
    let text;
    try { text = await file.text(); } catch (err) { toast('Could not read that file', 3500); return; }
    const parsed = SugarImport.parse(text);
    if (!parsed.readings.length) {
      toast('No readings found in that file', 3500);
      return;
    }
    const existing = await SugarDB.all();
    const fresh = SugarImport.newOnly(parsed.readings, existing);
    const dupes = parsed.readings.length - fresh.length;
    if (fresh.length) await SugarDB.addMany(fresh);
    let msg = fresh.length
      ? 'Imported ' + fresh.length + (fresh.length === 1 ? ' reading' : ' readings')
      : 'Nothing new to import';
    if (dupes) msg += ' · ' + dupes + ' already in the app';
    if (parsed.bad) msg += ' · ' + parsed.bad + (parsed.bad === 1 ? ' row' : ' rows') + ' skipped';
    toast(msg, 5000);
    updateCount();
    if (fresh.length && range === 'last5') range = 90;    // show what came in
    renderHistory();
  });

  // ---------- Misc ----------
  async function updateCount() {
    const n = await SugarDB.count();
    $('saved-count').textContent = n === 0
      ? 'Readings stay on this phone only.'
      : n + (n === 1 ? ' reading' : ' readings') + ' saved on this phone';
  }

  let toastTimer;
  function toast(msg, ms) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), ms || 2200);
  }

  // Offline support + install (only works when served over https or localhost).
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('service-worker.js').catch(() => {});
    });
  }

  updateCount();
  show('main');
})();
