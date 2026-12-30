// Файл PDF без внешних библиотек: страницы рисуются на холсте, поэтому кириллица и эмодзи видны на любом устройстве.
(function () {
  'use strict';
  const OB = window.Orbita;
  const SCALE = 2, FONT = '"Segoe UI", Roboto, "Helvetica Neue", Arial, "Segoe UI Emoji", "Noto Color Emoji", sans-serif';

  /** landscape — альбомные страницы с узкими полями, для таблиц. */
  OB.pdfWriter = function ({ landscape = false } = {}) {
    const [W, H, M] = landscape ? [1123, 794, 38] : [794, 1123, 56];
    const pages = []; let g = null, y = 0, busy = Promise.resolve();
    const font = (o) => { g.font = `${o.bold ? 700 : 400} ${o.size}px ${FONT}`; g.fillStyle = o.color || '#101828'; };
    function finish() {
      if (!g) return;
      const canvas = g.canvas, n = pages.length; font({ size: 10, color: '#667085' }); g.textAlign = 'right'; g.fillText(`Страница ${n + 1}`, W - M, H - 28);
      pages.push(null); g = null;
      busy = busy.then(() => new Promise((ok, fail) => canvas.toBlob(async b => { if (!b) { fail(new Error('Не удалось создать страницу PDF')); return; } pages[n] = new Uint8Array(await b.arrayBuffer()); canvas.width = canvas.height = 0; ok(); }, 'image/jpeg', 0.9)));
    }
    function start() {
      finish(); const c = document.createElement('canvas'); c.width = W * SCALE; c.height = H * SCALE; g = c.getContext('2d');
      g.scale(SCALE, SCALE); g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); g.textBaseline = 'alphabetic'; y = M;
    }
    const room = (h) => { if (!g || y + h > H - M) start(); };
    /** Разбивает строку по ширине; слово длиннее строки (например, адрес) переносится по символам. */
    function wrap(text, width) {
      const out = [];
      for (const line of String(text).split(/\r?\n/)) {
        let cur = '';
        for (const word of line.split(/(\s+)/)) {
          if (g.measureText(cur + word).width <= width) { cur += word; continue; }
          if (cur.trim()) out.push(cur.trimEnd()); cur = '';
          for (const ch of Array.from(word.trimStart())) { if (g.measureText(cur + ch).width > width) { out.push(cur); cur = ''; } cur += ch; }
        }
        out.push(cur.trimEnd());
      }
      return out;
    }
    return {
      text(value, { size = 14, bold = false, color, indent = 0, gap = 0 } = {}) {
        const lh = Math.round(size * 1.45); room(lh); font({ size, bold, color });
        for (const line of wrap(value, W - 2 * M - indent)) { room(lh); font({ size, bold, color }); g.textAlign = 'left'; g.fillText(line, M + indent, y + size); y += lh; }
        y += gap;
      },
      line(gap = 12) { room(gap * 2); y += gap; g.fillStyle = '#d5dbe8'; g.fillRect(M, y, W - 2 * M, 1); y += gap; },
      space(h) { y += h; },
      /** Место для блока высотой h. Возвращает true, если для него началась новая страница. */
      keep(h) { const before = pages.length, had = !!g; room(h); return !had || pages.length !== before; },
      page() { start(); },
      width: W - 2 * M,
      /** Блок высотой h, который рисует fn(холст, левый край, верх). */
      block(h, fn) { room(h); g.save(); fn(g, M, y); g.restore(); y += h; },
      font: FONT,
      async image(url, { indent = 0, max = 300 } = {}) {
        const img = new Image(); await new Promise((ok, fail) => { img.onload = ok; img.onerror = () => fail(new Error('Не удалось открыть изображение')); img.src = url; });
        const k = Math.min(1, (W - 2 * M - indent) / img.naturalWidth, max / img.naturalHeight), w = img.naturalWidth * k, h = img.naturalHeight * k;
        room(h + 8); g.drawImage(img, M + indent, y + 4, w, h); y += h + 12;
      },
      async blob() {
        if (!g && !pages.length) start(); finish(); await busy;
        const enc = new TextEncoder(), parts = [], offsets = []; let size = 0;
        const put = (x) => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); size += b.length; };
        const object = (n, ...body) => { offsets[n] = size; put(`${n} 0 obj\n`); body.forEach(put); put('\nendobj\n'); };
        const n = pages.length, pw = (W * 0.75).toFixed(2), ph = (H * 0.75).toFixed(2);
        put('%PDF-1.4\n'); put(new Uint8Array([37, 226, 227, 207, 211, 10]));
        object(1, '<< /Type /Catalog /Pages 2 0 R >>');
        object(2, `<< /Type /Pages /Count ${n} /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`);
        pages.forEach((jpg, i) => {
          const id = 3 + i * 3, draw = `q ${pw} 0 0 ${ph} 0 0 cm /I Do Q`;
          object(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /I ${id + 2} 0 R >> >> /Contents ${id + 1} 0 R >>`);
          object(id + 1, `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
          object(id + 2, `<< /Type /XObject /Subtype /Image /Width ${W * SCALE} /Height ${H * SCALE} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpg.length} >>\nstream\n`, jpg, '\nendstream');
        });
        const xref = size, count = 3 + n * 3;
        put(`xref\n0 ${count}\n0000000000 65535 f \n`); for (let i = 1; i < count; i++) put(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
        put(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
        return new Blob(parts, { type: 'application/pdf' });
      },
    };
  };
})();
