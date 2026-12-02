/* units.js — app settings (units, target range), unit conversion and
   the "last backup" date. Readings are ALWAYS stored in mg/dL; this file
   converts only for showing numbers and reading what the user types.
   mmol/L = mg/dL ÷ 18 */
(function () {
  'use strict';

  const KEY = 'sugar-log-settings';
  const BACKUP_KEY = 'sugar-log-last-backup';
  const DEFAULTS = { unit: 'mgdl', lo: 70, hi: 180 };   // lo/hi in mg/dL
  const F = 18;

  function read() {
    try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; }
  }
  function write(obj) {
    try { localStorage.setItem(KEY, JSON.stringify(obj)); } catch (e) { /* storage blocked */ }
  }

  const Settings = {
    get() { return Object.assign({}, DEFAULTS, read()); },
    set(patch) { write(Object.assign(read(), patch)); },
    /** True once the user has picked a unit (or we decided for an existing user). */
    hasUnit() { return !!read().unit; },
    resetRange() { const s = read(); delete s.lo; delete s.hi; write(s); },
    DEFAULTS
  };

  const Units = {
    isMmol() { return Settings.get().unit === 'mmol'; },
    label() { return Units.isMmol() ? 'mmol/L' : 'mg/dL'; },

    /** mg/dL number → number in the chosen unit (for charts and maths). */
    num(mg) { return Units.isMmol() ? mg / F : mg; },
    /** mg/dL number → display text. */
    show(mg) { return Units.isMmol() ? (mg / F).toFixed(1) : String(Math.round(mg)); },
    /** Display-unit number → mg/dL (rounded to whole mg/dL). */
    toMg(x) { return Units.isMmol() ? Math.round(x * F) : Math.round(x); },

    lo() { return Settings.get().lo; },
    hi() { return Settings.get().hi; },
    rangeText() { return Units.show(Units.lo()) + '–' + Units.show(Units.hi()); },
    isOut(mg) { return mg < Units.lo() || mg > Units.hi(); },

    /** Keep only what can be typed for this unit (digits, plus one decimal in mmol/L). */
    clean(str) {
      if (!Units.isMmol()) return str.replace(/\D/g, '').replace(/^0+/, '').slice(0, 3);
      let s = str.replace(',', '.').replace(/[^\d.]/g, '');
      const i = s.indexOf('.');
      if (i >= 0) s = s.slice(0, i + 1) + s.slice(i + 1).replace(/\./g, '').slice(0, 1);
      s = s.replace(/^0+(?=\d)/, '');
      const intPart = s.split('.')[0];
      if (intPart.length > 2) s = intPart.slice(0, 2) + s.slice(intPart.length);
      return s;
    },

    /** Parse what was typed. Returns mg/dL number, or null if not valid. */
    parse(str) {
      if (!Units.isMmol()) {
        return /^[1-9]\d{1,2}$/.test(str) ? Number(str) : null;           // 10–999
      }
      if (!/^\d{1,2}(\.\d)?$/.test(str)) return null;
      const v = Number(str);
      return v >= 1 && v <= 55.5 ? Math.round(v * F) : null;
    },

    help() { return Units.isMmol() ? 'Enter a number like 6.2 or 10.5' : 'Enter 2 or 3 digits, e.g. 98 or 145'; },
    placeholder() { return Units.isMmol() ? '0.0' : '000'; },

    /** Very low or very high values that are more likely a typo. */
    isUnusual(mg) { return mg < 40 || mg > 400; }
  };

  const Backup = {
    last() { try { return Number(localStorage.getItem(BACKUP_KEY)) || 0; } catch (e) { return 0; } },
    mark() { try { localStorage.setItem(BACKUP_KEY, String(Date.now())); } catch (e) { /* ignore */ } }
  };

  window.SugarSettings = Settings;
  window.SugarUnits = Units;
  window.SugarBackup = Backup;
})();
