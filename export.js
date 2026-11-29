/* export.js — builds CSV and PDF files on the phone and hands them to the
   phone's share menu (Mail, Messages, Drive, Files, Print...). If the browser
   can't share files, the file downloads instead. Nothing is uploaded anywhere. */
(function () {
  'use strict';

  const pad = n => String(n).padStart(2, '0');
  const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const hm = d => pad(d.getHours()) + ':' + pad(d.getMinutes());
  const fmtLong = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  const fmtTime = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
  const fmtShort = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });

  function fileBase(days) {
    return 'blood-sugar_last-' + days + '-days_' + ymd(new Date());
  }

  // ---------- CSV ----------
  function buildCSV(readings, days) {
    const rows = ['Date,Time,Reading (mg/dL),Timestamp'];
    readings.forEach(r => {
      const d = new Date(r.id);
      rows.push([ymd(d), hm(d), r.value, r.timestamp].join(','));
    });
    const blob = new Blob([rows.join('\r\n') + '\r\n'], { type: 'text/csv' });
    return { blob, name: fileBase(days) + '.csv', type: 'text/csv' };
  }

  // ---------- PDF ----------
  function buildPDF(readings, days, st) {
    const JsPDF = window.jspdf && window.jspdf.jsPDF;
    if (!JsPDF) throw new Error('PDF library not loaded yet');
    const H = window.SugarHistory;
    const doc = new JsPDF({ unit: 'pt', format: 'letter' });
    const PW = doc.internal.pageSize.getWidth();
    const PH = doc.internal.pageSize.getHeight();
    const M = 48;
    const TEAL = [15, 118, 110], INK = [16, 42, 42], MUTED = [91, 107, 107], LINE = [213, 221, 221], RED = [180, 35, 24];
    const now = Date.now();
    const start = now - days * 86400000;
    // Built-in PDF fonts only cover basic Latin: swap special spaces/dashes.
    const T = (txt, x, yy, opt) => doc.text(String(txt).replace(/[\u202f\u00a0\u2009]/g, ' ').replace(/[\u2013\u2014]/g, '-'), x, yy, opt);

    // Title
    doc.setFont('helvetica', 'bold'); doc.setFontSize(20); doc.setTextColor(...TEAL);
    T('Blood Sugar Log', M, M + 6);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(11); doc.setTextColor(...MUTED);
    T('Last ' + days + ' days: ' + fmtLong.format(new Date(start)) + ' to ' + fmtLong.format(new Date(now)), M, M + 26);
    T('Name: ______________________________', PW - M, M + 26, { align: 'right' });

    // Stats boxes
    const items = [
      ['Readings', String(st.n)],
      ['Average', st.n ? Math.round(st.mean) + '' : '-'],
      ['Lowest', st.n ? st.min.value + '' : '-'],
      ['Highest', st.n ? st.max.value + '' : '-'],
      ['Spread (SD)', st.sd == null ? '-' : Math.round(st.sd) + ''],
      ['In range 70-180', st.n ? Math.round(st.pctInRange) + '%' : '-']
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
    T('All values in mg/dL', M, y + bh + 14);

    // Chart (vector)
    y += bh + 30;
    const cx = M + 30, cw = PW - 2 * M - 30, ch = 190, cy = y;
    if (readings.length) {
      const vals = readings.map(r => r.value);
      const vmin = Math.min(...vals), vmax = Math.max(...vals);
      const yLo = Math.max(0, Math.min(50, Math.floor((vmin - 10) / 25) * 25));
      const yHi = Math.max(250, Math.ceil((vmax + 10) / 50) * 50);
      const step = (yHi - yLo) > 300 ? 100 : 50;
      const X = t => cx + ((t - start) / (now - start)) * cw;
      const Y = v => cy + (1 - (v - yLo) / (yHi - yLo)) * ch;
      doc.setFillColor(224, 242, 240);
      doc.rect(cx, Y(H.TARGET_HI), cw, Y(H.TARGET_LO) - Y(H.TARGET_HI), 'F');
      doc.setFontSize(8); doc.setTextColor(...MUTED); doc.setDrawColor(...LINE); doc.setLineWidth(0.5);
      for (let v = Math.ceil(yLo / step) * step; v <= yHi; v += step) {
        doc.line(cx, Y(v), cx + cw, Y(v));
        T(String(v), cx - 6, Y(v) + 3, { align: 'right' });
      }
      for (let i = 0; i <= 5; i++) {
        const t = start + (i / 5) * (now - start);
        T(fmtShort.format(new Date(t)), X(t), cy + ch + 14, { align: i === 0 ? 'left' : i === 5 ? 'right' : 'center' });
      }
      doc.setDrawColor(...TEAL); doc.setLineWidth(1.2);
      for (let i = 1; i < readings.length; i++) {
        doc.line(X(readings[i - 1].id), Y(readings[i - 1].value), X(readings[i].id), Y(readings[i].value));
      }
      readings.forEach(r => {
        const out = r.value < H.TARGET_LO || r.value > H.TARGET_HI;
        doc.setFillColor(...(out ? RED : TEAL));
        doc.circle(X(r.id), Y(r.value), readings.length > 60 ? 1.8 : 2.6, 'F');
      });
      doc.setFontSize(8); doc.setTextColor(...MUTED);
      T('Shaded band: target 70-180 mg/dL. Red points are outside the target.', cx, cy + ch + 30);
    }

    // Table
    y = cy + ch + 56;
    const cols = [M, M + 150, M + 260, M + 380];
    const header = () => {
      doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(...INK);
      ['Date', 'Time', 'Reading (mg/dL)', 'Note'].forEach((h, i) => T(h, cols[i], y));
      doc.setDrawColor(...LINE); doc.setLineWidth(0.8); doc.line(M, y + 6, PW - M, y + 6);
      doc.setFont('helvetica', 'normal');
      y += 22;
    };
    header();
    readings.forEach(r => {
      if (y > PH - M - 20) { doc.addPage(); y = M + 10; header(); }
      const d = new Date(r.id);
      const note = r.value < H.TARGET_LO ? 'Below 70' : r.value > H.TARGET_HI ? 'Above 180' : '';
      doc.setFontSize(10); doc.setTextColor(...INK);
      T(fmtLong.format(d), cols[0], y);
      T(fmtTime.format(d), cols[1], y);
      T(String(r.value), cols[2], y);
      if (note) { doc.setTextColor(...RED); T(note, cols[3], y); }
      y += 17;
    });
    if (!readings.length) { doc.setTextColor(...MUTED); T('No readings in this range.', M, y); }

    // Footer on every page
    const pages = doc.getNumberOfPages();
    for (let p = 1; p <= pages; p++) {
      doc.setPage(p);
      doc.setFontSize(8); doc.setTextColor(...MUTED);
      T('Made with Sugar Log on ' + fmtLong.format(new Date(now)) + '. A personal logbook, not medical advice.', M, PH - 24);
      T('Page ' + p + ' of ' + pages, PW - M, PH - 24, { align: 'right' });
    }

    const blob = doc.output('blob');
    return { blob, name: fileBase(days) + '.pdf', type: 'application/pdf' };
  }

  // ---------- Share or download ----------
  async function deliver(f) {
    let file = null;
    try { file = new File([f.blob], f.name, { type: f.type }); } catch (e) { /* old browsers */ }
    if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: f.name });
        return 'shared';
      } catch (e) {
        if (e && e.name === 'AbortError') return 'cancelled';
        // fall through to download
      }
    }
    const url = URL.createObjectURL(f.blob);
    const a = document.createElement('a');
    a.href = url; a.download = f.name; a.rel = 'noopener';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    return 'downloaded';
  }

  window.SugarExport = { buildCSV, buildPDF, deliver };
})();
