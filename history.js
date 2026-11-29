/* history.js — stats and the line chart for the History screen.
   Target range 70–180 mg/dL (common default). */
(function () {
  'use strict';

  const TARGET_LO = 70;
  const TARGET_HI = 180;
  const DAY = 86400000;

  /** Readings (oldest first) whose time falls in the last `days` days. */
  function inLastDays(readings, days, now) {
    const t0 = (now || Date.now()) - days * DAY;
    return readings.filter(r => r.id >= t0);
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

  const fmtDay = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });

  /** Draw the chart into `el` at its real pixel width. */
  function draw(el, readings, days, now) {
    const end = now || Date.now();
    const start = end - days * DAY;
    const W = Math.max(260, el.clientWidth || 320);
    const H = 230;
    const m = { l: 40, r: 12, t: 12, b: 28 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;

    if (!readings.length) {
      el.innerHTML = '<div class="chart-empty">No readings in this range yet</div>';
      return;
    }

    const vals = readings.map(r => r.value);
    const vmin = Math.min(...vals), vmax = Math.max(...vals);
    const yLo = Math.max(0, Math.min(50, Math.floor((vmin - 10) / 25) * 25));
    const yHi = Math.max(250, Math.ceil((vmax + 10) / 50) * 50);
    const step = (yHi - yLo) > 300 ? 100 : 50;

    const X = t => m.l + ((t - start) / (end - start)) * iw;
    const Y = v => m.t + (1 - (v - yLo) / (yHi - yLo)) * ih;

    let s = '';
    // target band
    s += `<rect class="c-band" x="${m.l}" y="${Y(TARGET_HI)}" width="${iw}" height="${Y(TARGET_LO) - Y(TARGET_HI)}"/>`;
    // y grid + labels
    for (let v = Math.ceil(yLo / step) * step; v <= yHi; v += step) {
      s += `<line class="c-grid" x1="${m.l}" x2="${W - m.r}" y1="${Y(v)}" y2="${Y(v)}"/>`;
      s += `<text class="c-tick" x="${m.l - 6}" y="${Y(v) + 4}" text-anchor="end">${v}</text>`;
    }
    // x labels
    const nTicks = W < 360 ? 3 : 4;
    for (let i = 0; i <= nTicks; i++) {
      const t = start + (i / nTicks) * (end - start);
      const anchor = i === 0 ? 'start' : i === nTicks ? 'end' : 'middle';
      s += `<line class="c-axis" x1="${X(t)}" x2="${X(t)}" y1="${m.t + ih}" y2="${m.t + ih + 4}"/>`;
      s += `<text class="c-tick" x="${X(t)}" y="${H - 8}" text-anchor="${anchor}">${fmtDay.format(new Date(t))}</text>`;
    }
    s += `<line class="c-axis" x1="${m.l}" x2="${W - m.r}" y1="${m.t + ih}" y2="${m.t + ih}"/>`;
    // line
    if (readings.length > 1) {
      const d = readings.map((r, i) => (i ? 'L' : 'M') + X(r.id).toFixed(1) + ' ' + Y(r.value).toFixed(1)).join('');
      s += `<path class="c-line" d="${d}"/>`;
    }
    // points
    const rad = readings.length > 60 ? 2.6 : 3.6;
    for (const r of readings) {
      const out = r.value < TARGET_LO || r.value > TARGET_HI;
      s += `<circle class="${out ? 'c-pt-out' : 'c-pt'}" cx="${X(r.id).toFixed(1)}" cy="${Y(r.value).toFixed(1)}" r="${rad}"><title>${r.value} mg/dL, ${fmtDay.format(new Date(r.id))}</title></circle>`;
    }

    el.classList.toggle('dense', readings.length > 60);
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true">${s}</svg>`;
  }

  window.SugarHistory = { TARGET_LO, TARGET_HI, inLastDays, stats, draw };
})();
