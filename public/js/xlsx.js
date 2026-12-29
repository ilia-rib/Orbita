// Запись файлов Excel (.xlsx) без сторонних библиотек: архив ZIP без сжатия с разметкой SpreadsheetML.
(function () {
  'use strict';
  const OB = window.Orbita;
  const enc = new TextEncoder();
  const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const MAIN = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"', REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  // Управляющие символы в XML недопустимы: из-за одного такого символа Excel не откроет файл.
  const xml = (v) => String(v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/[\ud800-\udbff](?![\udc00-\udfff])|(^|[^\ud800-\udbff])[\udc00-\udfff]/g, '$1').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  let table = null;
  function crc32(bytes) {
    if (!table) table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
    let c = 0xffffffff; for (let i = 0; i < bytes.length; i++) c = table[(c ^ bytes[i]) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  function zip(files) {
    const parts = [], central = []; let offset = 0;
    const record = (size, fields) => { const b = new DataView(new ArrayBuffer(size)); let p = 0; for (const [n, v] of fields) { if (n === 2) b.setUint16(p, v, true); else b.setUint32(p, v, true); p += n; } return new Uint8Array(b.buffer); };
    for (const [name, text] of files) {
      const n = enc.encode(name), data = enc.encode(text), crc = crc32(data);
      // Дата в архиве — 1 января 1980 года: раньше формат не позволяет, а на содержимое она не влияет.
      const common = [[2, 20], [2, 0x800], [2, 0], [2, 0], [2, 33], [4, crc], [4, data.length], [4, data.length], [2, n.length], [2, 0]];
      parts.push(record(30, [[4, 0x04034b50], ...common]), n, data);
      central.push(record(46, [[4, 0x02014b50], [2, 20], ...common, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]]), n);
      offset += 30 + n.length + data.length;
    }
    const size = central.reduce((s, x) => s + x.length, 0);
    return new Blob([...parts, ...central, record(22, [[4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, size], [4, offset], [2, 0]])], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }

  /** 0 → A, 26 → AA. */
  const column = OB.xlsxColumn = (i) => { let s = ''; for (i += 1; i; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s; };
  const serial = (d) => { const [y, m, day] = d.split('-').map(Number); return Math.round(Date.UTC(y, m - 1, day) / 86400000) + 25569; };
  const rgb = (c) => 'FF' + c.replace('#', '').toUpperCase();

  /** Собирает таблицу стилей из описаний { bold, size, color, fill, border, align, indent, wrap }. */
  function styleBook() {
    const fonts = ['<font><sz val="10"/><name val="Calibri"/></font>'], fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
    const borders = ['<border><left/><right/><top/><bottom/><diagonal/></border>'], xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'], seen = new Map();
    const put = (list, x) => { const i = list.indexOf(x); return i >= 0 ? i : list.push(x) - 1; };
    return {
      id(s, isDate) {
        if (!s && !isDate) return 0;
        const key = JSON.stringify([s, isDate]); if (seen.has(key)) return seen.get(key);
        const { bold, size = 10, color, fill, border, align, indent, wrap } = s || {};
        const font = put(fonts, `<font>${bold ? '<b/>' : ''}<sz val="${size}"/>${color ? `<color rgb="${rgb(color)}"/>` : ''}<name val="Calibri"/></font>`);
        const f = fill ? put(fills, `<fill><patternFill patternType="solid"><fgColor rgb="${rgb(fill)}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
        const side = (n) => `<${n} style="thin"><color rgb="${border ? rgb(border) : ''}"/></${n}>`;
        const b = border ? put(borders, `<border>${side('left')}${side('right')}${side('top')}${side('bottom')}<diagonal/></border>`) : 0;
        const id = xfs.push(`<xf numFmtId="${isDate ? 14 : 0}" fontId="${font}" fillId="${f}" borderId="${b}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"${align || indent ? ` horizontal="${align || 'left'}"` : ''}${indent ? ` indent="${indent}"` : ''}${wrap ? ' wrapText="1"' : ''}/></xf>`) - 1;
        seen.set(key, id); return id;
      },
      xml: () => `${HEAD}<styleSheet ${MAIN}><fonts count="${fonts.length}">${fonts.join('')}</fonts><fills count="${fills.length}">${fills.join('')}</fills><borders count="${borders.length}">${borders.join('')}</borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs><cellStyles count="1"><cellStyle name="Обычный" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
    };
  }

  function sheetXml(sheet, styles) {
    const rows = sheet.rows.map((cells, r) => `<row r="${r + 1}">${cells.map((c, i) => {
      if (!c) return '';
      const ref = column(i) + (r + 1), s = styles.id(c.s, !!c.date);
      if (c.date) return `<c r="${ref}" s="${s}"><v>${serial(c.date)}</v></c>`;
      if (typeof c.v === 'number') return `<c r="${ref}" s="${s}"><v>${c.v}</v></c>`;
      if (c.v === undefined || c.v === null || c.v === '') return `<c r="${ref}" s="${s}"/>`;
      return `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${xml(c.v)}</t></is></c>`;
    }).join('')}</row>`).join('');
    const { row = 0, col = 0 } = sheet.freeze || {}, pane = row && col ? 'bottomRight' : row ? 'bottomLeft' : 'topRight';
    return `${HEAD}<worksheet ${MAIN}><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView workbookViewId="0" showGridLines="0">${row || col ? `<pane${col ? ` xSplit="${col}"` : ''}${row ? ` ySplit="${row}"` : ''} topLeftCell="${column(col)}${row + 1}" activePane="${pane}" state="frozen"/><selection pane="${pane}"/>` : ''}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="18" customHeight="1"/>
<cols>${sheet.cols.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${rows}</sheetData>${sheet.filter ? `<autoFilter ref="${sheet.filter}"/>` : ''}${sheet.merges && sheet.merges.length ? `<mergeCells count="${sheet.merges.length}">${sheet.merges.map(m => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : ''}<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>`;
  }

  /**
   * sheets: [{ name, cols: [ширина], rows: [[ячейка]], merges, freeze: { row, col }, filter }].
   * Ячейка: null, { v: текст или число, s: стиль } или { date: 'ГГГГ-ММ-ДД', s }. Текст никогда не становится формулой.
   */
  OB.makeXlsx = function (sheets) {
    const styles = styleBook(), n = sheets.map((_, i) => i + 1), type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.';
    const bodies = sheets.map(s => sheetXml(s, styles));
    const names = sheets.map(s => xml(s.name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31).trim()));
    const filters = sheets.map((s, i) => (s.filter ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${names[i].replace(/'/g, "''")}'!${s.filter.replace(/([A-Z]+)(\d+)/g, '$$$1$$$2')}</definedName>` : '')).join('');
    return zip([
      ['[Content_Types].xml', `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${type}sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${type}styles+xml"/>${n.map(i => `<Override PartName="/xl/worksheets/sheet${i}.xml" ContentType="${type}worksheet+xml"/>`).join('')}</Types>`],
      ['_rels/.rels', `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
      ['xl/workbook.xml', `${HEAD}<workbook ${MAIN} xmlns:r="${REL}"><sheets>${n.map(i => `<sheet name="${names[i - 1]}" sheetId="${i}" r:id="rId${i}"/>`).join('')}</sheets>${filters ? `<definedNames>${filters}</definedNames>` : ''}</workbook>`],
      ['xl/_rels/workbook.xml.rels', `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${n.map(i => `<Relationship Id="rId${i}" Type="${REL}/worksheet" Target="worksheets/sheet${i}.xml"/>`).join('')}<Relationship Id="rId${n.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`],
      ['xl/styles.xml', styles.xml()],
      ...bodies.map((b, i) => [`xl/worksheets/sheet${i + 1}.xml`, b]),
    ]);
  };
})();
