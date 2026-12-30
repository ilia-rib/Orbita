#!/usr/bin/env node
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { DB } from './src/db.mjs';
import { createApi } from './src/api.mjs';
import { registerPeople } from './src/people.mjs';
import { registerFiles } from './src/files.mjs';
import { registerFeedback } from './src/feedback.mjs';
import { registerLinks } from './src/links.mjs';
import { registerTopics, remindTopics } from './src/topics.mjs';
import { registerTimesheet } from './src/timesheet.mjs';
import { createCertificates, createFront, moveToHttps, parseHosts, registerTls, serveRoot } from './src/tls.mjs';
import { clearTotp, registerTwoFactor } from './src/twofactor.mjs';
import { registerSync } from './src/sync.mjs';
import { registerWorkflow } from './src/workflow.mjs';
import { createDesktopWatch } from './src/desktop.mjs';
import { revokeStaleDesks } from './src/auth.mjs';
import { VERSION, APP_NAME } from './src/util.mjs';
import { createLogger } from './src/log.mjs';
import { audit, getMeta, pruneAudit, SCHEMA_VERSION } from './src/db.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--open') out.open = true;
    else if (a === '--no-open') out.open = false;
    else if (a === '--port' || a === '-p') out.port = Number(argv[++i]);
    else if (a === '--host') out.host = argv[++i];
    else if (a === '--data-dir') out.dataDir = argv[++i];
    else if (a === '--tls') out.tls = argv[++i];
    else if (a === '--cert') out.cert = argv[++i];
    else if (a === '--key') out.key = argv[++i];
    else if (a === '--hosts') out.hosts = argv[++i];
    else if (a === '--reset-2fa') out.resetTotp = argv[++i] || '';
    else if (a === '--help' || a === '-h') out.help = true;
  }
  return out;
}

export function networkAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) {
      if (i.family === 'IPv4' && !i.internal && !i.address.startsWith('169.254.')) out.push(i.address);
    }
  }
  return [...new Set(out)];
}

export function resolveDataDir(cliDir) {
  if (cliDir) return path.resolve(cliDir);
  if (process.env.ORBITA_DATA_DIR) return path.resolve(process.env.ORBITA_DATA_DIR);
  return path.join(__dirname, 'data');
}

export async function startServer(options = {}) {
  const dataDir = options.dataDir ? path.resolve(options.dataDir) : resolveDataDir();
  fs.mkdirSync(dataDir, { recursive: true });
  const log = createLogger({ dir: path.join(dataDir, 'logs') });
  let db;
  try { db = new DB(path.join(dataDir, 'orbita.db')); }
  catch (e) { log.error('server', 'Не удалось открыть базу', {}, e); throw e; }
  const env = process.env;
  let certificates;
  try {
    const given = parseHosts(options.hosts ?? env.ORBITA_HOSTS);
    certificates = createCertificates({ dir: path.join(dataDir, 'tls'), mode: options.tls || env.ORBITA_TLS || 'auto', cert: options.cert || env.ORBITA_CERT, key: options.key || env.ORBITA_KEY, extra: () => [...given, ...parseHosts(getMeta(db, 'tls_hosts', ''))], log });
  } catch (e) { log.error('tls', 'Не удалось подготовить сертификат', {}, e); db.close(); throw e; }
  const host = options.host ?? '0.0.0.0';
  let port = options.port ?? 4380;
  // Слежение за сеансами Windows; options.desktop подменяет его в тестах.
  const desktop = process.platform === 'win32' || options.desktop ? createDesktopWatch({
    log, ...(options.desktop || {}),
    onChange: () => {
      const ended = revokeStaleDesks(db, (d) => desktop.same(d));
      if (!ended.length) return;
      for (const s of ended) audit(db, s.impersonated_by || s.user_id, 'session_end', 'user', s.user_id, 'Сеанс Windows отключён, завершён или к нему подключились заново');
      log.info('desktop', 'Входы администратора завершены: сменился сеанс Windows', { count: ended.length });
    },
  }) : null;
  const api = createApi({ db, dataDir, tlsMode: certificates.mode, port, host, log, desktop });
  for (const register of [registerPeople, registerFiles, registerFeedback, registerLinks, registerWorkflow, registerTopics, registerTimesheet, registerTwoFactor, registerTls, registerSync]) register(api, { db, certificates });

  const secured = certificates.mode !== 'off';
  const onRequest = async (req, res) => {
    try {
      if (serveRoot(req, res, certificates.caPem) || (secured && moveToHttps(req, res))) return;
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      if (url.pathname.startsWith('/api/')) {
        await api.handle(req, res, url);
        return;
      }
      if (!['GET', 'HEAD'].includes(req.method)) {
        res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Method Not Allowed');
        return;
      }
      let rel = decodeURIComponent(url.pathname);
      if (rel === '/') rel = '/index.html';
      // Only serve files from the public folder.
      const filePath = path.resolve(PUBLIC_DIR, '.' + rel);
      if (!filePath.startsWith(path.resolve(PUBLIC_DIR) + path.sep) && filePath !== path.resolve(PUBLIC_DIR)) {
        res.writeHead(403); res.end('Forbidden'); return;
      }
      let target = filePath;
      try {
        const stat = fs.statSync(target);
        if (stat.isDirectory()) target = path.join(target, 'index.html');
      } catch { target = ''; }
      if (!target || !fs.existsSync(target)) {
        // SPA fallback for client-side routes
        if (!path.extname(rel)) target = path.join(PUBLIC_DIR, 'index.html');
        else { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Not found'); return; }
      }
      const ext = path.extname(target).toLowerCase();
      const data = fs.readFileSync(target);
      res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Content-Length': data.length,
        'Cache-Control': ext === '.html' ? 'no-cache' : 'no-cache',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'SAMEORIGIN',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'self'",
        'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
      });
      if (req.method === 'HEAD') res.end(); else res.end(data);
    } catch (err) {
      log.error('http', 'Ошибка при отдаче файла', { method: req.method, path: String(req.url || '').split('?')[0] }, err);
      if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      if (!res.writableEnded) res.end('Internal Server Error');
    }
  };
  let server = http.createServer(onRequest);
  if (secured) { const secure = https.createServer(certificates.options(), onRequest); certificates.attach(secure); server = createFront(server, secure); }

  const listen = () => new Promise((resolve, reject) => {
    const onError = (err) => { server.off('listening', onListening); reject(err); };
    const onListening = () => { server.off('error', onError); resolve(); };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, host);
  });
  // Порт по умолчанию занят — пробуем следующие. Явно заданный порт не меняем.
  const lastPort = options.port == null ? port + 20 : port;
  for (;;) {
    try { await listen(); break; } catch (err) {
      if (err.code === 'EADDRINUSE' && port < lastPort) { port++; continue; }
      log.error('server', 'Не удалось занять порт', { host, port }, err);
      desktop?.close(); certificates.close?.(); db.close(); throw err;
    }
  }
  const actualPort = server.address().port;
  // На самом компьютере с сервером достаточно HTTP: запросы не выходят в сеть, и предупреждения о сертификате нет.
  const localUrl = `http://127.0.0.1:${actualPort}`, scheme = secured ? 'https' : 'http';
  const lanUrls = host === '0.0.0.0' || host === '::' ? networkAddresses().map(ip => `${scheme}://${ip}:${actualPort}`) : [`${scheme}://${host}:${actualPort}`];
  if (log.markRunning()) log.warn('server', 'Прошлый запуск завершился аварийно: процесс был убит или пропало питание');
  if (db.migratedFrom) log.info('server', 'Схема базы обновлена', { from: db.migratedFrom.schema, to: SCHEMA_VERSION, backup: db.migratedFrom.backup });
  log.info('server', 'Сервер запущен', { version: VERSION, node: process.version, platform: process.platform, host, port: actualPort, data: dataDir });
  const prune = () => {
    try { db.run('DELETE FROM notifications WHERE created_at<?', new Date(Date.now() - 90 * 86400000).toISOString()); const n = pruneAudit(db); if (n) log.info('audit', 'Удалены старые записи журнала действий', { count: n }); }
    catch (e) { log.error('audit', 'Не удалось очистить журнал действий', {}, e); }
  };
  prune();
  // Срок темы наступает и без чьих-либо действий, поэтому сроки проверяются каждый час.
  const remind = () => { try { remindTopics(db); } catch (e) { log.error('topics', 'Не удалось проверить сроки обсуждений', {}, e); } };
  remind();
  const remindTimer = setInterval(remind, 3600 * 1000); remindTimer.unref();
  const pruneTimer = setInterval(prune, 24 * 3600 * 1000); pruneTimer.unref();
  return {
    log, server, db, api, certificates, port: actualPort, host, dataDir, localUrl, lanUrls,
    async close() {
      clearInterval(pruneTimer); clearInterval(remindTimer); certificates.close?.();
      desktop?.close();
      // Незавершённые соединения не должны задерживать остановку: при закрытии окна Windows даёт несколько секунд.
      const force = setTimeout(() => server.closeAllConnections(), 2000);
      server.closeIdleConnections();
      await new Promise(resolve => server.close(resolve));
      clearTimeout(force);
      db.close();
      log.info('server', 'Сервер остановлен');
      log.markStopped();
    },
  };
}

function openBrowser(url) {
  try {
    const platform = process.platform;
    if (platform === 'win32') {
      const children = [];
      children.push(require_spawn('cmd', ['/c', 'start', '', url]));
    } else if (platform === 'darwin') require_spawn('open', [url]);
    else require_spawn('xdg-open', [url]);
  } catch (e) { console.warn('Не удалось открыть браузер автоматически:', e.message); }
}
import { spawn } from 'node:child_process';
function require_spawn(cmd, args) {
  const child = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true });
  // Ошибка запуска приходит событием: без обработчика она остановила бы сервер.
  child.on('error', (e) => console.warn('Не удалось открыть браузер автоматически:', e.message));
  child.unref();
  return child;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isMain) {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(`${APP_NAME} ${VERSION} — офлайн-таск-менеджер для локальной сети.
Использование: node server.mjs [--port 4380] [--host 0.0.0.0] [--data-dir ./data] [--open|--no-open]
  --tls auto|files|off   auto — собственный сертификат (по умолчанию), files — из файлов --cert и --key, off — без шифрования
  --hosts имя1,имя2      дополнительные имена сервера для сертификата
  --reset-2fa ЛОГИН      выключить двухфакторную защиту, если потеряны телефон и коды восстановления`);
    process.exit(0);
  }
  if (args.resetTotp !== undefined) {
    const file = path.join(resolveDataDir(args.dataDir), 'orbita.db');
    if (!fs.existsSync(file)) { console.error(`База не найдена: ${file}`); process.exit(1); }
    const db = new DB(file), user = db.get('SELECT * FROM users WHERE username=?', args.resetTotp.trim().toLowerCase());
    if (user) { clearTotp(db, user.id); audit(db, null, 'totp_off', 'user', user.id, `${user.username}: сброшено на компьютере с сервером`); }
    db.close(); console.log(user ? `Двухфакторная защита выключена: ${user.username}` : `Пользователь не найден: ${args.resetTotp}`); process.exit(user ? 0 : 1);
  }
  if (args.port !== undefined && !(Number.isInteger(args.port) && args.port >= 0 && args.port <= 65535)) {
    console.error('Некорректный порт: укажите число от 0 до 65535.');
    process.exit(1);
  }
  startServer({ port: args.port, host: args.host, dataDir: args.dataDir, tls: args.tls, cert: args.cert, key: args.key, hosts: args.hosts }).then((srv) => {
    console.log(`\n  ${APP_NAME} ${VERSION} — офлайн-таск-менеджер`);
    console.log(`  Локальный адрес: ${srv.localUrl}`);
    for (const u of srv.lanUrls) console.log(`  Для компьютеров и Android в локальной сети: ${u}`);
    if (srv.certificates.caPem && srv.lanUrls.length) console.log(`  Сертификат для рабочих мест: ${srv.lanUrls[0].replace('https:', 'http:')}/ca.crt`);
    if (srv.certificates.mode === 'off') console.log('  ВНИМАНИЕ: шифрование выключено, пароли идут по сети открытым текстом.');
    console.log(`  База данных: ${path.join(srv.dataDir, 'orbita.db')}`);
    console.log(`  Журнал: ${srv.log.file}`);
    console.log('  Интернет не используется. Для остановки нажмите Ctrl+C.\n');
    const shouldOpen = args.open === true || (args.open === undefined && process.env.ORBITA_OPEN === '1');
    if (shouldOpen) openBrowser(srv.localUrl);
    let stopping = false;
    const shutdown = async (signal) => {
      if (stopping) return; stopping = true;
      srv.log.info('server', 'Получен сигнал остановки', { signal });
      try { await srv.close(); } catch (e) { srv.log.error('server', 'Ошибка при остановке', {}, e); }
      process.exit(0);
    };
    // SIGHUP — закрытие окна консоли, SIGBREAK — Ctrl+Break в Windows.
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(signal, shutdown);
    const crash = (title) => (err) => {
      srv.log.fatal('server', title, err instanceof Error ? err : new Error(String(err)));
      srv.db.close(); srv.log.markStopped(); process.exit(1);
    };
    process.on('uncaughtException', crash('Аварийное завершение: необработанная ошибка'));
    process.on('unhandledRejection', crash('Аварийное завершение: необработанный отказ промиса'));
  }).catch((err) => { console.error('Не удалось запустить сервер:', err.message); process.exit(1); });
}
