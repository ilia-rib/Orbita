// HTTPS в локальной сети: собственный корневой сертификат и сертификат сервера, который перевыпускается сам.
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import { domainToASCII } from 'node:url';
import { cleanString, HttpError } from './util.mjs';
import { requireAdmin } from './auth.mjs';
import { audit, getMeta, setMeta } from './db.mjs';

const DAY = 86400000, LEAF_DAYS = 390, RENEW_DAYS = 30, CHECK_MS = 5 * 60 * 1000;

// ---------- X.509 в DER: в Node.js нет готового способа выпустить сертификат ----------
function tlv(tag, ...parts) {
  const body = Buffer.concat(parts.map(p => (Buffer.isBuffer(p) ? p : Buffer.from(p))));
  const size = []; for (let n = body.length; n > 0; n >>= 8) size.unshift(n & 255);
  return Buffer.concat([Buffer.from([tag, ...(body.length < 128 ? [body.length] : [0x80 | size.length, ...size])]), body]);
}
const seq = (...p) => tlv(0x30, ...p), octets = (...p) => tlv(0x04, ...p), bits = (unused, ...p) => tlv(0x03, [unused], ...p), TRUE = tlv(0x01, [255]);
function oid(text) {
  const [a, b, ...rest] = text.split('.').map(Number), out = [a * 40 + b];
  for (let n of rest) { const chunk = [n & 127]; while ((n >>= 7)) chunk.unshift((n & 127) | 128); out.push(...chunk); }
  return tlv(0x06, out);
}
const name = (text) => seq(tlv(0x31, seq(oid('2.5.4.3'), tlv(0x0c, Buffer.from(text, 'utf8')))));
const time = (d) => { const s = d.toISOString().replace(/[-:T]/g, '').slice(0, 14) + 'Z'; return d.getUTCFullYear() < 2050 ? tlv(0x17, Buffer.from(s.slice(2))) : tlv(0x18, Buffer.from(s)); };
const extension = (id, critical, value) => seq(oid(id), ...(critical ? [TRUE] : []), octets(value));
/** Идентификатор ключа — SHA-1 от самой точки P-256 (последние 65 байт записи). */
const keyId = (spki) => crypto.createHash('sha1').update(spki.subarray(-65)).digest();

function certificate({ subject, issuer, publicKey, issuerKey, issuerPublicKey, days, extensions }) {
  const algorithm = seq(oid('1.2.840.10045.4.3.2')), spki = publicKey.export({ type: 'spki', format: 'der' });
  const serial = crypto.randomBytes(16); serial[0] = (serial[0] & 0x7f) | 0x40;
  const tbs = seq(tlv(0xa0, tlv(0x02, [2])), tlv(0x02, serial), algorithm, name(issuer), seq(time(new Date(Date.now() - 3600000)), time(new Date(Date.now() + days * DAY))), name(subject), spki,
    tlv(0xa3, seq(...extensions, extension('2.5.29.14', false, octets(keyId(spki))), extension('2.5.29.35', false, seq(tlv(0x80, keyId(issuerPublicKey.export({ type: 'spki', format: 'der' }))))))));
  const der = seq(tbs, algorithm, bits(0, crypto.sign('sha256', tbs, issuerKey)));
  return `-----BEGIN CERTIFICATE-----\n${der.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`;
}
const newKey = () => crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });

function createRoot(crt, key) {
  const { publicKey, privateKey } = newKey(), subject = 'Орбита — корневой сертификат ' + new Date().toISOString().slice(0, 10);
  const pem = certificate({ subject, issuer: subject, publicKey, issuerKey: privateKey, issuerPublicKey: publicKey, days: 3652, extensions: [
    extension('2.5.29.19', true, seq(TRUE, tlv(0x02, [0]))), extension('2.5.29.15', true, bits(1, [0x06]))] });
  fs.writeFileSync(crt, pem, { mode: 0o644 });
  fs.writeFileSync(key, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
}

function ipBytes(ip) {
  if (net.isIPv4(ip)) return ip.split('.').map(Number);
  const [head, tail] = new URL(`http://[${ip}]`).hostname.slice(1, -1).split('::'), words = (s) => (s ? s.split(':').map(x => parseInt(x, 16)) : []);
  const a = words(head), b = words(tail), all = tail === undefined ? a : [...a, ...Array(8 - a.length - b.length).fill(0), ...b];
  return all.flatMap(w => [w >> 8, w & 255]);
}
function issue(hosts, root) {
  const { publicKey, privateKey } = newKey();
  const names = hosts.map(h => (net.isIP(h) ? tlv(0x87, ipBytes(h)) : tlv(0x82, Buffer.from(h, 'ascii'))));
  const cert = certificate({ subject: 'Орбита', issuer: root.name, publicKey, issuerKey: root.key, issuerPublicKey: crypto.createPublicKey(root.key), days: LEAF_DAYS, extensions: [
    extension('2.5.29.15', true, bits(7, [0x80])), extension('2.5.29.37', false, seq(oid('1.3.6.1.5.5.7.3.1'))), extension('2.5.29.17', false, seq(...names)), extension('2.5.29.19', true, seq())] });
  return { cert, key: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
}

/** Разбирает имена и адреса через запятую или пробел. Имена кириллицей переводятся в punycode. */
export function parseHosts(text) {
  return [...new Set(String(text || '').split(/[\s,;]+/).filter(Boolean).map((raw) => {
    const h = raw.toLowerCase().replace(/^\[|\]$/g, ''), ascii = net.isIP(h) ? h : /[/\\?#@:%]/.test(h) ? '' : domainToASCII(h);
    if (!ascii || (!net.isIP(ascii) && !/^[a-z0-9]([a-z0-9._-]*[a-z0-9])?$/.test(ascii))) throw new HttpError(400, `Неверное имя или адрес: ${raw}`);
    return ascii;
  }))];
}
function localHosts(extra) {
  const all = new Set(['localhost', '127.0.0.1', '::1', ...extra]);
  try { for (const h of parseHosts(os.hostname())) all.add(h); } catch { /* имя компьютера не годится для сертификата */ }
  for (const i of Object.values(os.networkInterfaces()).flat()) if (i && !i.address.startsWith('169.254.') && !i.address.startsWith('fe80')) all.add(i.address);
  return [...all].sort();
}

/**
 * Режимы: auto — собственный сертификат, files — из файлов администратора, off — без шифрования.
 * extra() возвращает дополнительные имена сервера, заданные администратором.
 */
export function createCertificates({ dir, mode = 'auto', cert = '', key = '', extra = () => [], log }) {
  if (mode === 'proxy') mode = 'off';
  if (!['auto', 'files', 'off'].includes(mode)) throw new Error(`Неизвестный режим HTTPS: ${mode}. Допустимы auto, files и off.`);
  if (mode === 'off') return { mode, caPem: null, info: () => ({ mode }) };
  let root = null, caPem = null, current = null, hosts = null, server = null;
  if (mode === 'auto') {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const crtFile = path.join(dir, 'ca.crt'), keyFile = path.join(dir, 'ca.key');
    if (!fs.existsSync(keyFile) || !fs.existsSync(crtFile)) createRoot(crtFile, keyFile);
    try {
      caPem = fs.readFileSync(crtFile, 'utf8'); const x = new crypto.X509Certificate(caPem); root = { x, key: crypto.createPrivateKey(fs.readFileSync(keyFile)), name: x.subject.replace(/^CN=/, '') };
      if (!x.checkPrivateKey(root.key)) throw new Error('ключ не подходит к сертификату');
    } catch (e) { throw new Error(`Корневой сертификат повреждён (${e.message}). Восстановите папку ${dir} из копии или удалите её: сертификат выпустится заново, и его нужно будет снова установить на компьютеры.`); }
  }
  const read = () => {
    if (mode === 'files') { const c = { cert: fs.readFileSync(cert, 'utf8'), key: fs.readFileSync(key, 'utf8') }; tls.createSecureContext(c); return c; }
    const own = issue(hosts, root); return { cert: own.cert + caPem, key: own.key };
  };
  /** Перевыпускает сертификат, если сменились адреса или подходит срок; файлы администратора перечитывает. */
  function refresh() {
    if (mode === 'auto') {
      const now = localHosts(extra());
      if (current && String(now) === String(hosts) && new Date(new crypto.X509Certificate(current.cert).validTo).getTime() - Date.now() > RENEW_DAYS * DAY) return;
      hosts = now;
    }
    const next = read(); if (current && next.cert === current.cert && next.key === current.key) return;
    current = next; server?.setSecureContext(current);
  }
  refresh();
  const timer = setInterval(() => { try { refresh(); } catch (e) { log?.error('tls', 'Не удалось обновить сертификат', {}, e); } }, CHECK_MS); timer.unref();
  return {
    mode, caPem, refresh, options: () => ({ ...current, minVersion: 'TLSv1.2' }), attach(s) { server = s; }, close() { clearInterval(timer); },
    info() {
      const leaf = new crypto.X509Certificate(current.cert), ca = root?.x;
      return { mode, valid_to: new Date(leaf.validTo).toISOString(), issuer: leaf.issuer.replace(/\n/g, ', '), hosts: (leaf.subjectAltName || '').split(', ').map(h => h.replace(/^(DNS|IP Address):/, '')).filter(Boolean),
        ...(ca ? { root_name: root.name, root_valid_to: new Date(ca.validTo).toISOString(), fingerprint: ca.fingerprint256 } : {}) };
    },
  };
}

const isLoopback = (address) => { const ip = String(address || '').replace(/^::ffff:/, ''); return ip === '::1' || ip.startsWith('127.'); };

/** Отдаёт корневой сертификат; возвращает true, если запрос обработан. */
export function serveRoot(req, res, caPem) {
  if (!caPem || !['GET', 'HEAD'].includes(req.method) || String(req.url).split('?')[0] !== '/ca.crt') return false;
  res.writeHead(200, { 'Content-Type': 'application/x-x509-ca-cert', 'Content-Disposition': 'attachment; filename="orbita-ca.crt"', 'Content-Length': Buffer.byteLength(caPem), 'Cache-Control': 'no-store' });
  res.end(req.method === 'HEAD' ? undefined : caPem); return true;
}

/**
 * Обычный HTTP из сети переводится на HTTPS. С самого компьютера с сервером (127.0.0.1) он работает и дальше: такие запросы не выходят в сеть.
 * Возвращает true, если запрос обработан.
 */
export function moveToHttps(req, res) {
  if (req.socket.encrypted || isLoopback(req.socket.remoteAddress)) return false;
  const host = String(req.headers.host || '');
  if (String(req.url).startsWith('/api/')) {
    // Страница, открытая до обновления, покажет этот текст.
    const body = JSON.stringify({ error: '«Орбита» перешла на защищённое соединение. Обновите страницу (F5).' });
    res.writeHead(426, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), Upgrade: 'TLS/1.2', Connection: 'Upgrade, close' }); res.end(body); return true;
  }
  if (!/^[\w.:[\]-]+$/.test(host)) { res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8', Connection: 'close' }); res.end('Неверный адрес'); return true; }
  const target = `https://${host}${/^\/[^\s"'<>\\]*$/.test(req.url) && !req.url.startsWith('//') ? req.url : '/'}`, page = movePage(target);
  if (!['GET', 'HEAD'].includes(req.method) || path.extname(req.url.split('?')[0])) { res.writeHead(308, { Location: target, 'Content-Length': 0 }); res.end(); return true; }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': Buffer.byteLength(page), 'Cache-Control': 'no-store' }); res.end(req.method === 'HEAD' ? undefined : page); return true;
}
/** Страница перехода. Оформление и выбор досок хранятся в браузере отдельно для каждого адреса, поэтому переносятся на новый. */
function movePage(target) {
  const href = target.replace(/&/g, '&amp;');
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Орбита — защищённое соединение</title>
<style>body{margin:0;font:16px/1.55 "Segoe UI",system-ui,sans-serif;background:#f4f6fb;color:#101828}main{max-width:620px;margin:8vh auto;padding:28px;background:#fff;border-radius:16px}h1{font-size:23px;margin:0 0 12px}a.go{display:inline-block;margin:8px 0;padding:11px 20px;border-radius:10px;background:#5b5bd6;color:#fff;text-decoration:none;font-weight:600}li{margin:6px 0}@media(prefers-color-scheme:dark){body{background:#0f1320;color:#e6e9f2}main{background:#181d2e}a{color:#a5a6f8}}</style></head>
<body><main><h1>«Орбита» теперь работает по защищённому адресу</h1><p>Новый адрес: <b>${href.replace(/\/.*$/, '').length ? href.match(/^https:\/\/[^/]+/)[0] : href}</b>. Обновите закладку. Войти нужно будет заново.</p>
<p><a class="go" href="${href}">Перейти</a></p>
<p>При первом открытии браузер предупредит о незнакомом издателе: сертификат выпустил ваш собственный сервер. Нажмите «Дополнительно» и «Перейти на сайт».</p>
<p>Чтобы предупреждения не было, установите сертификат один раз:</p><ol><li><a href="/ca.crt">Скачайте сертификат</a> и откройте его.</li><li>Нажмите «Установить сертификат», выберите «Текущий пользователь» и «Поместить все сертификаты в следующее хранилище».</li><li>Укажите «Доверенные корневые центры сертификации» и перезапустите браузер.</li></ol></main>
<script>try{var keep={},n=0;for(var i=0;i<localStorage.length;i++){var k=localStorage.key(i);if(/^orbita_(gantt|boards|sidebar|dash_|topics|sync_device|theme)/.test(k)){keep[k]=localStorage.getItem(k);n++}}
var a=document.querySelector('.go');a.href=a.href+(n?'#carry='+encodeURIComponent(JSON.stringify({s:keep,h:location.hash})):location.hash);if(localStorage.getItem('orbita_https'))location.replace(a.href);a.onclick=function(){localStorage.setItem('orbita_https','1')}}catch(e){}</script></body></html>`;
}

/**
 * Принимает на одном порту и HTTPS, и обычный HTTP: первый байт защищённого соединения всегда 0x16.
 * Без этого адрес, набранный без https://, просто не открылся бы.
 */
export function createFront(plain, secure) {
  const sockets = new Set();
  // Проверка зависших запросов включается событием listening, а эти серверы сами порт не занимают.
  for (const s of [plain, secure]) s.emit('listening');
  const front = net.createServer({ noDelay: true }, (socket) => {
    sockets.add(socket); socket.on('close', () => sockets.delete(socket));
    const drop = () => socket.destroy();
    socket.on('error', drop); socket.setTimeout(10000, drop);
    socket.once('data', (first) => {
      socket.pause(); socket.setTimeout(0); socket.off('timeout', drop); socket.off('error', drop); if (!socket.listenerCount('error')) socket.on('error', drop);
      socket.unshift(first); (first[0] === 0x16 ? secure : plain).emit('connection', socket);
      process.nextTick(() => socket.resume());
    });
  });
  secure.on('tlsClientError', (_e, socket) => socket.destroy());
  front.closeAllConnections = () => { for (const s of sockets) s.destroy(); };
  front.closeIdleConnections = () => { for (const s of [plain, secure]) s.close(() => {}); };
  return front;
}

export function registerTls({ add }, { db, certificates }) {
  add('GET', '/api/admin/tls', (ctx) => { requireAdmin(ctx.user); return { ...certificates.info(), extra: getMeta(db, 'tls_hosts', '') }; });
  add('PUT', '/api/admin/tls', (ctx) => {
    requireAdmin(ctx.user);
    if (certificates.mode !== 'auto') throw new HttpError(409, 'Имена сервера задаются только для сертификата, который выпускает сама «Орбита»');
    const hosts = parseHosts(cleanString(ctx.body.extra, 2000)); if (hosts.length > 50) throw new HttpError(400, 'Не больше 50 имён');
    setMeta(db, 'tls_hosts', hosts.join(', ')); certificates.refresh();
    audit(db, ctx.user.id, 'tls_hosts', 'settings', '', hosts.join(', ') || 'дополнительных имён нет');
    return { ok: true };
  });
}
