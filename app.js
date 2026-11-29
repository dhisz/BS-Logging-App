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

  // ---------- History (phase 1 placeholder: last 5) ----------
  $('btn-history').addEventListener('click', async () => {
    const list = $('recent-list');
    list.innerHTML = '';
    const recent = await SugarDB.latest(5);
    if (!recent.length) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = 'No readings yet';
      list.appendChild(li);
    }
    recent.forEach(r => {
      const d = new Date(r.id);
      const li = document.createElement('li');
      const val = document.createElement('span');
      val.className = 'val';
      val.innerHTML = r.value + ' <small>mg/dL</small>';
      const when = document.createElement('span');
      when.className = 'when';
      when.textContent = fmtShort.format(d) + ' · ' + fmtTime.format(d);
      li.append(val, when);
      list.appendChild(li);
    });
    show('history');
  });

  $('btn-back').addEventListener('click', () => show('main'));

  // ---------- Misc ----------
  async function updateCount() {
    const n = await SugarDB.count();
    $('saved-count').textContent = n === 0
      ? 'Readings stay on this phone only.'
      : n + (n === 1 ? ' reading' : ' readings') + ' saved on this phone';
  }

  let toastTimer;
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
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
