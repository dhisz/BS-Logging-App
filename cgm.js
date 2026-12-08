/* cgm.js — continuous glucose monitor (CGM) data imported from a Dexcom
   Clarity export or a Lingo export. Saved on the phone in its OWN database
   ("sugar-log-cgm"), separate from readings, meals and activity.

   CGM data is ONLY drawn on the History chart when "Show CGM" is on.
   It is never used in stats, patterns, PDF or CSV reports, or backups.

   Point record: { id: number (time in ms), v: number (mg/dL), src: 'dexcom' | 'lingo' }
   Only the time and glucose value are kept. Everything else in the file
   (Dexcom's name, date of birth, insulin, alerts, device details) is skipped. */
(function () {
  'use strict';

  const DB_NAME = 'sugar-log-cgm';
  const STORE = 'points';
  const LS_KEY = 'sugar-log-cgm';
  const SOURCES = { dexcom: 'Dexcom', lingo: 'Lingo' };

  // ---------- storage ----------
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
  const req2p = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

  const ls = {
    all() { try { return JSON.parse(localStorage.getItem(LS_KEY)) || []; } catch (e) { return []; } },
    save(l) { try { localStorage.setItem(LS_KEY, JSON.stringify(l)); } catch (e) { /* too big or blocked */ } }
  };
  const withFallback = (idb, local) => idb().catch(() => local());

  // ---------- parsing ----------
  function splitLine(line) {
    const out = [];
    let cur = '', q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q) {
        if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
        else if (c === '"') q = false;
        else cur += c;
      } else if (c === '"') q = true;
      else if (c === ',') { out.push(cur.trim()); cur = ''; }
      else cur += c;
    }
    out.push(cur.trim());
    return out;
  }

  /** "2026-12-02T14:34:37" (no time zone = this device's local time) → ms */
  function localTime(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(s);
    return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)).getTime() : NaN;
  }

  /** Glucose text → mg/dL. Dexcom writes "Low"/"High" outside the sensor's range. */
  function toMg(text, isMmol) {
    const t = String(text || '').trim();
    if (/^low$/i.test(t)) return 40;
    if (/^high$/i.test(t)) return 400;
    const n = parseFloat(t.replace(',', '.'));
    if (!isFinite(n)) return NaN;
    return Math.round(isMmol ? n * 18 : n);
  }

  /**
   * Parse a CGM export. Returns { src, points: [{id, v, src}], skipped }
   * or throws an Error with a friendly message.
   */
  function parse(text) {
    text = text.replace(/^﻿/, '');
    const lines = text.split(/\r\n|\n|\r/).filter(l => l.trim() !== '');
    if (lines.length < 2) throw new Error('That file is empty');
    const head = splitLine(lines[0]).map(h => h.toLowerCase());
    const now = Date.now();
    const points = [];
    let skipped = 0;
    const keep = (t, v, src) => {
      if (isNaN(t) || t > now + 3600000 || t < Date.UTC(2000, 0, 1) || !(v >= 20 && v <= 600)) { skipped++; return; }
      points.push({ id: t, v, src });
    };

    // Dexcom Clarity: "Timestamp (YYYY-MM-DDThh:mm:ss)", "Event Type", "Glucose Value (mg/dL)"
    const typeCol = head.findIndex(h => h === 'event type');
    const dxTime = head.findIndex(h => h.startsWith('timestamp'));
    const dxVal = head.findIndex(h => h.startsWith('glucose value'));
    if (typeCol >= 0 && dxTime >= 0 && dxVal >= 0) {
      const mmol = /mmol/.test(head[dxVal]);
      for (let i = 1; i < lines.length; i++) {
        const f = splitLine(lines[i]);
        if ((f[typeCol] || '').toUpperCase() !== 'EGV') continue;   // only sensor glucose readings
        keep(localTime(f[dxTime] || ''), toMg(f[dxVal], mmol), 'dexcom');
      }
      if (!points.length) throw new Error('No glucose readings found in that Dexcom file');
      return { src: 'dexcom', points, skipped };
    }

    // Lingo: "Time of Glucose Reading [T=(local time) +/- (time zone offset)], Measurement(mg/dL)"
    const lgTime = head.findIndex(h => h.startsWith('time of glucose reading'));
    const lgVal = head.findIndex(h => h.startsWith('measurement'));
    if (lgTime >= 0 && lgVal >= 0) {
      const mmol = /mmol/.test(head[lgVal]);
      for (let i = 1; i < lines.length; i++) {
        const f = splitLine(lines[i]);
        const ts = f[lgTime] || '';
        const t = /[+-]\d{2}:?\d{2}$|Z$/.test(ts) ? Date.parse(ts) : localTime(ts);
        keep(t, toMg(f[lgVal], mmol), 'lingo');
      }
      if (!points.length) throw new Error('No glucose readings found in that Lingo file');
      return { src: 'lingo', points, skipped };
    }

    throw new Error('That doesn\'t look like a Dexcom Clarity or Lingo export');
  }

  // ---------- API ----------
  const SugarCGM = {
    SOURCES,
    parse,

    /** Save points; a point at the same moment replaces the old one. Returns how many were new. */
    async addMany(points) {
      const before = await SugarCGM.count();
      await withFallback(
        () => tx('readwrite', s => { points.forEach(p => s.put(p)); }),
        () => { const m = new Map(ls.all().map(p => [p.id, p])); points.forEach(p => m.set(p.id, p)); ls.save([...m.values()]); }
      );
      return (await SugarCGM.count()) - before;
    },

    /** Points between two times (ms), oldest first. */
    range(start, end) {
      return withFallback(
        () => tx('readonly', s => req2p(s.getAll(IDBKeyRange.bound(start, end)))),
        () => ls.all().filter(p => p.id >= start && p.id <= end)
      ).then(l => (l || []).sort((a, b) => a.id - b.id));
    },

    count() {
      return withFallback(() => tx('readonly', s => req2p(s.count())), () => ls.all().length);
    },

    /** { n, first, last, sources: ['Dexcom', ...] } for the "Your data" line */
    async summary() {
      const all = await withFallback(() => tx('readonly', s => req2p(s.getAll())), () => ls.all());
      if (!all || !all.length) return { n: 0 };
      let first = Infinity, last = -Infinity;
      const src = new Set();
      for (const p of all) {
        if (p.id < first) first = p.id;
        if (p.id > last) last = p.id;
        src.add(SOURCES[p.src] || p.src);
      }
      return { n: all.length, first, last, sources: [...src] };
    },

    clear() {
      return withFallback(() => tx('readwrite', s => { s.clear(); }), () => { ls.save([]); });
    }
  };

  window.SugarCGM = SugarCGM;
})();
