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
  const fmtMonthYear = new Intl.DateTimeFormat(undefined, { month: 'short', year: 'numeric' });
  const fmtHour = new Intl.DateTimeFormat(undefined, { hour: 'numeric' });
  const fmtTime = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

  function midnight(t) { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); }
  function addDays(t, n) { const d = new Date(t); d.setDate(d.getDate() + n); return d.getTime(); }

  /**
   * Describe a History view. range: 'today' | 7 | 30 | 60 | 90
   * start/end = which readings count; axisStart/axisEnd = the chart's time axis.
   */
  /** firstT: time of the first reading or meal/activity (only used by 'record'). */
  function windowFor(range, now, firstT) {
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
    if (range === 'record') {
      // Whole record: from the day of the first reading or meal/activity to now
      const first = midnight(firstT || now);
      const span = (now - first) / DAY;
      if (span < 7) {                                   // a few days of data: show it like 7 days
        const w = windowFor(7, now);
        return Object.assign(w, { title: 'All readings', fileTag: 'all-readings' });
      }
      const long = span > 200;                          // past ~6 months, label months with the year
      const fmt = long ? fmtMonthYear : fmtDay;
      const ticks = [];
      for (let i = 0; i <= 4; i++) {
        const t = first + (i / 4) * (now - first);
        ticks.push({ t, label: fmt.format(new Date(t)) });
      }
      return { start: first, end: now, axisStart: first, axisEnd: now, ticks, title: 'All readings', fileTag: 'all-readings' };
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
    // Carbs: meals with carbs become bars (tap for details) instead of M badges
    const cp = carbPlan(events, win);
    if (cp) events = events.filter(e => !(e.kind === 'meal' && e.carbs > 0));
    const m = { l: 40, r: (cp && !cp.strip) ? 38 : 14, t: 12, b: 28 };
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
    const LANE = cp && cp.strip ? 70 : 0;
    const H = m.t + ih + m.b + LANE;
    el._pts = [];

    if (!readings.length && !events.length && !cgm.length && !cp) {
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
      s += `<text class="c-tick" x="${x}" y="${H - LANE - 8}" text-anchor="${anchor}">${k.label}</text>`;
    }
    if (win.axisEnd > win.end + HOUR) {
      const xn = X(win.end);
      s += `<line class="c-now" x1="${xn}" x2="${xn}" y1="${m.t}" y2="${m.t + ih}"/>`;
    }
    s += `<line class="c-axis" x1="${m.l}" x2="${W - m.r}" y1="${m.t + ih}" y2="${m.t + ih}"/>`;
    if (cp) s += carbSvg(cp, X, m, ih, W, H, LANE, el._pts);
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
    return cp;
  }


  // ---------- Carbs on the chart (v9.2) ----------
  // Settings: carbView 'standard' | 'combined' | 'strip' | 'off'
  //           carbScale 'auto' | 'custom', carbMaxMeal / carbMaxDay (grams)
  const MEAL_STEPS = [30, 60, 90, 120, 150, 200, 300, 400];
  const DAY_STEPS = [100, 150, 200, 250, 300, 400, 500, 600, 800, 1000];
  const niceUp = (v, steps) => steps.find(x => x >= v) || Math.ceil(v / 100) * 100;
  const dayStart = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };

  /** Carbs per day: [{t (midnight), g, n}] in time order. */
  function carbDays(meals) {
    const m = new Map();
    for (const e of meals) {
      const k = dayStart(e.id);
      const d = m.get(k) || { t: k, g: 0, n: 0 };
      d.g += e.carbs; d.n++;
      m.set(k, d);
    }
    return [...m.values()].sort((a, b) => a.t - b.t);
  }

  /** What to draw for this window, or null when carbs are off or none were logged. */
  function carbPlan(events, win) {
    const st = window.SugarSettings.get();
    const view = st.carbView || 'standard';
    if (view === 'off') return null;
    const meals = (events || []).filter(e => e.kind === 'meal' && e.carbs > 0 && e.id >= win.axisStart && e.id <= win.axisEnd);
    if (!meals.length) return null;
    const span = (win.axisEnd - win.axisStart) / DAY;
    const days = carbDays(meals);
    const useDay = view === 'combined' || span > 8;     // meal bars get too thin past a week
    const useMeal = view === 'combined' || span <= 8;
    const unit = useDay ? 'day' : 'meal';
    const custom = st.carbScale === 'custom' ? Number(unit === 'day' ? st.carbMaxDay : st.carbMaxMeal) : 0;
    const max = custom > 0 ? custom
      : useDay ? niceUp(Math.max(...days.map(d => d.g)), DAY_STEPS)
      : niceUp(Math.max(...meals.map(e => e.carbs)), MEAL_STEPS);
    return { view, strip: view === 'strip', meals, days, useDay, useMeal, unit, max, custom: custom > 0,
             span, labels: span <= 1.5 };
  }

  /** Suggested fixed scale from the last 30 days of meals (for Settings). */
  function carbSuggest(events) {
    const since = Date.now() - 30 * DAY;
    const meals = (events || []).filter(e => e.kind === 'meal' && e.carbs > 0 && e.id >= since);
    if (meals.length < 3) return null;
    const p90 = a => { const b = a.slice().sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(b.length * 0.9))]; };
    return {
      meal: niceUp(p90(meals.map(e => e.carbs)) * 1.2, MEAL_STEPS),
      day: niceUp(p90(carbDays(meals).map(d => d.g)) * 1.2, DAY_STEPS),
      n: meals.length
    };
  }

  /** Carb scale ticks: round steps (about 4 behind the chart, 2 in the strip),
      plus the top number when it isn't a step. Returns grams, bottom to top. */
  function carbTicks(max, zonePx) {
    const want = zonePx >= 60 ? 4 : 2;
    const STEPS = [5, 10, 15, 20, 25, 30, 40, 50, 75, 100, 150, 200, 250, 300, 500];
    // Prefer a step that divides the top number evenly (150 → 50, 100, 150)
    const [lo, hi] = want === 4 ? [3, 5] : [2, 3];
    const even = STEPS.filter(x => max % x === 0 && max / x >= lo && max / x <= hi)
      .sort((a, b) => Math.abs(max / a - want) - Math.abs(max / b - want) || b - a);
    const step = even[0] || STEPS.find(x => max / x <= want) || 500;
    const out = [];
    for (let g = step; g <= max + 0.001; g += step) out.push(g);
    const minGap = 12 * max / zonePx;                    // keep labels 12 px apart
    if (out[out.length - 1] !== max) {
      if (max - out[out.length - 1] < minGap) out.pop();
      out.push(max);
    }
    return out;
  }

  /** SVG for the carb bars. Bars use the bottom 40% of the chart (or their own strip). */
  function carbSvg(p, X, m, ih, W, H, LANE, pts) {
    const base = p.strip ? H - 8 : m.t + ih;
    const zone = p.strip ? LANE - 24 : ih * 0.4;
    const xr = W - m.r;
    const Yc = g => base - (Math.min(g, p.max) / p.max) * zone;
    const over = (x, y) => `<path class="c-carb-over" d="M${(x - 4).toFixed(1)} ${(y - 2).toFixed(1)}h8l-4 -6z"/>`;
    const tick = (y, label) => p.strip
      ? `<text class="c-tick c-carb-tick" x="${m.l - 6}" y="${(y + 4).toFixed(1)}" text-anchor="end">${label}</text>`
      : `<text class="c-tick c-carb-tick" x="${xr + 5}" y="${(y + 4).toFixed(1)}" text-anchor="start">${label}</text>`;
    let out = '';
    if (p.strip) {
      out += `<line class="c-axis" x1="${m.l}" x2="${xr}" y1="${base}" y2="${base}"/>`;
      out += `<text class="c-carb-title" x="${m.l}" y="${(base - zone - 8).toFixed(1)}">Carbs (g per ${p.unit})</text>`;
    } else {
      out += `<line class="c-carb-top" x1="${m.l}" x2="${xr}" y1="${Yc(p.max)}" y2="${Yc(p.max)}"/>`;
    }
    for (const g of carbTicks(p.max, zone)) {
      out += tick(Yc(g), g + 'g');
      out += p.strip
        ? `<line class="c-carb-mark" x1="${m.l - 3}" x2="${m.l}" y1="${Yc(g).toFixed(1)}" y2="${Yc(g).toFixed(1)}"/>`
        : `<line class="c-carb-mark" x1="${xr}" x2="${xr + 3}" y1="${Yc(g).toFixed(1)}" y2="${Yc(g).toFixed(1)}"/>`;
    }
    if (!p.strip) out += `<line class="c-carb-mark" x1="${xr}" x2="${xr}" y1="${Yc(p.max).toFixed(1)}" y2="${base}"/>`;
    if (p.useDay) {
      const cls = p.useMeal ? 'c-carb-day faint' : 'c-carb-day';
      for (const d of p.days) {
        // Gap between days only when days are wide enough; on long records each day is ~1 px
        const x0 = X(d.t), x1 = X(d.t + DAY), pad = x1 - x0 > 6 ? (x1 - x0) * 0.08 : 0;
        const a = Math.max(m.l, x0 + pad), b = Math.min(xr, Math.max(x1 - pad, x0 + pad + 1));
        if (b <= a) continue;
        const y = Yc(d.g);
        out += `<rect class="${cls}" x="${a.toFixed(1)}" y="${y.toFixed(1)}" width="${(b - a).toFixed(1)}" height="${(base - y).toFixed(1)}"/>`;
        out += `<line class="c-carb-cap" x1="${a.toFixed(1)}" x2="${b.toFixed(1)}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}"/>`;
        if (d.g > p.max) out += over((a + b) / 2, y);
        if (b - a > 30 && !p.useMeal) out += `<text class="c-carb-lbl" x="${((a + b) / 2).toFixed(1)}" y="${(y - 4).toFixed(1)}" text-anchor="middle">${d.g}</text>`;
        if (!p.useMeal) pts.push({ x: (a + b) / 2, y, day: d });
      }
    }
    if (p.useMeal) {
      const bw = p.span <= 1.5 ? 14 : p.span <= 8 ? 5 : 2;
      for (const e of p.meals) {
        const x = X(e.id), y = Yc(e.carbs);
        out += `<rect class="c-carb-meal" x="${(x - bw / 2).toFixed(1)}" y="${y.toFixed(1)}" width="${bw}" height="${(base - y).toFixed(1)}" rx="${bw > 3 ? 1.5 : 0}"/>`;
        if (e.carbs > p.max) out += over(x, y);
        if (p.labels) out += `<text class="c-carb-lbl" x="${x.toFixed(1)}" y="${(y - (e.carbs > p.max ? 10 : 4)).toFixed(1)}" text-anchor="middle">${e.carbs}g</text>`;
        pts.push({ x, y, ev: e });
      }
    }
    return out;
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

  window.SugarHistory = { TAGS, tagLabel, windowFor, inWindow, stats, patterns, yScale, yTicks, draw, fmtTime, fmtDay, carbPlan, carbSuggest, carbTicks };
})();
