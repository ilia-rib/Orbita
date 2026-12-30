// QR-код для приложений одноразовых паролей: байтовый режим, коррекция M, версии 1–10 (до 213 байт).
const BLOCKS = [[10, 1, 16], [16, 1, 28], [26, 1, 44], [18, 2, 32], [24, 2, 43], [16, 4, 27], [18, 4, 31], [22, 2, 38, 2, 39], [22, 3, 36, 2, 37], [26, 4, 43, 1, 44]];
const ALIGN = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
const EXP = [], LOG = [];
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; }
const mul = (a, b) => (a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0);

function correction(data, size) {
  let gen = [1]; for (let i = 0; i < size; i++) gen = [...gen, 0].map((c, j) => c ^ (j ? mul(gen[j - 1], EXP[i]) : 0));
  const rem = [...data, ...Array(size).fill(0)];
  for (let i = 0; i < data.length; i++) { const f = rem[i]; if (f) gen.forEach((g, j) => { rem[i + j] ^= mul(g, f); }); }
  return rem.slice(data.length);
}
const bch = (value, poly, size) => { let r = value << size; const top = 32 - Math.clz32(poly); while (32 - Math.clz32(r) >= top) r ^= poly << (32 - Math.clz32(r) - top); return (value << size) | r; };
const MASKS = [(r, c) => (r + c) % 2, (r) => r % 2, (_r, c) => c % 3, (r, c) => (r + c) % 3, (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2, (r, c) => ((r * c) % 2) + ((r * c) % 3), (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2, (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2];

function penalty(m) {
  const n = m.length; let score = 0, dark = 0;
  for (const lines of [m, m.map((_, i) => m.map(r => r[i]))]) for (const line of lines) {
    let run = 1; for (let i = 1; i <= n; i++) { if (i < n && line[i] === line[i - 1]) run++; else { if (run >= 5) score += run - 2; run = 1; } }
    const text = line.join(''); for (const p of ['10111010000', '00001011101']) for (let i = text.indexOf(p); i >= 0; i = text.indexOf(p, i + 1)) score += 40;
  }
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) { dark += m[r][c]; if (r && c && m[r][c] === m[r - 1][c] && m[r][c] === m[r][c - 1] && m[r][c] === m[r - 1][c - 1]) score += 3; }
  return score + Math.floor(Math.abs(dark * 20 / (n * n) - 10)) * 10;
}

/** Матрица из 0 и 1. */
export function qrMatrix(text) {
  const bytes = Buffer.from(text, 'utf8');
  const v = BLOCKS.findIndex(([, a, b, c = 0, d = 0], i) => a * b + c * d >= bytes.length + (i < 9 ? 2 : 3)) + 1;
  if (!v) throw new Error('Текст слишком длинный для QR-кода');
  const [ec, a, b, c = 0, d = 0] = BLOCKS[v - 1], total = a * b + c * d, n = 17 + 4 * v;
  let stream = '0100' + bytes.length.toString(2).padStart(v < 10 ? 8 : 16, '0') + [...bytes].map(x => x.toString(2).padStart(8, '0')).join('') + '0000';
  stream = stream.slice(0, total * 8); stream = stream.padEnd(Math.ceil(stream.length / 8) * 8, '0');
  const data = stream.match(/.{8}/g).map(x => parseInt(x, 2)); for (let i = 0; data.length < total; i++) data.push(i % 2 ? 0x11 : 0xec);
  const blocks = []; let at = 0; for (let i = 0; i < a + c; i++) { const size = i < a ? b : d; blocks.push(data.slice(at, at + size)); at += size; }
  const codes = blocks.map(x => correction(x, ec)), out = [];
  for (const set of [blocks, codes]) for (let i = 0; i < Math.max(...set.map(x => x.length)); i++) for (const x of set) if (i < x.length) out.push(x[i]);

  const base = Array.from({ length: n }, () => Array(n).fill(null)), put = (r, col, val) => { if (r >= 0 && col >= 0 && r < n && col < n) base[r][col] = val ? 1 : 0; };
  for (const [r0, c0] of [[0, 0], [0, n - 7], [n - 7, 0]]) for (let r = -1; r <= 7; r++) for (let q = -1; q <= 7; q++) { const e = Math.max(Math.abs(r - 3), Math.abs(q - 3)); put(r0 + r, c0 + q, e !== 2 && e !== 4); }
  for (let i = 8; i < n - 8; i++) { put(6, i, i % 2 === 0); put(i, 6, i % 2 === 0); }
  const pos = ALIGN[v - 1], last = pos.length - 1;
  pos.forEach((r0, i) => pos.forEach((c0, j) => { if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return; for (let r = -2; r <= 2; r++) for (let q = -2; q <= 2; q++) put(r0 + r, c0 + q, Math.max(Math.abs(r), Math.abs(q)) !== 1); }));
  if (v >= 7) { const info = bch(v, 0x1f25, 12); for (let i = 0; i < 18; i++) { const bit = (info >> i) & 1, x = Math.floor(i / 3), y = n - 11 + (i % 3); put(x, y, bit); put(y, x, bit); } }
  const format = (m, mask) => {
    const info = bch(mask, 0x537, 10) ^ 0x5412, bit = (i) => (info >> i) & 1; // уровень M кодируется нулями
    for (let i = 0; i < 15; i++) {
      m[i < 6 ? i : i < 8 ? i + 1 : n - 15 + i][8] = bit(i);
      m[8][i < 8 ? n - 1 - i : i === 8 ? 7 : 14 - i] = bit(i);
    }
    m[n - 8][8] = 1;
  };
  format(base, 0); const fixed = base.map(r => r.map(x => x !== null));
  const bitsText = out.map(x => x.toString(2).padStart(8, '0')).join(''); let k = 0;
  for (let right = n - 1, up = true; right > 0; right -= 2, up = !up) {
    if (right === 6) right--;
    for (let i = 0; i < n; i++) for (const q of [right, right - 1]) { const r = up ? n - 1 - i : i; if (!fixed[r][q]) base[r][q] = Number(bitsText[k++] || 0); }
  }
  let best = null, low = Infinity;
  MASKS.forEach((mask, i) => { const m = base.map((row, r) => row.map((x, q) => (fixed[r][q] ? x : x ^ (mask(r, q) === 0 ? 1 : 0)))); format(m, i); const p = penalty(m); if (p < low) { low = p; best = m; } });
  return best;
}

/** Картинка SVG в виде data URL, с белыми полями: их требует стандарт. */
export function qrImage(text) {
  const m = qrMatrix(text), n = m.length + 8; let d = '';
  m.forEach((row, r) => row.forEach((x, c) => { if (x) d += `M${c + 4} ${r + 4}h1v1h-1z`; }));
  return 'data:image/svg+xml;base64,' + Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${n}v${n}H0z"/><path d="${d}"/></svg>`).toString('base64');
}
