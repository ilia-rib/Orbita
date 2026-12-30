// Табель и график отпусков в файлах Excel и PDF, общая годовая шкала.
(function () {
  'use strict';
  const OB = window.Orbita;
  const LINE = '#D5DBE8', HEAD = '#EEF1F8', OFF = '#F1F3F8', DASH = '—';
  const WEEK = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
  const col = (i) => OB.xlsxColumn(i);
  const fmt = (d) => d.split('-').reverse().join('.');
  const hours = (min) => Math.round(min / 6) / 10, num = (n) => n.toLocaleString('ru-RU');
  const color = (c) => (/^#[0-9a-f]{6}$/i.test(c || '') ? c : '#64748b');
  /** Светлый оттенок цвета статуса на белом листе. */
  const tint = (c, k = 0.22) => '#' + [1, 3, 5].map(i => Math.round(255 - (255 - parseInt(color(c).slice(i, i + 2), 16)) * k).toString(16).padStart(2, '0')).join('');

  // ---------- годовая шкала на экране ----------
  const daysIn = (year) => (new Date(year, 1, 29).getMonth() === 1 ? 366 : 365);
  const dayOfYear = (d) => Math.round((Date.parse(d + 'T00:00:00Z') - Date.parse(d.slice(0, 4) + '-01-01T00:00:00Z')) / 86400000);
  OB.yearMonths = (year) => Array.from({ length: 12 }, (_, i) => {
    const key = `${year}-${String(i + 1).padStart(2, '0')}`, from = dayOfYear(key + '-01'), size = new Date(year, i + 1, 0).getDate(), n = daysIn(year);
    return { key, month: i + 1, from, size, left: from / n * 100, width: size / n * 100 };
  });
  /** items: [{ from, to, color, label, title }] */
  OB.yearTrack = (year, items, name = '') => {
    const n = daysIn(year), today = OB.today(), now = today.slice(0, 4) === String(year) ? `<i class="now" style="left:${(dayOfYear(today) + .5) / n * 100}%"></i>` : '';
    return `<div class="ts-track" data-year="${year}">${OB.yearMonths(year).map(m => `<i style="left:${m.left}%"></i>`).join('')}${items.map(x => { const a = dayOfYear(x.from), size = dayOfYear(x.to) - a + 1; return `<span class="ts-seg" data-seg="${x.from}" style="left:${a / n * 100}%;width:${size / n * 100}%;background:${color(x.color)}" title="${OB.esc(`${name ? name + '\n' : ''}${x.title}`)}">${size >= 7 ? OB.esc(x.label) : ''}</span>`; }).join('')}${now}</div>`;
  };

  // ---------- рисование таблиц в PDF ----------
  function fit(g, text, width) { text = String(text); if (g.measureText(text).width <= width) return text; while (text && g.measureText(text + '…').width > width) text = text.slice(0, -1); return text + '…'; }
  function lines(g, text, width) { const out = []; let cur = ''; for (const w of String(text).split(' ')) { const next = cur ? cur + ' ' + w : w; if (cur && g.measureText(next).width > width) { out.push(cur); cur = w; } else cur = next; } out.push(cur); return out; }
  /** Строка таблицы. Ячейка: { v, w, align, bold, fill, color, size }. */
  function drawRow(d, height, cells, { size = 10, wrap = false } = {}) {
    d.block(height, (g, x, y) => {
      for (const c of cells) {
        if (c.fill) { g.fillStyle = c.fill; g.fillRect(x, y, c.w, height); }
        g.strokeStyle = LINE; g.lineWidth = 0.7; g.strokeRect(x, y, c.w, height);
        if (c.v !== undefined && c.v !== '') {
          const s = c.size || size; g.font = `${c.bold ? 700 : 400} ${s}px ${d.font}`; g.fillStyle = c.color || '#101828'; g.textAlign = c.align || 'left'; g.textBaseline = 'middle';
          const text = wrap ? String(c.v).split('\n').flatMap(t => lines(g, t, c.w - 4)) : [fit(g, c.v, c.w - (c.align === 'center' ? 1 : 8))], tx = c.align === 'center' ? x + c.w / 2 : x + 4, lh = s * 1.2;
          text.forEach((t, i) => g.fillText(fit(g, t, c.w - 1), tx, y + height / 2 + (i - (text.length - 1) / 2) * lh));
        }
        x += c.w;
      }
    });
  }
  function drawTable(d, head, rows, options = {}) {
    const top = () => drawRow(d, options.headHeight || 24, head, { ...options, wrap: true });
    d.keep((options.headHeight || 24) + (options.height || 20)); top();
    for (const r of rows) { if (d.keep(options.height || 20)) top(); drawRow(d, options.height || 20, r, options); }
  }
  const made = () => `Сформировано ${fmt(OB.today())}`;

  // ---------- табель ----------
  function sums(m, uid, days) {
    const own = m.entries.filter(e => e.user_id === uid && (!days || days.has(e.date)));
    return { days: own.filter(e => m.statuses.find(s => s.id === e.status_id)?.counts).length, hours: hours(own.reduce((n, e) => n + e.minutes, 0)), by: (id) => own.filter(e => e.status_id === id).length };
  }
  const model = (m) => ({ cells: new Map(m.entries.map(e => [`${e.user_id}|${e.date}`, m.statuses.find(s => s.id === e.status_id)])), totals: m.statuses.filter(s => m.entries.some(e => e.status_id === s.id) && (s.total || s.vacation)), used: m.statuses.filter(s => !s.archived || m.entries.some(e => e.status_id === s.id)) });
  const sub = (m) => `Период: ${fmt(m.from)} — ${fmt(m.to)}${m.dept ? `. Отдел: ${m.dept}` : ''}. ${made()}`;

  OB.timesheetXlsx = function (m) {
    const { cells, totals, used } = model(m), head = { bold: true, fill: HEAD, border: LINE, align: 'center' }, first = 2, merges = [], months = [];
    m.days.forEach((d, i) => { const key = d.slice(0, 7), last = months.at(-1); if (last?.key === key) last.to = i; else months.push({ key, from: i, to: i }); });
    const monthRow = m.days.map((d, i) => { const x = months.find(k => k.from === i); return { v: x ? (x.to - x.from > 3 ? `${OB.MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}` : d.slice(5, 7)) : '', s: head }; });
    for (const x of months) if (x.to > x.from) merges.push(`${col(first + x.from)}4:${col(first + x.to)}4`);
    const tail = [{ v: 'Дней' }, { v: 'Часов' }, ...totals.map(s => ({ v: s.short }))].map(c => ({ ...c, s: head }));
    for (let i = 0; i < 2; i++) merges.push(`${col(i)}4:${col(i)}6`); tail.forEach((_, i) => { const c = col(first + m.days.length + i); merges.push(`${c}4:${c}6`); });
    const empty = tail.map(() => ({ v: '', s: head })), blank = [{ v: '', s: head }, { v: '', s: head }], day = (d, v) => ({ v, s: { ...head, size: 8, ...(m.isOff(d) ? { fill: '#DDE2EC' } : m.cut(d) ? { fill: '#FDE9C8' } : {}) } });
    const rows = [
      [{ v: 'Табель учёта рабочего времени', s: { bold: true, size: 14 } }], [{ v: sub(m) }], [],
      [{ v: '№', s: head }, { v: 'Сотрудник', s: head }, ...monthRow, ...tail], [...blank, ...m.days.map(d => day(d, Number(d.slice(8)))), ...empty], [...blank, ...m.days.map(d => day(d, WEEK[new Date(d + 'T00:00:00Z').getUTCDay()])), ...empty],
      ...m.users.map((u, i) => {
        const t = sums(m, u.id), c = { border: LINE, align: 'center' };
        return [{ v: i + 1, s: c }, { v: u.display_name, s: { border: LINE } }, ...m.days.map(d => { const s = cells.get(`${u.id}|${d}`); return { v: s ? s.short : '', s: { ...c, ...(s ? { bold: true, fill: tint(s.color) } : m.isOff(d) ? { fill: OFF } : {}) } }; }),
          { v: t.days, s: { ...c, bold: true } }, { v: t.hours, s: { ...c, bold: true } }, ...totals.map(s => ({ v: t.by(s.id), s: c }))];
      }),
      [], [null, { v: 'Обозначения', s: { bold: true } }], ...used.map(s => [{ v: s.short, s: { bold: true, fill: tint(s.color), align: 'center' } }, { v: s.name }]),
    ];
    return OB.makeXlsx([{ name: 'Табель', cols: [5, 32, ...m.days.map(() => 3.6), 7, 8, ...totals.map(() => 6)], rows, merges, freeze: { row: 6, col: 2 } }]);
  };

  OB.timesheetPdf = async function (m) {
    const { cells, totals, used } = model(m), d = OB.pdfWriter({ landscape: true }), months = [...new Set(m.days.map(x => x.slice(0, 7)))], name = 190, small = 42;
    d.text('Табель учёта рабочего времени', { size: 20, bold: true }); d.text(sub(m), { size: 11.5, color: '#475467', gap: 4 });
    d.text(used.map(s => `${s.short} — ${s.name}`).join('   '), { size: 11, gap: 8 });
    const tail = (t) => [{ v: num(t.days), w: small, align: 'center', bold: true }, { v: num(t.hours), w: small + 8, align: 'center', bold: true }, ...totals.map(s => ({ v: String(t.by(s.id)), w: 28, align: 'center' }))];
    const tailHead = [{ v: 'Дней', w: small }, { v: 'Часов', w: small + 8 }, ...totals.map(s => ({ v: s.short, w: 28 }))].map(c => ({ ...c, align: 'center', bold: true, fill: HEAD }));
    const w = (d.width - name - tailHead.reduce((n, c) => n + c.w, 0)) / 31;
    for (const month of months) {
      const days = m.days.filter(x => x.startsWith(month)), set = new Set(days); d.keep(90); d.text(`${OB.MONTHS[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`, { size: 13, bold: true });
      drawTable(d, [{ v: 'Сотрудник', w: name, bold: true, fill: HEAD }, ...days.map(x => ({ v: `${Number(x.slice(8))}\n${WEEK[new Date(x + 'T00:00:00Z').getUTCDay()]}`, w, align: 'center', bold: true, size: 8.5, fill: m.isOff(x) ? '#DDE2EC' : m.cut(x) ? '#FDE9C8' : HEAD })), ...tailHead],
        m.users.map(u => [{ v: u.display_name, w: name }, ...days.map(x => { const s = cells.get(`${u.id}|${x}`); return { v: s ? s.short : '', w, align: 'center', bold: true, fill: s ? tint(s.color) : m.isOff(x) ? OFF : undefined }; }), ...tail(sums(m, u.id, set))]), { headHeight: 28 });
      d.space(14);
    }
    if (months.length > 1) { d.keep(90); d.text('Итого за период', { size: 13, bold: true }); drawTable(d, [{ v: 'Сотрудник', w: name + 60, bold: true, fill: HEAD }, ...tailHead], m.users.map(u => [{ v: u.display_name, w: name + 60 }, ...tail(sums(m, u.id))])); }
    return d.blob();
  };

  // ---------- график отпусков ----------
  const ORDER = ['первая', 'вторая', 'третья', 'четвёртая', 'пятая', 'шестая', 'седьмая', 'восьмая', 'девятая', 'десятая'];
  /** Столбцы и строки таблицы: пар «дата — дней» столько, сколько отрезков у сотрудника с самым дробным отпуском. */
  OB.vacationTable = function (v) {
    const parts = Math.max(1, ...v.users.map(u => u.segments.length)), pairs = Array.from({ length: parts }, (_, i) => i);
    return {
      parts, head: ['ФИО сотрудника', 'Должность', 'Количество календарных дней отпуска', ...pairs.flatMap(i => [`Дата отпуска ${ORDER[i] || i + 1}`, 'Количество дней отпуска'])],
      rows: v.users.map(u => [u.full_name, u.position || DASH, u.total || DASH, ...pairs.flatMap(i => (u.segments[i] ? [{ date: u.segments[i].from }, u.segments[i].days] : [DASH, DASH]))]),
    };
  };
  const vacTitle = (v) => `График отпусков на ${v.year} год`, plain = (x) => (x && x.date ? fmt(x.date) : String(x));

  OB.vacationsXlsx = function (v, mode) {
    const head = { bold: true, fill: HEAD, border: LINE, align: 'center', wrap: true }, c = { border: LINE, align: 'center' }, left = { border: LINE };
    const top = [[{ v: vacTitle(v), s: { bold: true, size: 14 } }], [{ v: `Отдел: ${v.dept}` }], [{ v: `Руководители: ${v.heads}` }], []];
    if (mode === 'table') {
      const t = OB.vacationTable(v);
      return OB.makeXlsx([{ name: `Отпуска ${v.year}`, cols: [34, 26, 14, ...Array(t.parts).fill([14, 13]).flat()], rows: [...top, t.head.map(x => ({ v: x, s: head })), ...t.rows.map(r => r.map((x, i) => (x.date ? { date: x.date, s: c } : { v: x, s: i < 2 ? left : c })))], freeze: { row: 5, col: 1 } }]);
    }
    const months = OB.yearMonths(v.year), n = daysIn(v.year), first = 2, busy = (u) => { const a = Array(n).fill(false); for (const s of u.segments) for (let i = dayOfYear(s.from); i <= dayOfYear(s.to); i++) a[i] = true; return a; };
    const row = Array.from({ length: n }, () => ({ v: '', s: head })), days = [], merges = ['A5:A6', 'B5:B6'];
    for (const m of months) { row[m.from] = { v: OB.MONTHS[m.month - 1], s: head }; merges.push(`${col(first + m.from)}5:${col(first + m.from + m.size - 1)}5`); for (let i = 1; i <= m.size; i++) days.push({ v: i, s: { ...head, wrap: false, size: 7 } }); }
    return OB.makeXlsx([{
      name: `Отпуска ${v.year}`, cols: [34, 8, ...Array(n).fill(2.4)], merges, freeze: { row: 6, col: 2 },
      rows: [...top, [{ v: 'ФИО сотрудника', s: head }, { v: 'Дней', s: head }, ...row], [{ v: '', s: head }, { v: '', s: head }, ...days], ...v.users.map(u => [{ v: u.full_name, s: left }, { v: u.total || DASH, s: c }, ...busy(u).map(b => ({ v: '', s: b ? { fill: v.color, border: LINE } : { border: LINE } }))])],
    }]);
  };

  OB.vacationsPdf = async function (v, mode) {
    const d = OB.pdfWriter({ landscape: true });
    d.text(vacTitle(v), { size: 20, bold: true }); d.text(`Отдел: ${v.dept}`, { size: 12.5 }); d.text(`Руководители: ${v.heads}`, { size: 12.5, gap: 10 });
    const h = (x, w, align = 'center') => ({ v: x, w, align, bold: true, fill: HEAD });
    if (mode === 'table') {
      const t = OB.vacationTable(v), want = [190, 150, 90, ...Array(t.parts).fill([82, 76]).flat()], sum = want.reduce((a, b) => a + b, 0), k = d.width / sum, widths = want.map(w => w * k), size = Math.max(5.5, Math.min(11, 11 * k));
      drawTable(d, t.head.map((x, i) => h(x, widths[i], i < 2 ? 'left' : 'center')), t.rows.map(r => r.map((x, i) => ({ v: plain(x), w: widths[i], align: i < 2 ? 'left' : 'center' }))), { size, headHeight: 58, height: 22 });
    } else {
      const name = 190, total = 44, w = d.width - name - total, n = daysIn(v.year), months = OB.yearMonths(v.year), head = () => drawRow(d, 22, [h('ФИО сотрудника', name, 'left'), h('Дней', total), ...months.map(m => h(OB.MONTHS[m.month - 1], w * m.size / n))], { size: 10 });
      d.keep(60); head();
      for (const u of v.users) {
        if (d.keep(24)) head();
        d.block(24, (g, x, y) => {
          g.font = `400 11px ${d.font}`; g.textBaseline = 'middle'; g.fillStyle = '#101828'; g.fillText(fit(g, u.full_name, name - 8), x + 4, y + 12); g.textAlign = 'center'; g.fillText(String(u.total || DASH), x + name + total / 2, y + 12);
          g.strokeStyle = LINE; g.lineWidth = .7; g.strokeRect(x, y, name, 24); g.strokeRect(x + name, y, total, 24); for (const m of months) g.strokeRect(x + name + total + w * m.from / n, y, w * m.size / n, 24);
          for (const s of u.segments) { const a = x + name + total + w * dayOfYear(s.from) / n, size = w * s.days / n; g.fillStyle = color(v.color); g.fillRect(a, y + 5, size, 14); if (s.days >= 7) { g.fillStyle = '#fff'; g.font = `700 9.5px ${d.font}`; g.fillText(String(s.days), a + size / 2, y + 12.5); } }
        });
      }
    }
    d.space(8); d.text(made(), { size: 10.5, color: '#667085' });
    return d.blob();
  };
})();
