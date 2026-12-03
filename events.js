/* events.js — meals and activity, saved on the phone in their OWN database
   ("sugar-log-events"), separate from readings. Readings are never touched,
   so older versions of the app keep working with the same data.

   Event record: { id: number (time in ms), timestamp: ISO string,
                   kind: 'meal' | 'activity',
                   type: 'breakfast'|'lunch'|'dinner'|'snack' | 'walk'|'run'|'bike'|'gym'|'other',
                   text?: string, carbs?: number (g), minutes?: number } */
(function () {
  'use strict';

  const DB_NAME = 'sugar-log-events';
  const STORE = 'events';
  const LS_KEY = 'sugar-log-events';

  const MEAL_TYPES = [
    { key: 'breakfast', label: 'Breakfast' },
    { key: 'lunch', label: 'Lunch' },
    { key: 'dinner', label: 'Dinner' },
    { key: 'snack', label: 'Snack' }
  ];
  const ACT_TYPES = [
    { key: 'walk', label: 'Walk' },
    { key: 'run', label: 'Run' },
    { key: 'bike', label: 'Bike' },
    { key: 'gym', label: 'Gym' },
    { key: 'other', label: 'Other' }
  ];
  const HIGH_CARB = 60;   // grams: a meal with this many carbs or more counts as high-carb

  function typeLabel(e) {
    const list = e.kind === 'meal' ? MEAL_TYPES : ACT_TYPES;
    return (list.find(t => t.key === e.type) || {}).label || (e.kind === 'meal' ? 'Meal' : 'Activity');
  }
  /** "Dinner · 85 g carbs" / "Walk · 30 min" */
  function summary(e) {
    const bits = [typeLabel(e)];
    if (e.kind === 'meal' && e.carbs) bits.push(e.carbs + ' g carbs');
    if (e.kind === 'activity' && e.minutes) bits.push(e.minutes + ' min');
    return bits.join(' · ');
  }
  /** Guess the meal from the time of day. */
  function mealForTime(d) {
    const h = d.getHours() + d.getMinutes() / 60;
    if (h >= 4 && h < 10.5) return 'breakfast';
    if (h >= 10.5 && h < 15) return 'lunch';
    if (h >= 16.5 && h < 21.5) return 'dinner';
    return 'snack';
  }

  let dbPromise = null;
  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) { reject(new Error('no indexedDB')); return; }
      let req;
      try { req = indexedDB.open(DB_NAME, 1); } catch (e) { reject(e); return; }
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
      };
      req.onsuccess = () => { const db = req.result; db.onversionchange = () => db.close(); resolve(db); };
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }
  function tx(mode, fn) {
    return openDb().then(db => new Promise((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      let out;
      Promise.resolve(fn(t.objectStore(STORE))).then(v => { out = v; });
      t.oncomplete = () => resolve(out);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    }));
  }
  const getAll = s => new Promise((res, rej) => { const r = s.getAll(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

  const ls = {
    all() { try { return JSON.parse(localStorage.getItem(LS_KEY)) || []; } catch (e) { return []; } },
    save(l) { try { localStorage.setItem(LS_KEY, JSON.stringify(l)); } catch (e) { /* blocked */ } }
  };
  const withFallback = (idb, local) => idb().catch(() => local());

  const iso = d => (window.SugarDB && SugarDB.toLocalIso) ? SugarDB.toLocalIso(d) : d.toISOString();

  /** Build a clean record (drops empty fields). */
  function record(id, ev) {
    const r = { id, timestamp: iso(new Date(id)), kind: ev.kind, type: ev.type };
    const text = (ev.text || '').trim().slice(0, 200);
    if (text) r.text = text;
    if (ev.kind === 'meal' && Number(ev.carbs) > 0) r.carbs = Math.round(Number(ev.carbs));
    if (ev.kind === 'activity' && Number(ev.minutes) > 0) r.minutes = Math.round(Number(ev.minutes));
    return r;
  }

  const SugarEvents = {
    MEAL_TYPES, ACT_TYPES, HIGH_CARB, typeLabel, summary, mealForTime,

    all() {
      return withFallback(() => tx('readonly', getAll), () => ls.all())
        .then(l => (l || []).sort((a, b) => a.id - b.id));
    },
    count() { return SugarEvents.all().then(l => l.length); },

    /** ev: {kind, type, text, carbs, minutes}, date: Date */
    async add(ev, date) {
      const ids = new Set((await SugarEvents.all()).map(e => e.id));
      let id = date.getTime();
      while (ids.has(id)) id++;
      const r = record(id, ev);
      return withFallback(() => tx('readwrite', s => { s.put(r); }).then(() => r),
        () => { const l = ls.all(); l.push(r); ls.save(l); return r; });
    },
    async update(oldId, ev, date) {
      let id = date.getTime();
      if (id !== oldId) {
        const ids = new Set((await SugarEvents.all()).map(e => e.id));
        while (ids.has(id)) id++;
      }
      const r = record(id, ev);
      return withFallback(() => tx('readwrite', s => { if (oldId !== id) s.delete(oldId); s.put(r); }).then(() => r),
        () => { const l = ls.all().filter(e => e.id !== oldId && e.id !== id); l.push(r); ls.save(l); return r; });
    },
    remove(id) {
      return withFallback(() => tx('readwrite', s => { s.delete(id); }),
        () => { ls.save(ls.all().filter(e => e.id !== id)); });
    },
    /** For Import CSV: add many at once. recs: [{id, kind, type, text, carbs, minutes}] */
    addMany(recs) {
      const full = recs.map(e => record(e.id, e));
      return withFallback(() => tx('readwrite', s => { full.forEach(r => s.put(r)); }).then(() => full.length),
        () => { const m = new Map(ls.all().map(e => [e.id, e])); full.forEach(r => m.set(r.id, r)); ls.save([...m.values()]); return full.length; });
    },

    /** Up to n most recent distinct meal descriptions (newest first). */
    async recentMeals(n) {
      const out = [], seen = new Set();
      const l = (await SugarEvents.all()).filter(e => e.kind === 'meal' && e.text).reverse();
      for (const e of l) {
        const k = e.text.toLowerCase();
        if (seen.has(k)) continue;
        seen.add(k);
        out.push(e);
        if (out.length >= n) break;
      }
      return out;
    }
  };

  window.SugarEvents = SugarEvents;
})();
