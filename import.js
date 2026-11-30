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
    let cols = { date: 0, time: 1, value: 2, ts: 3 };
    let startRow = 0;
    const head = splitLine(first, sep).map(h => h.toLowerCase());
    if (head.some(h => /[a-z]/.test(h) && !/^\d/.test(h))) {
      startRow = 1;
      const find = re => head.findIndex(h => re.test(h));
      cols = {
        ts: find(/timestamp/),
        date: find(/^date|date$|^day/),
        time: find(/^time$|^time\b/),
        value: find(/reading|mg|glucose|sugar|value|level/)
      };
      if (cols.value < 0) cols.value = 2;
    }

    const now = Date.now();
    const readings = [];
    let bad = 0;
    for (let i = startRow; i < lines.length; i++) {
      const f = splitLine(lines[i], sep);
      const raw = (f[cols.value] || '').replace(/[^\d.]/g, '');
      const value = Math.round(parseFloat(raw));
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
      readings.push({ id: t, value });
    }
    return { readings, bad };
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
      fresh.push({ id, value: r.value });
    }
    return fresh;
  }

  window.SugarImport = { parse, newOnly };
})();
