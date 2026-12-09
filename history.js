/* history.js — time windows, stats, patterns and the line chart for the
   History screen. Readings are in mg/dL; SugarUnits converts for display. */
(function () {
  'use strict';

  const U = window.SugarUnits;
  const DAY = 86400000;
  const HOUR = 3600000;

  const TAGS = [
    { key: 'fasting', label: 'Fasting' },
    { key: 'before', label: 'Before meal' },
    { key: 'after', label: 'After meal' },
    { key: 'bedtime', label: 'Bedtime' }
  ];
  const tagLabel = k => (TAGS.find(t => t.key === k) || {}).label || '';

  const fmtDay = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
  const fmtWeekday = new Intl.DateTimeFormat(undefined, { weekday: 'short' });
  const fmtHour = new Intl.DateTimeFormat(undefined, { hour: 'numeric' });
  const fmtTime = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

  function midnight(t) { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); }
  function addDays(t, n) { const d = new Date(t); d.setDate(d.getDate() + n); return d.getTime(); }

  /**
   * Describe a History view. range: 'today' | 7 | 30 | 60 | 90
   * start/end = which readings count; axisStart/axisEnd = the chart's time axis.
   */
  function windowFor(range, now) {
    now = now || Date.now();
    if (range === 'today') {
      const s = midnight(now), e = addDays(s, 1);
      const ticks = [0, 6, 12, 18].map(h => ({ t: s + h * HOUR, label: fmtHour.format(new Date(s + h * HOUR)) }));
      return { start: s, end: now, axisStart: s, axisEnd: e, ticks, title: 'Today', fileTag: 'today' };
    }
    if (range === 7) {
      const s = addDays(midnight(now), -6), e = addDays(midnight(now), 1);
      const ticks = [];
      for (let i = 0; i < 7; i++) {
        const day = addDays(s, i);
        ticks.push({ t: day + 12 * HOUR, label: fmtWeekday.format(new Date(day)) });
      }
      return { start: s, end: now, axisStart: s, axisEnd: e, ticks, title: 'Last 7 days', fileTag: 'last-7-days' };
    }
    if (range === 'all') {
      return { start: 0, end: now, axisStart: 0, axisEnd: now, ticks: [], title: 'All readings', fileTag: 'backup' };
    }
    const days = Number(range);
    const s = now - days * DAY;
    const ticks = [];
    for (let i = 0; i <= 4; i++) {
      const t = s + (i / 4) * (now - s);
      ticks.push({ t, label: fmtDay.format(new Date(t)) });
    }
    return { start: s, end: now, axisStart: s, axisEnd: now, ticks, title: 'Last ' + days + ' days', fileTag: 'last-' + days + '-days' };
  }

  function inWindow(readings, win) {
    return readings.filter(r => r.id >= win.start && r.id <= win.end + 60000);
  }

  /** Count, mean, lowest, highest, SD (all mg/dL) and % in the user's target range. */
  function stats(readings) {
    const n = readings.length;
    if (!n) return { n: 0 };
    let sum = 0, lo = readings[0], hi = readings[0], inRange = 0;
    for (const r of readings) {
      sum += r.value;
      if (r.value < lo.value) lo = r;
      if (r.value > hi.value) hi = r;
      if (!U.isOut(r.value)) inRange++;
    }
    const mean = sum / n;
    let sd = null;
    if (n >= 2) {
      let ss = 0;
      for (const r of readings) ss += (r.value - mean) ** 2;
      sd = Math.sqrt(ss / (n - 1));
    }
    return { n, mean, min: lo, max: hi, sd, pctInRange: (inRange / n) * 100 };
  }

  /** Averages by time of day and by meal tag. */
  const PERIODS = [
    { key: 'morning', label: 'Morning', hint: '5–11 am', test: h => h >= 5 && h < 11 },
    { key: 'afternoon', label: 'Afternoon', hint: '11 am–5 pm', test: h => h >= 11 && h < 17 },
    { key: 'evening', label: 'Evening', hint: '5–10 pm', test: h => h >= 17 && h < 22 },
    { key: 'night', label: 'Night', hint: '10 pm–5 am', test: h => h >= 22 || h < 5 }
  ];
  function group(readings, buckets, pick) {
    return buckets.map(b => {
      const vals = readings.filter(r => pick(r, b)).map(r => r.value);
      return { key: b.key, label: b.label, hint: b.hint || '', n: vals.length, mean: vals.length ? vals.reduce((a, c) => a + c, 0) / vals.length : null };
    });
  }
  /**
   * Compare readings with what happened before them (meals & activity):
   *  - within 3 h after starting an activity (plus its length) vs no recent activity
   *  - within 3 h after a high-carb meal (60 g+) vs after a lower-carb meal (carbs logged)
   */
  function eventPatterns(readings, events) {
    const W3 = 3 * HOUR;
    const acts = events.filter(e => e.kind === 'activity');
    const meals = events.filter(e => e.kind === 'meal');
    const out = [];
    const mk = (key, label, hint, pick) => {
      const vals = readings.filter(pick).map(r => r.value);
      out.push({ key, label, hint, n: vals.length, mean: vals.length ? vals.reduce((a, c) => a + c, 0) / vals.length : null });
    };
    if (acts.length) {
      const afterAct = r => acts.some(a => r.id > a.id && r.id <= a.id + (a.minutes || 0) * 60000 + W3);
      mk('act', 'After activity', '', afterAct);
      mk('noact', 'No recent activity', '', r => !afterAct(r));
    }
    if (meals.some(m => m.carbs)) {
      const HC = (window.SugarEvents && SugarEvents.HIGH_CARB) || 60;
      const lastMeal = r => {
        let best = null;
        for (const m of meals) if (m.id < r.id && r.id - m.id <= W3 && (!best || m.id > best.id)) best = m;
        return best;
      };
      mk('hicarb', 'High-carb meal', HC + ' g+ carbs', r => { const m = lastMeal(r); return !!(m && m.carbs >= HC); });
      mk('locarb', 'Lower-carb meal', 'under ' + HC + ' g', r => { const m = lastMeal(r); return !!(m && m.carbs && m.carbs < HC); });
    }
    return out;
  }

  function patterns(readings, events) {
    const byTime = group(readings, PERIODS, (r, b) => b.test(new Date(r.id).getHours()));
    const tagBuckets = TAGS.concat([{ key: '', label: 'No tag' }]);
    const byTag = group(readings, tagBuckets, (r, b) => (r.tag || '') === b.key).filter(g => g.n > 0);
    const byEvent = events && events.length ? eventPatterns(readings, events) : [];
    return { byTime, byTag, anyTags: readings.some(r => r.tag), byEvent, anyEvents: byEvent.some(g => g.n > 0) };
  }

  /** Y-axis scale in display units. */
  /**
   * Y axis for the chart and the PDF.
   * fit = false: the standard fixed view (at least 50–250 mg/dL / 3–14 mmol/L).
   * fit = true ("Zoom"): just covers the readings (and CGM, if shown) plus the
   * target band, with a little padding and finer gridlines.
   */
  function yScale(readings, fit) {
    const vals = readings.map(r => U.num(r.value));
    const vmin = Math.min(...vals, U.num(U.lo())), vmax = Math.max(...vals, U.num(U.hi()));
    if (fit) {
      const mmol = U.isMmol();
      const pad = Math.max(mmol ? 0.3 : 5, (vmax - vmin) * 0.08);
      const span = (vmax + pad) - (vmin - pad);
      const steps = mmol ? [0.5, 1, 2, 5] : [5, 10, 20, 25, 50, 100];
      const step = steps.find(st => span / st <= 7) || steps[steps.length - 1];
      const lo = Math.max(0, Math.floor((vmin - pad) / step) * step);
      const hi = Math.ceil((vmax + pad) / step) * step;
      return { lo, hi, step };
    }
    if (U.isMmol()) {
      const lo = Math.max(0, Math.min(3, Math.floor(vmin - 0.5)));
      const hi = Math.max(14, Math.ceil(vmax + 0.5));
      return { lo, hi, step: (hi - lo) > 20 ? 5 : 2 };
    }
    const lo = Math.max(0, Math.min(50, Math.floor((vmin - 10) / 25) * 25));
    const hi = Math.max(250, Math.ceil((vmax + 10) / 50) * 50);
    return { lo, hi, step: (hi - lo) > 300 ? 100 : 50 };
  }

  /** Gridline values for a scale (no floating-point drift), and their labels. */
  function yTicks(ys) {
    const out = [], n = Math.round((ys.hi - ys.lo) / ys.step);
    for (let i = 0; i <= n; i++) {
      const v = +(ys.lo + i * ys.step).toFixed(2);
      out.push({ v, label: ys.step < 1 ? v.toFixed(1) : String(v) });
    }
    return out;
  }

  /** Draw the chart into `el` at its real pixel width. Saves point positions on el._pts for tapping. */
  /**
   * Draw the chart into `el` at its real pixel width.
   * cgm (optional): CGM points [{id, v}] to draw as a soft trace BEHIND the readings.
   */
  function draw(el, readings, win, events, cgm, fit) {
    cgm = cgm || [];
    const W = Math.max(260, el.clientWidth || 320);
    events = (events || []).filter(e => e.id >= win.axisStart && e.id <= win.axisEnd);
    const m = { l: 40, r: 14, t: 12, b: 28 };
    const iw = W - m.l - m.r;
    // Place meal/activity badges first: each takes the first row with room, up to 3 rows
    const evX = t => m.l + ((t - win.axisStart) / (win.axisEnd - win.axisStart)) * iw;
    const rowLast = [-99, -99, -99];
    const evRows = events.map(e => {
      const x = evX(e.id);
      let row = rowLast.findIndex(lx => x - lx >= 20);
      if (row < 0) row = rowLast.indexOf(Math.min(...rowLast));
      rowLast[row] = x;
      return row;
    });
    const rowsUsed = events.length ? Math.max(...evRows) + 1 : 0;
    if (rowsUsed) m.t = 8 + rowsUsed * 21 + 8;
    const ih = 190;
    const H = m.t + ih + m.b;
    el._pts = [];

    if (!readings.length && !events.length && !cgm.length) {
      el.classList.remove('dense');
      el.innerHTML = '<div class="chart-empty">' + (win.title === 'Today' ? 'No readings today yet' : 'No readings in this range yet') + '</div>';
      return;
    }

    const scaleOn = readings.concat(cgm.map(p => ({ value: p.v })));
    const ys = yScale(scaleOn.length ? scaleOn : [{ value: U.lo() }, { value: U.hi() }], fit);
    const X = t => m.l + ((t - win.axisStart) / (win.axisEnd - win.axisStart)) * iw;
    const Y = v => m.t + (1 - (v - ys.lo) / (ys.hi - ys.lo)) * ih;
    const yLo = Y(U.num(U.lo())), yHi = Y(U.num(U.hi()));

    let s = '';
    s += `<rect class="c-band" x="${m.l}" y="${yHi}" width="${iw}" height="${yLo - yHi}"/>`;
    for (const { v, label } of yTicks(ys)) {
      s += `<line class="c-grid" x1="${m.l}" x2="${W - m.r}" y1="${Y(v)}" y2="${Y(v)}"/>`;
      s += `<text class="c-tick" x="${m.l - 6}" y="${Y(v) + 4}" text-anchor="end">${label}</text>`;
    }
    const ticks = (W < 360 && win.ticks.length === 5) ? win.ticks.filter((_, i) => i % 2 === 0) : win.ticks;
    for (const k of ticks) {
      const x = X(k.t);
      const anchor = x - m.l < 18 ? 'start' : (m.l + iw) - x < 18 ? 'end' : 'middle';
      s += `<line class="c-axis" x1="${x}" x2="${x}" y1="${m.t + ih}" y2="${m.t + ih + 4}"/>`;
      s += `<text class="c-tick" x="${x}" y="${H - 8}" text-anchor="${anchor}">${k.label}</text>`;
    }
    if (win.axisEnd > win.end + HOUR) {
      const xn = X(win.end);
      s += `<line class="c-now" x1="${xn}" x2="${xn}" y1="${m.t}" y2="${m.t + ih}"/>`;
    }
    s += `<line class="c-axis" x1="${m.l}" x2="${W - m.r}" y1="${m.t + ih}" y2="${m.t + ih}"/>`;
    if (cgm.length) s += cgmTrace(cgm, X, Y);
    if (readings.length > 1) {
      const d = readings.map((r, i) => (i ? 'L' : 'M') + X(r.id).toFixed(1) + ' ' + Y(U.num(r.value)).toFixed(1)).join('');
      s += `<path class="c-line" d="${d}"/>`;
    }
    const rad = readings.length > 60 ? 2.6 : 3.8;
    for (const r of readings) {
      const x = X(r.id), y = Y(U.num(r.value));
      s += `<circle class="${U.isOut(r.value) ? 'c-pt-out' : 'c-pt'}" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${rad}"/>`;
      el._pts.push({ x, y, r });
    }
    // Meal (M) and activity (A) markers along the top; close ones alternate rows
    events.forEach((e, i) => {
      const x = X(e.id);
      const cy = 11 + evRows[i] * 21;
      const cls = e.kind === 'meal' ? 'meal' : 'act';
      s += `<line class="c-ev-line ${cls}" x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${cy + 8}" y2="${m.t + ih}"/>`;
      s += `<circle class="c-ev ${cls}" cx="${x.toFixed(1)}" cy="${cy}" r="9"/>`;
      s += `<text class="c-ev-t" x="${x.toFixed(1)}" y="${cy + 4}" text-anchor="middle">${e.kind === 'meal' ? 'M' : 'A'}</text>`;
      el._pts.push({ x, y: cy, ev: e });
    });
    s += `<circle class="c-sel" r="7" cx="-20" cy="-20"/>`;

    el.classList.toggle('dense', readings.length > 60);
    el.classList.toggle('has-events', events.length > 0);
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true">${s}</svg><div class="c-tip" hidden></div>`;
  }

  /**
   * CGM trace: split where the sensor had no data for more than 20 minutes.
   * Where points are denser than the screen can show (30/60/90 days), each
   * pixel column becomes a low-to-high band instead of a jagged line.
   */
  function cgmTrace(pts, X, Y) {
    const GAP = 20 * 60000;
    const segs = [];
    // one trace per device, so two overlapping sensors never zigzag into each other
    const bySrc = new Map();
    for (const p of pts) { if (!bySrc.has(p.src)) bySrc.set(p.src, []); bySrc.get(p.src).push(p); }
    for (const list of bySrc.values()) {
      let cur = [];
      for (const p of list) {
        if (cur.length && p.id - cur[cur.length - 1].id > GAP) { segs.push(cur); cur = []; }
        cur.push(p);
      }
      if (cur.length) segs.push(cur);
    }
    let out = '';
    for (const seg of segs) {
      const x0 = X(seg[0].id), x1 = X(seg[seg.length - 1].id);
      if (seg.length > Math.max(2, (x1 - x0) * 1.5)) {
        // band: min and max per pixel column
        const cols = new Map();
        for (const p of seg) {
          const px = Math.round(X(p.id)), v = U.num(p.v);
          const c = cols.get(px);
          if (c) { if (v < c.lo) c.lo = v; if (v > c.hi) c.hi = v; } else cols.set(px, { lo: v, hi: v });
        }
        const xs = [...cols.keys()].sort((a, b) => a - b);
        const top = xs.map(x => x + ',' + Y(cols.get(x).hi).toFixed(1));
        const bot = xs.slice().reverse().map(x => x + ',' + (Y(cols.get(x).lo) + 0.8).toFixed(1));
        out += `<polygon class="c-cgm-band src-${seg[0].src}" points="${top.concat(bot).join(' ')}"/>`;
      } else if (seg.length > 1) {
        out += `<path class="c-cgm src-${seg[0].src}" d="${seg.map((p, i) => (i ? 'L' : 'M') + X(p.id).toFixed(1) + ' ' + Y(U.num(p.v)).toFixed(1)).join('')}"/>`;
      } else {
        out += `<circle class="c-cgm-dot" cx="${X(seg[0].id).toFixed(1)}" cy="${Y(U.num(seg[0].v)).toFixed(1)}" r="1.6"/>`;
      }
    }
    return out;
  }

  window.SugarHistory = { TAGS, tagLabel, windowFor, inWindow, stats, patterns, yScale, yTicks, draw, fmtTime, fmtDay };
})();
