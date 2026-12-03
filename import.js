/* import.js — reads a CSV backup (a Sugar Log export, or the same file after
   it was opened and re-saved in Excel / Google Sheets) and returns readings.
   Everything happens on the phone; the file is never uploaded. */
(function () {
  'use strict';

  /** Split one CSV line, respecting "quoted, fields". */
  function splitLine(line, sep) {
    const out = [];
    let cur = '', q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q) {
        if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
        else if (c === '"') q = false;
        else cur += c;
      } else if (c === '"') q = true;
      else if (c === sep) { out.push(cur.trim()); cur = ''; }
      else cur += c;
    }
    out.push(cur.trim());
    return out;
  }

  /** "After meal" / "after" → 'after' (matches SugarHistory.TAGS) */
  function tagKey(s) {
    const v = s.trim().toLowerCase();
    if (!v) return '';
    const T = (window.SugarHistory && window.SugarHistory.TAGS) || [];
    const hit = T.find(t => t.key === v || t.label.toLowerCase() === v);
    return hit ? hit.key : '';
  }

  /** "2026-11-29", "11/29/2026", "11/29/26" → {y, m, d} */
  function parseDate(s) {
    let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (m) return { y: +m[1], m: +m[2], d: +m[3] };
    m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);          // US month/day/year (Excel in the US)
    if (m) { let y = +m[3]; if (y < 100) y += 2000; return { y, m: +m[1], d: +m[2] }; }
    return null;
  }

  /** "07:42", "7:42:10", "7:42 AM" → {h, mi, s} */
  function parseTime(s) {
    const m = s.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp])?\.?[Mm]?\.?/);
    if (!m) return null;
    let h = +m[1];
    const ap = m[4] && m[4].toLowerCase();
    if (ap === 'p' && h < 12) h += 12;
    if (ap === 'a' && h === 12) h = 0;
    return { h, mi: +m[2], s: m[3] ? +m[3] : 0 };
  }

  /**
   * Parse CSV text. Returns { readings: [{id, value}], bad: number }
   * Accepts Sugar Log's own columns (Date, Time, Reading (mg/dL), Timestamp)
   * and simple variants with a date, a time and a reading column.
   */
  function parse(text) {
    text = text.replace(/^﻿/, '');
    const lines = text.split(/\r\n|\n|\r/).filter(l => l.trim() !== '');
    if (!lines.length) return { readings: [], bad: 0 };

    const first = lines[0];
    const sep = (first.match(/;/g) || []).length > (first.match(/,/g) || []).length ? ';'
      : first.includes('\t') && !first.includes(',') ? '\t' : ',';

    // Work out which column is which
    let cols = { date: 0, time: 1, value: 2, mmol: -1, tag: -1, ts: 3 };
    let startRow = 0;
    const head = splitLine(first, sep).map(h => h.toLowerCase());
    if (head.some(h => /[a-z]/.test(h) && !/^\d/.test(h))) {
      startRow = 1;
      const find = re => head.findIndex(h => re.test(h));
      const mgCol = find(/mg\s*\/?\s*dl/);
      const mmolCol = find(/mmol/);
      cols = {
        ts: find(/timestamp/),
        date: find(/^date|date$|^day/),
        time: find(/^time$|^time\b/),
        value: mgCol >= 0 ? mgCol : (mmolCol >= 0 ? -1 : find(/reading|glucose|sugar|value|level/)),
        mmol: mgCol >= 0 ? -1 : mmolCol,
        tag: find(/^tag$|meal tag|^meal$/),
        entry: find(/^entry$|^kind$/),
        type: find(/^type$/),
        desc: find(/description|^details$/),
        carbs: find(/carb/),
        mins: find(/minute/)
      };
      if (cols.value < 0 && cols.mmol < 0) cols.value = 2;
    }

    const now = Date.now();
    const readings = [];
    const events = [];
    let bad = 0;

    const whenOf = f => {
      let t = NaN;
      const ts = cols.ts >= 0 ? (f[cols.ts] || '') : '';
      if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(ts)) t = Date.parse(ts);
      if (isNaN(t)) {
        const dCell = cols.date >= 0 ? (f[cols.date] || '') : '';
        const tCell = cols.time >= 0 ? (f[cols.time] || '') : '';
        const d = parseDate(dCell);
        const tm = parseTime(tCell) || parseTime(dCell.replace(/^\S+\s*/, ''));
        if (d && tm) t = new Date(d.y, d.m - 1, d.d, tm.h, tm.mi, tm.s).getTime();
      }
      return (isNaN(t) || t > now + 86400000 || t < Date.UTC(2000, 0, 1)) ? NaN : t;
    };

    for (let i = startRow; i < lines.length; i++) {
      const f = splitLine(lines[i], sep);

      // A meal or activity row (Sugar Log v8 backups)
      const entry = cols.entry >= 0 ? (f[cols.entry] || '').trim().toLowerCase() : '';
      if (entry === 'meal' || entry === 'activity') {
        const t = whenOf(f);
        if (isNaN(t)) { bad++; continue; }
        const kind = entry;
        const E = window.SugarEvents;
        const list = kind === 'meal' ? E.MEAL_TYPES : E.ACT_TYPES;
        const tl = (cols.type >= 0 ? f[cols.type] || '' : '').trim().toLowerCase();
        const hit = list.find(x => x.key === tl || x.label.toLowerCase() === tl);
        const ev = { id: t, kind, type: hit ? hit.key : (kind === 'meal' ? E.mealForTime(new Date(t)) : 'other') };
        const text = cols.desc >= 0 ? (f[cols.desc] || '').trim() : '';
        if (text) ev.text = text;
        const num = c => { const n = parseInt((c >= 0 ? f[c] || '' : '').replace(/\D/g, ''), 10); return n > 0 ? n : 0; };
        if (kind === 'meal' && num(cols.carbs)) ev.carbs = Math.min(num(cols.carbs), 400);
        if (kind === 'activity' && num(cols.mins)) ev.minutes = Math.min(num(cols.mins), 600);
        events.push(ev);
        continue;
      }

      let value;
      if (cols.mmol >= 0) {
        value = Math.round(parseFloat((f[cols.mmol] || '').replace(',', '.').replace(/[^\d.]/g, '')) * 18);
      } else {
        const rawText = (f[cols.value] || '').replace(',', '.').replace(/[^\d.]/g, '');
        const num = parseFloat(rawText);
        // A column with decimals under 35 is almost certainly mmol/L
        value = Math.round(/\./.test(rawText) && num < 35 ? num * 18 : num);
      }
      if (!(value >= 10 && value <= 999)) { bad++; continue; }

      let t = NaN;
      const ts = cols.ts >= 0 ? (f[cols.ts] || '') : '';
      if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(ts)) t = Date.parse(ts);
      if (isNaN(t)) {
        const dCell = cols.date >= 0 ? (f[cols.date] || '') : '';
        const tCell = cols.time >= 0 ? (f[cols.time] || '') : '';
        const d = parseDate(dCell);
        const tm = parseTime(tCell) || parseTime(dCell.replace(/^\S+\s*/, ''));   // "11/29/2026 7:42" in one cell
        if (d && tm) t = new Date(d.y, d.m - 1, d.d, tm.h, tm.mi, tm.s).getTime();
      }
      if (isNaN(t) || t > now + 86400000 || t < Date.UTC(2000, 0, 1)) { bad++; continue; }
      const rec = { id: t, value };
      if (cols.tag >= 0) {
        const tg = tagKey(f[cols.tag] || '');
        if (tg) rec.tag = tg;
      }
      readings.push(rec);
    }
    return { readings, events, bad };
  }

  /** Drop meals/activities already in the app (same kind, minute, type and description). */
  function newEventsOnly(incoming, existing) {
    const key = e => e.kind + ':' + Math.floor(e.id / 60000) + ':' + e.type + ':' + (e.text || '').toLowerCase();
    const seen = new Set(existing.map(key));
    const ids = new Set(existing.map(e => e.id));
    const fresh = [];
    for (const e of incoming) {
      const k = key(e);
      if (seen.has(k)) continue;
      seen.add(k);
      let id = e.id;
      while (ids.has(id)) id++;
      ids.add(id);
      fresh.push(Object.assign({}, e, { id }));
    }
    return fresh;
  }

  /** Drop readings already in the app (same minute and same value) or repeated in the file. */
  function newOnly(incoming, existing) {
    const key = r => Math.floor(r.id / 60000) + ':' + r.value;
    const seen = new Set(existing.map(key));
    const ids = new Set(existing.map(r => r.id));
    const fresh = [];
    for (const r of incoming) {
      const k = key(r);
      if (seen.has(k)) continue;
      seen.add(k);
      let id = r.id;
      while (ids.has(id)) id++;                         // keep ids unique
      ids.add(id);
      fresh.push(r.tag ? { id, value: r.value, tag: r.tag } : { id, value: r.value });
    }
    return fresh;
  }

  window.SugarImport = { parse, newOnly, newEventsOnly };
})();
