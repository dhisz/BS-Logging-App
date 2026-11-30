/* history.js — time windows, stats and the line chart for the History screen.
   Target range 70–180 mg/dL (common default). */
(function () {
  'use strict';

  const TARGET_LO = 70;
  const TARGET_HI = 180;
  const DAY = 86400000;
  const HOUR = 3600000;

  const fmtDay = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
  const fmtWeekday = new Intl.DateTimeFormat(undefined, { weekday: 'short' });
  const fmtHour = new Intl.DateTimeFormat(undefined, { hour: 'numeric' });
  const fmtTime = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

  function midnight(t) { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); }
  function addDays(t, n) { const d = new Date(t); d.setDate(d.getDate() + n); return d.getTime(); }

  /**
   * Describe a History view.
   * range: 'today' | 7 | 30 | 60 | 90
   * Returns { start, end, axisStart, axisEnd, ticks:[{t,label}], title, fileTag, pointLabel }
   *  - start/end: which readings are included
   *  - axisStart/axisEnd: the chart's time axis
   */
  function windowFor(range, now) {
    now = now || Date.now();
    if (range === 'today') {
      const s = midnight(now);
      const e = addDays(s, 1);
      const ticks = [0, 6, 12, 18, 24].map(h => {
        const t = s + h * HOUR;
        return { t, label: h === 24 ? '' : fmtHour.format(new Date(t)) };
      }).filter(k => k.label);
      return { start: s, end: now, axisStart: s, axisEnd: e, ticks, title: 'Today', fileTag: 'today', pointLabel: fmtTime };
    }
    if (range === 7) {
      const s = addDays(midnight(now), -6);          // today + previous 6 calendar days
      const e = addDays(midnight(now), 1);
      const ticks = [];
      for (let i = 0; i < 7; i++) {
        const day = addDays(s, i);
        ticks.push({ t: day + 12 * HOUR, label: fmtWeekday.format(new Date(day)) });
      }
      return { start: s, end: now, axisStart: s, axisEnd: e, ticks, title: 'Last 7 days', fileTag: 'last-7-days', pointLabel: fmtDay };
    }
    const days = Number(range);
    const s = now - days * DAY;
    const ticks = [];
    for (let i = 0; i <= 4; i++) {
      const t = s + (i / 4) * (now - s);
      ticks.push({ t, label: fmtDay.format(new Date(t)) });
    }
    return { start: s, end: now, axisStart: s, axisEnd: now, ticks, title: 'Last ' + days + ' days', fileTag: 'last-' + days + '-days', pointLabel: fmtDay };
  }

  /** Readings (oldest first) inside the window. */
  function inWindow(readings, win) {
    return readings.filter(r => r.id >= win.start && r.id <= win.end + 60000);
  }

  /** Count, average, lowest, highest, standard deviation, % in target. */
  function stats(readings) {
    const n = readings.length;
    if (!n) return { n: 0 };
    let sum = 0, lo = readings[0], hi = readings[0], inRange = 0;
    for (const r of readings) {
      sum += r.value;
      if (r.value < lo.value) lo = r;
      if (r.value > hi.value) hi = r;
      if (r.value >= TARGET_LO && r.value <= TARGET_HI) inRange++;
    }
    const mean = sum / n;
    let sd = null;
    if (n >= 2) {
      let ss = 0;
      for (const r of readings) ss += (r.value - mean) ** 2;
      sd = Math.sqrt(ss / (n - 1));          // sample standard deviation
    }
    return { n, mean, min: lo, max: hi, sd, pctInRange: (inRange / n) * 100 };
  }

  /** Shared y-axis scale for the screen chart and the PDF chart. */
  function yScale(readings) {
    const vals = readings.map(r => r.value);
    const vmin = Math.min(...vals), vmax = Math.max(...vals);
    const lo = Math.max(0, Math.min(50, Math.floor((vmin - 10) / 25) * 25));
    const hi = Math.max(250, Math.ceil((vmax + 10) / 50) * 50);
    return { lo, hi, step: (hi - lo) > 300 ? 100 : 50 };
  }

  /** Draw the chart into `el` at its real pixel width. */
  function draw(el, readings, win) {
    const W = Math.max(260, el.clientWidth || 320);
    const H = 230;
    const m = { l: 40, r: 14, t: 12, b: 28 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;

    if (!readings.length) {
      el.classList.remove('dense');
      el.innerHTML = '<div class="chart-empty">' + (win.title === 'Today' ? 'No readings today yet' : 'No readings in this range yet') + '</div>';
      return;
    }

    const ys = yScale(readings);
    const X = t => m.l + ((t - win.axisStart) / (win.axisEnd - win.axisStart)) * iw;
    const Y = v => m.t + (1 - (v - ys.lo) / (ys.hi - ys.lo)) * ih;

    let s = '';
    s += `<rect class="c-band" x="${m.l}" y="${Y(TARGET_HI)}" width="${iw}" height="${Y(TARGET_LO) - Y(TARGET_HI)}"/>`;
    for (let v = Math.ceil(ys.lo / ys.step) * ys.step; v <= ys.hi; v += ys.step) {
      s += `<line class="c-grid" x1="${m.l}" x2="${W - m.r}" y1="${Y(v)}" y2="${Y(v)}"/>`;
      s += `<text class="c-tick" x="${m.l - 6}" y="${Y(v) + 4}" text-anchor="end">${v}</text>`;
    }
    // On narrow phones, thin out 30/60/90 date labels
    const ticks = (W < 360 && win.ticks.length === 5) ? win.ticks.filter((_, i) => i % 2 === 0) : win.ticks;
    for (const k of ticks) {
      const x = X(k.t);
      const anchor = x - m.l < 18 ? 'start' : (m.l + iw) - x < 18 ? 'end' : 'middle';
      s += `<line class="c-axis" x1="${x}" x2="${x}" y1="${m.t + ih}" y2="${m.t + ih + 4}"/>`;
      s += `<text class="c-tick" x="${x}" y="${H - 8}" text-anchor="${anchor}">${k.label}</text>`;
    }
    // "now" marker on Today / 7-day charts, where the axis runs past the present
    if (win.axisEnd > win.end + HOUR) {
      const xn = X(win.end);
      s += `<line class="c-now" x1="${xn}" x2="${xn}" y1="${m.t}" y2="${m.t + ih}"/>`;
    }
    s += `<line class="c-axis" x1="${m.l}" x2="${W - m.r}" y1="${m.t + ih}" y2="${m.t + ih}"/>`;
    if (readings.length > 1) {
      const d = readings.map((r, i) => (i ? 'L' : 'M') + X(r.id).toFixed(1) + ' ' + Y(r.value).toFixed(1)).join('');
      s += `<path class="c-line" d="${d}"/>`;
    }
    const rad = readings.length > 60 ? 2.6 : 3.8;
    for (const r of readings) {
      const out = r.value < TARGET_LO || r.value > TARGET_HI;
      s += `<circle class="${out ? 'c-pt-out' : 'c-pt'}" cx="${X(r.id).toFixed(1)}" cy="${Y(r.value).toFixed(1)}" r="${rad}"><title>${r.value} mg/dL, ${win.pointLabel.format(new Date(r.id))}</title></circle>`;
    }

    el.classList.toggle('dense', readings.length > 60);
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true">${s}</svg>`;
  }

  window.SugarHistory = { TARGET_LO, TARGET_HI, windowFor, inWindow, stats, yScale, draw };
})();
