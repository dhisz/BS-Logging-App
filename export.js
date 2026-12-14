/* export.js — builds CSV and PDF files on the phone and hands them to the
   phone's share menu (Mail, Messages, Drive, Files, Print...). If the browser
   can't share files, the file downloads instead. Nothing is uploaded anywhere. */
(function () {
  'use strict';

  const U = window.SugarUnits;
  const pad = n => String(n).padStart(2, '0');
  const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const hm = d => pad(d.getHours()) + ':' + pad(d.getMinutes());
  const fmtLong = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  const fmtTime = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

  function fileBase(win) {
    return 'blood-sugar_' + win.fileTag + '_' + ymd(new Date());
  }

  // ---------- CSV (both units, so any doctor or spreadsheet can use it) ----------
  // Quote a CSV field when it holds a comma, quote or line break.
  const q = v => { v = v == null ? '' : String(v); return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };

  /** Readings and (optionally) meals & activity, in time order, in one file.
      Older versions of the app import the readings and simply skip the other rows. */
  function buildCSV(readings, win, events) {
    const H = window.SugarHistory;
    const E = window.SugarEvents;
    const rows = ['Date,Time,Reading (mg/dL),Reading (mmol/L),Tag,Timestamp,Entry,Type,Description,Carbs (g),Minutes'];
    const all = readings.concat(events || []).sort((a, b) => a.id - b.id);
    all.forEach(r => {
      const d = new Date(r.id);
      if (r.kind) {
        rows.push([ymd(d), hm(d), '', '', '', r.timestamp, r.kind === 'meal' ? 'Meal' : 'Activity',
          E.typeLabel(r), q(r.text || ''), r.carbs || '', r.minutes || ''].join(','));
      } else {
        rows.push([ymd(d), hm(d), r.value, (r.value / 18).toFixed(1), H.tagLabel(r.tag), r.timestamp, 'Reading', '', '', '', ''].join(','));
      }
    });
    const blob = new Blob([rows.join('\r\n') + '\r\n'], { type: 'text/csv' });
    return { blob, name: fileBase(win) + '.csv', type: 'text/csv' };
  }

  // ---------- PDF ----------
  /**
   * cgm (optional): CGM points to draw behind the readings on the chart. The app
   * passes them only when "Show CGM" is on. They are never used in the stats,
   * patterns or tables.
   */
  function buildPDF(readings, win, st, pat, events, cgm, fit) {
    cgm = cgm || [];
    events = events || [];
    const E = window.SugarEvents;
    const JsPDF = window.jspdf && window.jspdf.jsPDF;
    if (!JsPDF) throw new Error('PDF library not loaded yet');
    const H = window.SugarHistory;
    const doc = new JsPDF({ unit: 'pt', format: 'letter' });
    const PW = doc.internal.pageSize.getWidth();
    const PH = doc.internal.pageSize.getHeight();
    const M = 48;
    const TEAL = [15, 118, 110], INK = [16, 42, 42], MUTED = [91, 107, 107], LINE = [213, 221, 221], RED = [180, 35, 24];
    const now = win.end, start = win.start;
    const UL = U.label(), RT = U.rangeText().replace('–', '-');
    // Built-in PDF fonts only cover basic Latin: swap special spaces/dashes.
    const T = (txt, x, yy, opt) => doc.text(String(txt).replace(/[   ]/g, ' ').replace(/[–—]/g, '-'), x, yy, opt);

    // Title
    doc.setFont('helvetica', 'bold'); doc.setFontSize(20); doc.setTextColor(...TEAL);
    T('Blood Sugar Log', M, M + 6);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(11); doc.setTextColor(...MUTED);
    T(win.title === 'Today'
      ? 'Today: ' + fmtLong.format(new Date(now))
      : win.title + ': ' + fmtLong.format(new Date(start)) + ' to ' + fmtLong.format(new Date(now)), M, M + 26);
    T('Name: ______________________________', PW - M, M + 26, { align: 'right' });

    // Stats boxes
    const items = [
      ['Readings', String(st.n)],
      ['Average', st.n ? U.show(st.mean) : '-'],
      ['Lowest', st.n ? U.show(st.min.value) : '-'],
      ['Highest', st.n ? U.show(st.max.value) : '-'],
      ['Spread (SD)', st.sd == null ? '-' : (U.isMmol() ? (st.sd / 18).toFixed(1) : String(Math.round(st.sd)))],
      ['In range ' + RT, st.n ? Math.round(st.pctInRange) + '%' : '-']
    ];
    let y = M + 48;
    const bw = (PW - 2 * M - 5 * 8) / 6, bh = 52;
    items.forEach((it, i) => {
      const x = M + i * (bw + 8);
      doc.setDrawColor(...LINE); doc.setLineWidth(0.8); doc.roundedRect(x, y, bw, bh, 6, 6, 'S');
      doc.setFontSize(8.5); doc.setTextColor(...MUTED); T(it[0], x + 8, y + 15);
      doc.setFont('helvetica', 'bold'); doc.setFontSize(17); doc.setTextColor(...INK); T(it[1], x + 8, y + 40);
      doc.setFont('helvetica', 'normal');
    });
    doc.setFontSize(8.5); doc.setTextColor(...MUTED);
    T('All values in ' + UL + '. Target range ' + RT + ' ' + UL + '.', M, y + bh + 14);

    // Patterns (averages by time of day and by meal tag)
    y += bh + 32;
    if (pat && st.n) {
      const line = (label, groups) => {
        const parts = groups.filter(g => g.n).map(g => g.label + ' ' + U.show(g.mean) + ' (' + g.n + ')');
        if (!parts.length) return;
        doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(...INK);
        T(label, M, y);
        doc.setFont('helvetica', 'normal'); doc.setTextColor(...MUTED);
        T(parts.join('   ·   '), M + 118, y);
        y += 14;
      };
      line('Average by time of day', pat.byTime);
      if (pat.anyTags) line('Average by meal tag', pat.byTag);
      if (pat.anyEvents) line('Food & activity', pat.byEvent);
      doc.setFontSize(7.5); doc.setTextColor(...MUTED);
      T('Number of readings in brackets. Morning 5-11 am, afternoon 11 am-5 pm, evening 5-10 pm, night 10 pm-5 am.' +
        (pat.anyEvents ? ' Food & activity: readings within 3 hours after each.' : ''), M, y);
      y += 20;
    }

    // Chart (vector)
    // Carbs (v9.2): same setting as the app's chart; meals with carbs become bars instead of M badges
    const cp = H.carbPlan(events, win);
    const badges = cp ? events.filter(e => !(e.kind === 'meal' && e.carbs > 0)) : events;
    const SH = cp && cp.strip ? 62 : 0;                // height of the separate carb strip
    if (badges.length) y += 26;   // room for the M / A markers
    const cx = M + 30, cw = PW - 2 * M - 30 - (cp && !cp.strip ? 26 : 0), ch = 180, cy = y;
    if (readings.length || cgm.length) {
      const ys = H.yScale(readings.concat(cgm.map(p => ({ value: p.v }))), fit);
      const X = t => cx + ((t - win.axisStart) / (win.axisEnd - win.axisStart)) * cw;
      const Y = v => cy + (1 - (v - ys.lo) / (ys.hi - ys.lo)) * ch;
      doc.setFillColor(224, 242, 240);
      doc.rect(cx, Y(U.num(U.hi())), cw, Y(U.num(U.lo())) - Y(U.num(U.hi())), 'F');
      doc.setFontSize(8); doc.setTextColor(...MUTED); doc.setDrawColor(...LINE); doc.setLineWidth(0.5);
      for (const { v, label } of H.yTicks(ys)) {
        doc.line(cx, Y(v), cx + cw, Y(v));
        T(label, cx - 6, Y(v) + 3, { align: 'right' });
      }
      win.ticks.forEach(k => {
        const x = X(k.t);
        T(k.label, x, cy + ch + 14, { align: x - cx < 14 ? 'left' : (cx + cw) - x < 14 ? 'right' : 'center' });
      });
      // CGM trace, behind the logged readings: one trace per device, broken at
      // gaps over 20 min; where points are denser than the page, a thin
      // low-to-high bar per 1-pt column. Lingo is dashed when both are present.
      if (cp) {
        const base = cp.strip ? cy + ch + 22 + SH - 6 : cy + ch;
        const zone = cp.strip ? SH - 22 : ch * 0.4;
        const Yc = g => base - (Math.min(g, cp.max) / cp.max) * zone;
        const xr = cx + cw;
        const MEAL = [194, 65, 12];
        doc.setFontSize(7); doc.setTextColor(...MEAL);
        doc.setDrawColor(214, 128, 88); doc.setLineWidth(0.5);
        H.carbTicks(cp.max, zone * 1.4).forEach(g => {       // PDF points ≈ 0.7 screen px
          if (cp.strip) { T(g + 'g', cx - 6, Yc(g) + 2.5, { align: 'right' }); doc.line(cx - 2, Yc(g), cx, Yc(g)); }
          else { T(g + 'g', xr + 4, Yc(g) + 2.5); doc.line(xr, Yc(g), xr + 2, Yc(g)); }
        });
        if (!cp.strip) doc.line(xr, Yc(cp.max), xr, base);
        if (cp.strip) {
          doc.setFont('helvetica', 'bold'); doc.setFontSize(7.5);
          T('Carbs (g per ' + cp.unit + ')', cx, base - zone - 6);
          doc.setFont('helvetica', 'normal');
          doc.setDrawColor(...LINE); doc.setLineWidth(0.5); doc.line(cx, base, xr, base);
        } else {
          doc.setDrawColor(236, 190, 168); doc.setLineWidth(0.4); doc.setLineDashPattern([1.5, 2], 0);
          doc.line(cx, Yc(cp.max), xr, Yc(cp.max)); doc.setLineDashPattern([], 0);
        }
        const over = (x, yy) => { doc.setFillColor(...MEAL); doc.triangle(x - 3, yy - 1.5, x + 3, yy - 1.5, x, yy - 6, 'F'); };
        if (cp.useDay) {
          cp.days.forEach(d => {
            const x0 = X(d.t), x1 = X(d.t + 86400000), pad = x1 - x0 > 4 ? (x1 - x0) * 0.08 : 0;
            const a = Math.max(cx, x0 + pad), b = Math.min(xr, Math.max(x1 - pad, x0 + pad + 0.7));
            if (b <= a) return;
            const yy = Yc(d.g);
            doc.setFillColor(...(cp.useMeal ? [251, 237, 229] : [246, 218, 202]));
            doc.rect(a, yy, b - a, base - yy, 'F');
            doc.setDrawColor(214, 128, 88); doc.setLineWidth(0.8); doc.line(a, yy, b, yy);
            if (d.g > cp.max) over((a + b) / 2, yy);
            if (b - a > 18 && !cp.useMeal) { doc.setFontSize(6.5); doc.setTextColor(...MEAL); T(String(d.g), (a + b) / 2, yy - 2.5, { align: 'center' }); }
          });
        }
        if (cp.useMeal) {
          const bw = cp.span <= 1.5 ? 8 : cp.span <= 8 ? 3 : 1.2;
          cp.meals.forEach(e => {
            const x = X(e.id), yy = Yc(e.carbs);
            doc.setFillColor(238, 176, 146);
            doc.rect(x - bw / 2, yy, bw, base - yy, 'F');
            if (e.carbs > cp.max) over(x, yy);
            if (cp.labels) { doc.setFontSize(6.5); doc.setTextColor(...MEAL); T(e.carbs + 'g', x, yy - (e.carbs > cp.max ? 7 : 2.5), { align: 'center' }); }
          });
        }
      }
      if (cgm.length) {
        const GAP = 20 * 60000;
        const bySrc = new Map();
        cgm.forEach(p => { if (!bySrc.has(p.src)) bySrc.set(p.src, []); bySrc.get(p.src).push(p); });
        for (const [src, list] of bySrc) {
          const segs = [];
          let cur = [];
          for (const p of list) {
            if (cur.length && p.id - cur[cur.length - 1].id > GAP) { segs.push(cur); cur = []; }
            cur.push(p);
          }
          if (cur.length) segs.push(cur);
          doc.setDrawColor(150, 136, 200);
          doc.setLineDashPattern(src === 'lingo' && bySrc.size > 1 ? [2.5, 1.8] : [], 0);
          for (const seg of segs) {
            const x0 = X(seg[0].id), x1 = X(seg[seg.length - 1].id);
            if (seg.length > Math.max(2, (x1 - x0) * 1.5)) {
              const cols = new Map();
              seg.forEach(p => {
                const px = Math.round(X(p.id)), v = U.num(p.v);
                const c = cols.get(px);
                if (c) { c.lo = Math.min(c.lo, v); c.hi = Math.max(c.hi, v); } else cols.set(px, { lo: v, hi: v });
              });
              doc.setLineWidth(1);
              for (const [px, c] of cols) doc.line(px, Y(c.hi), px, Y(c.lo) + 0.6);
            } else {
              doc.setLineWidth(0.9);
              for (let i = 1; i < seg.length; i++) doc.line(X(seg[i - 1].id), Y(U.num(seg[i - 1].v)), X(seg[i].id), Y(U.num(seg[i].v)));
            }
          }
        }
        doc.setLineDashPattern([], 0);
      }

      // Many readings (long records): thin, light line so the dots stay readable
      const dense = readings.length > 300;
      if (dense) { doc.setDrawColor(160, 205, 198); doc.setLineWidth(0.35); }
      else { doc.setDrawColor(...TEAL); doc.setLineWidth(1.2); }
      for (let i = 1; i < readings.length; i++) {
        doc.line(X(readings[i - 1].id), Y(U.num(readings[i - 1].value)), X(readings[i].id), Y(U.num(readings[i].value)));
      }
      readings.forEach(r => {
        doc.setFillColor(...(U.isOut(r.value) ? RED : TEAL));
        doc.circle(X(r.id), Y(U.num(r.value)), dense ? 1.2 : readings.length > 60 ? 1.8 : 2.6, 'F');
      });
      // Meal (M) and activity (A) markers along the top of the chart
      const rowLast = [-99, -99];
      badges.forEach(e => {
        const x = X(e.id);
        let row = rowLast.findIndex(lx => x - lx >= 12);
        if (row < 0) row = rowLast.indexOf(Math.min(...rowLast));
        rowLast[row] = x;
        const col = e.kind === 'meal' ? [194, 65, 12] : [37, 99, 235];
        const cyy = cy - 10 - row * 12;
        doc.setDrawColor(...col); doc.setLineWidth(0.4); doc.setLineDashPattern([1.5, 2], 0);
        doc.line(x, cyy + 5, x, cy + ch);
        doc.setLineDashPattern([], 0);
        doc.setFillColor(...col); doc.circle(x, cyy, 5, 'F');
        doc.setFont('helvetica', 'bold'); doc.setFontSize(6.5); doc.setTextColor(255, 255, 255);
        T(e.kind === 'meal' ? 'M' : 'A', x, cyy + 2.3, { align: 'center' });
        doc.setFont('helvetica', 'normal');
      });
      doc.setFontSize(8); doc.setTextColor(...MUTED);
      const ny = cy + ch + 30 + SH;
      T('Shaded band: target ' + RT + ' ' + UL + '. Red points are outside the target.' +
        (badges.some(e => e.kind === 'meal') ? ' M = meal' + (badges.some(e => e.kind === 'activity') ? ', A = activity.' : '.') : badges.length ? ' A = activity.' : '') +
        (fit ? ' Y axis zoomed to fit the readings.' : ''), cx, ny);
      let nl = ny;
      if (cp) {
        nl += 12;
        doc.setTextColor(194, 65, 12);
        T('Orange bars: carbs per ' + cp.unit + (cp.view === 'combined' ? ' (faint) with each meal inside' : '') +
          (cp.strip ? ', in the strip below the chart' : ', on the right-hand scale') +
          (cp.custom ? ' (fixed scale, top ' + cp.max + ' g; taller bars marked with a triangle).' : '.'), cx, nl);
      }
      if (cgm.length) {
        nl += 12;
        const names = [...new Set(cgm.map(p => p.src))].map(k => k === 'lingo' ? 'Lingo CGM' : 'Dexcom CGM');
        const style = names.length > 1 ? ' (Lingo dashed)' : '';
        doc.setTextColor(124, 107, 176);
        T('Purple trace: ' + names.join(' and ') + style + '. Shown on the chart only; not used in the stats, patterns or tables.', cx, nl);
      }
    }

    // Table
    y = cy + ch + SH + (cgm.length ? 68 : 56) + (cp ? 12 : 0);
    const cols = [M, M + 120, M + 205, M + 320, M + 420];
    const header = () => {
      doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(...INK);
      ['Date', 'Time', 'Reading (' + UL + ')', 'Meal tag', 'Note'].forEach((h, i) => T(h, cols[i], y));
      doc.setDrawColor(...LINE); doc.setLineWidth(0.8); doc.line(M, y + 6, PW - M, y + 6);
      doc.setFont('helvetica', 'normal');
      y += 22;
    };
    header();
    readings.forEach(r => {
      if (y > PH - M - 20) { doc.addPage(); y = M + 10; header(); }
      const d = new Date(r.id);
      const note = r.value < U.lo() ? 'Below ' + U.show(U.lo()) : r.value > U.hi() ? 'Above ' + U.show(U.hi()) : '';
      doc.setFontSize(10); doc.setTextColor(...INK);
      T(fmtLong.format(d), cols[0], y);
      T(fmtTime.format(d), cols[1], y);
      T(U.show(r.value), cols[2], y);
      T(H.tagLabel(r.tag), cols[3], y);
      if (note) { doc.setTextColor(...RED); T(note, cols[4], y); }
      y += 17;
    });
    if (!readings.length) { doc.setTextColor(...MUTED); T('No readings in this range.', M, y); y += 17; }

    // Meals & activity table
    if (events.length) {
      y += 18;
      if (y > PH - M - 60) { doc.addPage(); y = M + 10; }
      doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.setTextColor(...TEAL);
      T('Meals & activity', M, y); y += 20;
      const ecols = [M, M + 120, M + 205, M + 300];
      const eheader = () => {
        doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(...INK);
        ['Date', 'Time', 'Entry', 'Details'].forEach((h, i) => T(h, ecols[i], y));
        doc.setDrawColor(...LINE); doc.setLineWidth(0.8); doc.line(M, y + 6, PW - M, y + 6);
        doc.setFont('helvetica', 'normal');
        y += 22;
      };
      eheader();
      events.forEach(e => {
        if (y > PH - M - 20) { doc.addPage(); y = M + 10; eheader(); }
        const d = new Date(e.id);
        doc.setFontSize(10); doc.setTextColor(...INK);
        T(fmtLong.format(d), ecols[0], y);
        T(fmtTime.format(d), ecols[1], y);
        T(E.typeLabel(e), ecols[2], y);
        const det = [];
        if (e.text) det.push(e.text);
        if (e.carbs) det.push(e.carbs + ' g carbs');
        if (e.minutes) det.push(e.minutes + ' min');
        const lines = doc.splitTextToSize(det.join(', ').replace(/[\u2013\u2014]/g, '-'), PW - M - ecols[3]);
        doc.setTextColor(...MUTED);
        lines.slice(0, 2).forEach((ln, i) => T(ln, ecols[3], y + i * 12));
        y += 17 + Math.max(0, Math.min(lines.length, 2) - 1) * 12;
      });
    }

    // Footer on every page
    const pages = doc.getNumberOfPages();
    for (let p = 1; p <= pages; p++) {
      doc.setPage(p);
      doc.setFontSize(8); doc.setTextColor(...MUTED);
      T('Made with Sugar Log on ' + fmtLong.format(new Date()) + '. A personal logbook, not medical advice.', M, PH - 24);
      T('Page ' + p + ' of ' + pages, PW - M, PH - 24, { align: 'right' });
    }

    const blob = doc.output('blob');
    return { blob, name: fileBase(win) + '.pdf', type: 'application/pdf' };
  }

  // ---------- Share or download ----------
  /** A computer with a mouse/trackpad and no touch screen (e.g. a Mac):
      save straight to Downloads instead of opening the share menu. */
  function isComputer() {
    try {
      return window.matchMedia('(hover: hover) and (pointer: fine)').matches && !(navigator.maxTouchPoints > 0);
    } catch (e) { return false; }
  }

  async function deliver(f) {
    let file = null;
    try { file = new File([f.blob], f.name, { type: f.type }); } catch (e) { /* old browsers */ }
    if (!isComputer() && file && navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
        return 'shared';
      } catch (e) {
        if (e && e.name === 'AbortError') return 'cancelled';
      }
    }
    const url = URL.createObjectURL(f.blob);
    const a = document.createElement('a');
    a.href = url; a.download = f.name; a.rel = 'noopener';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    return 'downloaded';
  }

  window.SugarExport = { buildCSV, buildPDF, deliver, isComputer };
})();
