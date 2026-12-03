/* db.js — saves readings on the phone (IndexedDB), with a localStorage
   fallback for browsers that block IndexedDB. Nothing leaves the device.

   Reading record: { id: number (time in ms), timestamp: ISO string,
                     value: number (mg/dL, always), tag?: 'fasting'|'before'|'after'|'bedtime' } */
(function () {
  'use strict';

  const DB_NAME = 'sugar-log';
  const STORE = 'readings';
  const LS_KEY = 'sugar-log-readings';

  let dbPromise = null;

  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) { reject(new Error('no indexedDB')); return; }
      let req;
      try { req = indexedDB.open(DB_NAME, 1); } catch (e) { reject(e); return; }
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          const s = db.createObjectStore(STORE, { keyPath: 'id' });
          s.createIndex('timestamp', 'timestamp');
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }

  function tx(mode, fn) {
    return openDb().then(db => new Promise((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const store = t.objectStore(STORE);
      let out;
      Promise.resolve(fn(store)).then(v => { out = v; });
      t.oncomplete = () => resolve(out);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    }));
  }

  function reqToPromise(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  // ---- localStorage fallback ----
  const ls = {
    all() { try { return JSON.parse(localStorage.getItem(LS_KEY)) || []; } catch (e) { return []; } },
    save(list) { try { localStorage.setItem(LS_KEY, JSON.stringify(list)); } catch (e) { /* storage full or blocked */ } }
  };

  function withFallback(idbFn, lsFn) {
    return idbFn().catch(() => lsFn());
  }

  const SugarDB = {
    /** Save one reading; returns the saved record. */
    add(value, date, tag) {
      const when = date || new Date();
      const rec = { id: when.getTime(), timestamp: toLocalIso(when), value: Number(value) };
      if (tag) rec.tag = tag;
      return withFallback(
        () => tx('readwrite', s => s.add(rec)).then(() => rec),
        () => { const l = ls.all(); l.push(rec); ls.save(l); return rec; }
      );
    },

    /** Save many readings in one go (used by Import CSV). recs: [{id, value}] */
    addMany(recs) {
      const full = recs.map(r => {
        const o = { id: r.id, timestamp: toLocalIso(new Date(r.id)), value: Number(r.value) };
        if (r.tag) o.tag = r.tag;
        return o;
      });
      return withFallback(
        () => tx('readwrite', s => { full.forEach(r => s.put(r)); }).then(() => full.length),
        () => {
          const byId = new Map(ls.all().map(r => [r.id, r]));
          full.forEach(r => byId.set(r.id, r));
          ls.save([...byId.values()]);
          return full.length;
        }
      );
    },

    /** Change a reading. If its time changed, its id changes too. Returns the saved record. */
    update(oldId, value, date, tag) {
      const rec = { id: date.getTime(), timestamp: toLocalIso(date), value: Number(value) };
      if (tag) rec.tag = tag;
      return withFallback(
        () => tx('readwrite', s => { if (oldId !== rec.id) s.delete(oldId); s.put(rec); }).then(() => rec),
        () => { const l = ls.all().filter(r => r.id !== oldId && r.id !== rec.id); l.push(rec); ls.save(l); return rec; }
      );
    },

    /** Delete one reading by id. */
    remove(id) {
      return withFallback(
        () => tx('readwrite', s => s.delete(id)),
        () => { ls.save(ls.all().filter(r => r.id !== id)); }
      );
    },

    /** All readings, oldest first. */
    all() {
      return withFallback(
        () => tx('readonly', s => reqToPromise(s.getAll())),
        () => ls.all()
      ).then(list => (list || []).sort((a, b) => a.id - b.id));
    },

    /** The newest n readings, newest first. */
    latest(n) {
      return SugarDB.all().then(list => list.slice(-n).reverse());
    },

    count() {
      return SugarDB.all().then(list => list.length);
    },

    /** Ask the browser not to clear our storage when space runs low. */
    persist() {
      if (navigator.storage && navigator.storage.persist) {
        return navigator.storage.persisted()
          .then(p => p || navigator.storage.persist())
          .catch(() => false);
      }
      return Promise.resolve(false);
    }
  };

  /** ISO timestamp in local time with offset, e.g. 2026-11-29T11:06:00-05:00 */
  function toLocalIso(d) {
    const pad = n => String(Math.abs(n)).padStart(2, '0');
    const off = -d.getTimezoneOffset();
    const sign = off >= 0 ? '+' : '-';
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
      'T' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()) +
      sign + pad(Math.trunc(off / 60)) + ':' + pad(off % 60);
  }

  SugarDB.toLocalIso = toLocalIso;
  window.SugarDB = SugarDB;
})();
