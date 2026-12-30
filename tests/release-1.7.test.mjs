// Возможности 1.7.0: сертификаты, двухфакторная защита, табель, ссылки на вики, диаграмма Ганта, личные настройки.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { execFile, spawnSync } from 'node:child_process';
import { domainToASCII } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { dropV8, makeApp, makePhone, root } from './helpers.mjs';
import { DB, SCHEMA_VERSION } from '../src/db.mjs';
import { startServer } from '../server.mjs';
import { base32, checkTotp, totpCode } from '../src/twofactor.mjs';
import { parseHosts } from '../src/tls.mjs';
import { qrMatrix } from '../src/qr.mjs';

const fromBase32 = (t) => { const b = [...t].map(c => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join(''); return Buffer.from(b.match(/.{8}/g).map(x => parseInt(x, 2))); };
const get = (url, options = {}) => new Promise((resolve, reject) => { (url.startsWith('https') ? https : http).get(url, { agent: false, ...options }, (res) => { let body = ''; const cert = res.socket.getPeerCertificate?.(true); res.on('data', d => { body += d; }).on('end', () => resolve({ status: res.statusCode, headers: res.headers, body, cert })); }).on('error', reject); });
const lan = (srv) => srv.lanUrls[0];
const user = async (app, username, extra = {}) => { const { id } = await app.ok('POST', '/api/users', { username, display_name: username, password: 'password1', ...extra }); return { id, token: extra.role === 'none' ? null : await app.login(username, 'password1') }; };
/** Включает защиту и возвращает ключ и коды восстановления. */
async function enable(app, token) {
  const { secret, qr } = await app.ok('POST', '/api/me/2fa/start', {}, token); const key = fromBase32(secret); assert.match(qr, /^data:image\/svg\+xml;base64,/);
  return { key, ...(await app.ok('POST', '/api/me/2fa/confirm', { code: totpCode(key) }, token)) };
}
// Один и тот же код второй раз не принимается, поэтому берётся код следующего шага: сервер допускает расхождение часов на шаг.
const nextCode = (key) => totpCode(key, Date.now() + 30000);

test('№26: свой корневой сертификат, HTTPS в сети, переход со старого адреса', { skip: process.platform === 'win32' }, async (t) => {
  const app = await makeApp(t, { host: '0.0.0.0' }), { srv, dir, ok } = app; if (!srv.lanUrls.length) { t.skip('Нет сетевого интерфейса'); return; }
  const url = lan(srv), plain = url.replace('https:', 'http:'), ca = fs.readFileSync(path.join(dir, 'tls', 'ca.crt'), 'utf8'), crt = new crypto.X509Certificate(ca);
  assert.match(url, /^https:/); assert.ok(crt.ca && crt.verify(crt.publicKey)); assert.ok(new Date(crt.validTo) - Date.now() > 3600 * 86400000); if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(dir, 'tls', 'ca.key')).mode & 0o777, 0o600);
  // Тот, кто установил корневой сертификат, подключается без предупреждений; остальные — нет.
  const secure = await get(url + '/api/public', { ca }); assert.equal(secure.status, 200); assert.equal(new crypto.X509Certificate(secure.cert.raw).checkIssued(crt), true); await assert.rejects(get(url + '/api/public'), /self.signed|issuer/);
  const openssl = (args) => new Promise(r => { execFile('openssl', args, (e, out, err) => r(e?.code === 'ENOENT' ? null : out + err)).stdin?.end(); });
  const chain = await openssl(['s_client', '-connect', url.slice(8), '-CAfile', path.join(dir, 'tls', 'ca.crt'), '-x509_strict', '-verify_return_error']); if (chain) assert.match(chain, /Verification: OK/);
  // Тот же порт отвечает и на обычный HTTP: запросы программы отклоняются, страница ведёт на новый адрес, сертификат скачивается.
  const old = await get(plain + '/api/state'); assert.equal(old.status, 426); assert.match(old.body, /Обновите страницу/); const page = await get(plain + '/?x="><script>'); assert.equal(page.status, 200); assert.ok(page.body.includes(`href="${url}/`) && !page.body.includes('x="><script>'));
  assert.equal((await get(plain + '/js/core.js')).headers.location, url + '/js/core.js'); for (const u of [plain, srv.localUrl]) { const f = await get(u + '/ca.crt'); assert.equal(f.body, ca); assert.match(f.headers['content-disposition'], /orbita-ca\.crt/); }
  assert.equal((await get(srv.localUrl + '/api/public')).status, 200); // на самом компьютере с сервером HTTP остаётся
  // Новое имя сервера попадает в сертификат сразу, корневой при этом прежний.
  await ok('PUT', '/api/admin/tls', { extra: 'orbita.zavod.local, сервер.рф' }); const info = await ok('GET', '/api/admin/tls'); assert.ok(info.hosts.includes('orbita.zavod.local') && info.hosts.includes(domainToASCII('сервер.рф'))); assert.equal(info.fingerprint, crt.fingerprint256);
  assert.match((await get(url + '/api/public', { ca })).cert.subjectaltname, /orbita\.zavod\.local/); await assert.rejects(ok('PUT', '/api/admin/tls', { extra: 'а b/c' }), /Неверное имя/); assert.equal((await get(srv.localUrl + '/data/tls/ca.key')).body.includes('PRIVATE'), false);
  const staff = await user(app, 'ivan'); await assert.rejects(ok('GET', '/api/admin/tls', undefined, staff.token), /403/);
  // Открытые вкладки держат соединение, но остановке сервера не мешают.
  const agent = new https.Agent({ keepAlive: true }); await get(url + '/api/public', { ca, agent }); const from = Date.now(); await srv.close(); assert.ok(Date.now() - from < 3000); agent.destroy();
});

test('№26: сертификат сохраняется между запусками, свои файлы, режим без шифрования, имена', async (t) => {
  const app = await makeApp(t, { host: '0.0.0.0' }), before = app.srv.certificates.info().fingerprint; await app.srv.close();
  const run = async (o) => { const s = await startServer({ port: 0, host: '0.0.0.0', dataDir: app.dir, ...o }); return s; };
  let s = await run({}); assert.equal(s.certificates.info().fingerprint, before); const leaf = s.certificates.options(); await s.close();
  const cert = path.join(app.dir, 'c.pem'), key = path.join(app.dir, 'k.pem'); fs.writeFileSync(cert, leaf.cert); fs.writeFileSync(key, leaf.key);
  s = await run({ tls: 'files', cert, key }); assert.equal(s.certificates.info().mode, 'files'); assert.equal((await get(s.localUrl + '/ca.crt')).headers['content-type'].includes('x509'), false); await s.close();
  s = await run({ tls: 'off' }); if (s.lanUrls.length) { assert.match(lan(s), /^http:/); assert.equal((await get(lan(s) + '/api/public')).status, 200); } await s.close();
  await assert.rejects(run({ tls: 'да' }), /Неизвестный режим/); fs.writeFileSync(path.join(app.dir, 'tls', 'ca.key'), 'мусор'); await assert.rejects(run({}), /повреждён/);
  assert.deepEqual(parseHosts('A.local  [::1],10.0.0.5'), ['a.local', '::1', '10.0.0.5']); await app.srv.close().catch(() => {});
});

test('№31: коды по стандарту RFC 6238 и QR-код', () => {
  const secret = Buffer.from('12345678901234567890'); for (const [sec, code] of [[59, '287082'], [1111111109, '081804'], [1111111111, '050471'], [1234567890, '005924'], [2000000000, '279037'], [20000000000, '353130']]) assert.equal(totpCode(secret, sec * 1000), code);
  assert.equal(base32(secret), 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'); const at = 59000, step = checkTotp(secret, '287082', 0, at); assert.equal(step, 1); assert.equal(checkTotp(secret, '287082', step, at), 0); assert.equal(checkTotp(secret, '287082', 0, at + 90000), 0);

  const m = qrMatrix('otpauth://totp/Orbita:ivanov?secret=JBSWY3DPEHPK3PXP&issuer=Orbita'); assert.equal((m.length - 17) % 4, 0); assert.ok(m.every(r => r.length === m.length)); assert.deepEqual(m[0].slice(0, 8), [1, 1, 1, 1, 1, 1, 1, 0]); assert.throws(() => qrMatrix('я'.repeat(300)), /длинный/);
});

test('№31: включает любой, выключает только администратор, вход по коду и коду восстановления', async (t) => {
  const app = await makeApp(t), { ok, raw, srv } = app; const ivan = await user(app, 'ivan');
  await assert.rejects(ok('POST', '/api/me/2fa/confirm', { code: '000000' }, ivan.token), /QR-код/); const f = await enable(app, ivan.token); assert.equal(f.recovery.length, 10); assert.match(f.recovery[0], /^[a-z2-9]{5}-[a-z2-9]{5}$/);
  const st = await ok('GET', '/api/state', undefined, ivan.token); assert.equal(st.me.totp, true); assert.ok(!JSON.stringify(st).includes('totp_secret')); const row = srv.db.get('SELECT * FROM users WHERE id=?', ivan.id); assert.ok(!Buffer.from(row.totp_secret).includes(f.key)); assert.ok(!srv.db.get('SELECT hash FROM recovery_codes').hash.includes('-'));
  // Вход: одного пароля мало, повторный и неверный коды не подходят.
  const login = (code, password = 'password1') => raw(null, 'POST', '/api/auth/login', { username: 'ivan', password, code }); assert.deepEqual((await login()).data, { need_code: true }); assert.equal((await login('123')).status, 401); assert.equal((await login(undefined, 'неверный')).data.need_code, undefined);
  assert.equal((await login(totpCode(f.key))).status, 401); const code = nextCode(f.key), good = await login(code); assert.equal(good.status, 200); assert.ok(good.data.token && good.data.state); assert.equal((await login(code)).status, 401);
  const byRecovery = await login(f.recovery[0].toUpperCase()); assert.equal(byRecovery.data.recovery_left, 9); assert.equal((await login(f.recovery[0])).status, 401); assert.ok(srv.db.get("SELECT 1 AS x FROM audit_log WHERE action='recovery_code'"));
  // Сам пользователь выключить не может; администратор подтверждает своим паролем.
  const off = (body, token = app.admin, id = ivan.id) => raw(token, 'POST', `/api/users/${id}/2fa/disable`, body); assert.equal((await off({ password: 'password1' }, ivan.token)).status, 403); assert.equal((await off({ password: 'мимо' })).status, 400);
  assert.equal((await off({ password: 'admin12345' })).status, 200); assert.equal((await raw(good.data.token, 'GET', '/api/state')).status, 401); assert.ok((await login()).data.token);
  // Администратор включает и выключает защиту и себе: нужен ещё и код.
  const a = await enable(app, app.admin), adminId = st.users.find(u => u.role === 'admin').id; assert.equal((await off({ password: 'admin12345' }, app.admin, adminId)).status, 400); assert.equal((await off({ password: 'admin12345', code: a.recovery[1] }, app.admin, adminId)).status, 200); assert.equal((await ok('GET', '/api/state')).me.totp, false); 
});

test('№31: обязательная защита для роли, режим «войти как», потеря ключа, сброс с компьютера сервера', async (t) => {
  const app = await makeApp(t), { ok, raw, dir, srv } = app; const ivan = await user(app, 'ivan');
  await assert.rejects(ok('PUT', '/api/admin/2fa', { required: ['admin'] }), /Сначала включите/); await ok('PUT', '/api/admin/2fa', { required: ['member', 'мусор'] }); assert.deepEqual((await ok('GET', '/api/admin/2fa')).required, ['member']);
  const blocked = await raw(ivan.token, 'GET', '/api/state'); assert.equal(blocked.status, 403); assert.equal(blocked.data.details.setup, 'totp'); const pending = await raw(null, 'POST', '/api/auth/login', { username: 'ivan', password: 'password1' }); assert.equal(pending.data.setup, 'totp'); assert.equal(pending.data.state, undefined);
  // Администратор работает от имени пользователя без его телефона, но включить ему защиту не может.
  const as = (await ok('POST', '/api/admin/impersonate', { user_id: ivan.id })).token; assert.equal((await raw(as, 'GET', '/api/state')).status, 200); assert.equal((await raw(as, 'POST', '/api/me/2fa/start', {})).status, 403);
  const f = await enable(app, ivan.token); assert.equal((await raw(ivan.token, 'GET', '/api/state')).status, 200); const a = await enable(app, app.admin); await ok('PUT', '/api/admin/2fa', { required: ['admin', 'member'] }); const adminId = (await ok('GET', '/api/state')).me.id; assert.equal((await raw(app.admin, 'POST', `/api/users/${adminId}/2fa/disable`, { password: 'admin12345', code: a.recovery[0] })).status, 409);
  // Базу перенесли без secret.key: код проверить нельзя, но код восстановления действует.
  const key = path.join(dir, 'secret.key'), saved = fs.readFileSync(key); assert.equal(fs.statSync(key).mode & 0o77, process.platform === 'win32' ? fs.statSync(key).mode & 0o77 : 0); fs.rmSync(key); const login = (code) => raw(null, 'POST', '/api/auth/login', { username: 'ivan', password: 'password1', code });
  assert.equal((await login(nextCode(f.key))).status, 409); assert.equal((await login(f.recovery[2])).status, 200); fs.writeFileSync(key, saved); assert.equal((await login(nextCode(f.key))).status, 200);
  // Подбор кода ограничен отдельно от пароля.
  let last; for (let i = 0; i < 25; i++) last = await login('000000'); assert.equal(last.status, 429);
  const cli = (name) => spawnSync(process.execPath, [path.join(root, 'server.mjs'), '--data-dir', dir, '--reset-2fa', name], { encoding: 'utf8' }); assert.equal(cli('admin').status, 0); assert.equal(cli('никто').status, 1); assert.equal(srv.db.get('SELECT totp_enabled AS x FROM users WHERE id=?', adminId).x, 0);
});

const sheet = async (app) => { const d = await app.ok('GET', '/api/timesheet?month=2026-06'), st = Object.fromEntries(d.statuses.map(s => [s.short, s])); return { d, st, save: (extra, token) => app.ok('PUT', '/api/timesheet/settings', { work_days: [1, 2, 3, 4, 5], hours: 8, statuses: d.statuses, ...extra }, token) }; };

test('№29: дополнительные выходные и сокращённые дни', async (t) => {
  const app = await makeApp(t), { ok } = app; const ivan = await user(app, 'ivan'), { st, save } = await sheet(app); const add = (b) => ok('POST', '/api/timesheet/entries', { user_ids: [ivan.id], status_id: st['Я'].id, ...b });
  // 8–12 июня 2026: рабочая неделя. Запись внесена до того, как администратор отметил сокращённый день.
  await add({ from: '2026-06-11' }); await add({ from: '2026-06-10', hours: 5 });
  await save({ special: [{ date: '2026-06-12', kind: 'off', note: 'День России' }, { date: '2026-06-11', kind: 'short', minutes: 90 }] });
  const mins = async () => Object.fromEntries((await ok('GET', '/api/timesheet?month=2026-06')).entries.map(e => [e.date.slice(8), e.minutes])); assert.deepEqual(await mins(), { 10: 300, 11: 390 });
  const r = await add({ from: '2026-06-08', to: '2026-06-14', replace: true }); assert.deepEqual([r.created, r.replaced, r.minutes], [2, 2, 480 * 3 + 390]); assert.deepEqual(await mins(), { '08': 480, '09': 480, 10: 480, 11: 390 });
  await add({ from: '2026-06-12', hours: 3 }); assert.equal((await mins())[12], 180); // в выходной можно записать один день
  await add({ from: '2026-06-11', replace: true }); assert.equal((await mins())[11], 390); await add({ from: '2026-06-11', hours: 8, replace: true }); assert.equal((await mins())[11], 480); // явно указанные часы не меняются
  const sick = await add({ from: '2026-06-08', to: '2026-06-12', status_id: st['Б'].id, replace: true }); assert.equal(sick.minutes, 0); await add({ from: '2026-06-11', replace: true }); await save({ special: [] }); assert.equal((await mins())[11], 480); // отметку сняли — норма вернулась
  for (const [special, text] of [[[{ date: '2026-06-11', kind: 'off' }, { date: '2026-06-11', kind: 'short', minutes: 60 }], /дважды/], [[{ date: '2026-06-11', kind: 'short', minutes: 0 }], /сокращён/], [[{ date: '2026-02-30', kind: 'off' }], /Некорректная дата/]]) await assert.rejects(save({ special }), text);
});

test('№28, №36, №30: периоды, отдел по умолчанию, итоговые столбцы', async (t) => {
  const app = await makeApp(t), { ok } = app; const ivan = await user(app, 'ivan'), { d, save } = await sheet(app); const dept = d.departments[0].id;
  const periods = [{ name: 'Первая половина', kind: 'rel', from_day: 1, to_day: 15 }, { name: 'Вторая половина', kind: 'rel', from_day: 16, to_day: null }, { name: 'Квартал', kind: 'abs', from: '2026-04-01', to: '2026-06-30' }];
  await save({ periods, default_department_id: dept, statuses: d.statuses.map(s => ({ ...s, total: ['К', 'Б'].includes(s.short) })) }); let now = await ok('GET', '/api/timesheet?month=2026-06');
  assert.deepEqual(now.settings.periods, periods); assert.equal(now.settings.default_department_id, dept); assert.deepEqual(now.statuses.filter(s => s.total).map(s => s.short).sort(), ['Б', 'К']);
  await ok('POST', '/api/timesheet/entries', { user_ids: [ivan.id], status_id: d.statuses[0].id, from: '2026-04-30', to: '2026-06-01' }); const dates = async (q) => (await ok('GET', '/api/timesheet?' + q)).entries.map(e => e.date);
  assert.deepEqual([(await dates('from=2026-05-30&to=2026-06-02')), (await dates('month=2026-04'))], [['2026-06-01'], ['2026-04-30']]); await assert.rejects(ok('GET', '/api/timesheet?from=2024-01-01&to=2026-01-01'), /длиннее года/);
  await assert.rejects(save({ periods: [...periods, ...periods] }), /не больше 4/); await assert.rejects(save({ periods: [periods[0], periods[0]] }), /повторяются/); await assert.rejects(save({ periods: [{ name: 'Х', kind: 'rel', from_day: 20, to_day: 10 }] }), /первое не больше/); await assert.rejects(save({ periods: [{ name: 'Х', kind: 'abs', from: '2026-06-01' }] }), /обе даты/);
  // Страница прежней версии не присылает новых настроек — они сохраняются.
  await save({ hours: 7 }); now = await ok('GET', '/api/timesheet?month=2026-06'); assert.deepEqual([now.settings.hours, now.settings.periods.length, now.settings.default_department_id], [7, 3, dept]);
});

test('№27, №33: удаление за период и журнал правок', async (t) => {
  const app = await makeApp(t), { ok, raw } = app; const ivan = await user(app, 'ivan'), petr = await user(app, 'petr'), anna = await user(app, 'anna'), { st, save } = await sheet(app); await save({ editor_ids: [anna.id] });
  await ok('POST', '/api/timesheet/entries', { user_ids: [ivan.id, petr.id], status_id: st['Я'].id, from: '2026-06-01', to: '2026-06-05' }, anna.token); const e = (await ok('GET', '/api/timesheet?month=2026-06')).entries.find(x => x.user_id === ivan.id && x.date === '2026-06-03'); await ok('PATCH', '/api/timesheet/entries/' + e.id, { status_id: st['К'].id, hours: 6, comment: 'Тула' }, anna.token); await ok('PATCH', '/api/timesheet/entries/' + e.id, { hours: 6 }, anna.token);
  const del = (b, token) => raw(token || app.admin, 'POST', '/api/timesheet/entries/delete', { user_ids: [ivan.id, petr.id], from: '2026-06-02', to: '2026-06-04', ...b }); assert.equal((await del({}, anna.token)).status, 403); assert.deepEqual((await del({ preview: true })).data, { count: 6, people: 2, minutes: 5 * 480 + 360 }); assert.equal((await ok('GET', '/api/timesheet?month=2026-06')).entries.length, 10);
  assert.equal((await del({ status_id: st['К'].id })).data.count, 1); assert.equal((await del({})).data.count, 5); assert.deepEqual((await ok('GET', '/api/timesheet?month=2026-06')).entries.map(x => x.date.slice(8)), ['01', '01', '05', '05']); assert.equal((await del({ user_ids: [] })).status, 400);
  // От имени Анны пишет администратор: в журнале видны оба.
  const as = (await ok('POST', '/api/admin/impersonate', { user_id: anna.id })).token; await ok('POST', '/api/timesheet/entries', { user_ids: [ivan.id], status_id: st['Б'].id, from: '2026-06-01', replace: true }, as);
  const log = (q = '', token = anna.token) => ok('GET', '/api/timesheet/log?' + q, undefined, token), { entries } = await log('from=2026-06-01&to=2026-06-30'); assert.deepEqual(entries.map(x => [x.action, x.user_name, x.actor_name]), [['add', 'ivan', 'anna'], ['delete', 'petr', 'Админ'], ['delete', 'ivan', 'Админ'], ['delete', 'ivan', 'Админ'], ['update', 'ivan', 'anna'], ['add', 'petr', 'anna'], ['add', 'ivan', 'anna']]);
  assert.equal(entries[0].admin_name, 'Админ'); assert.match(entries[0].details, /заменено: Я — 1/); assert.equal(entries[4].details, 'Я → К; 8 ч → 6 ч; комментарий: «» → «Тула»'); assert.match(entries[2].details, /дней: 2 \(Я — 2\), 16 ч/); assert.equal((await log('from=2026-07-01&to=2026-07-31')).entries.length, 0);
  const page = await log('limit=3'); assert.ok(page.hasMore); assert.equal((await log('limit=200&before=' + page.entries[2].id)).entries.length, 5); assert.match((await log('limit=200')).entries.at(-1).details, /ведут табель: anna/); await assert.rejects(log('', ivan.token), /403/);
});

test('№35: адрес вики приводится к общему виду', async (t) => {
  const app = await makeApp(t), { ok } = app; for (const [url, want] of [['wiki.zavod.local', 'https://wiki.zavod.local'], ['https://wiki:8443/a/15?x=1', 'https://wiki:8443'], ['http://srv/wiki/', 'http://srv/wiki'], ['', '']]) { assert.equal((await ok('PUT', '/api/admin/wiki', { url })).url, want); assert.equal((await ok('GET', '/api/state')).wiki_url, want); }
  await assert.rejects(ok('PUT', '/api/admin/wiki', { url: 'https://u:p@wiki' }), /логин/); await assert.rejects(ok('PUT', '/api/admin/wiki', { url: 'http://' }), /Укажите адрес/); const ivan = await user(app, 'ivan'); await assert.rejects(ok('PUT', '/api/admin/wiki', { url: 'x' }, ivan.token), /403/);
});

test('№32, №34: отметка для диаграммы Ганта и личные настройки — сервер, права, обмен с телефоном', async (t) => {
  const app = await makeApp(t), { ok, project } = app; const ivan = await user(app, 'ivan'); await ok('POST', `/api/projects/${project.id}/members`, { user_id: ivan.id }); const task = async (b) => (await ok('POST', '/api/tasks', { project_id: project.id, title: 'Т', assignee_ids: [ivan.id], ...b })).id, find = async (id) => (await ok('GET', '/api/state')).tasks.find(x => x.id === id);
  const a = await task(), b = await task({ show_gantt: false }); assert.deepEqual([(await find(a)).show_gantt, (await find(b)).show_gantt], [1, 0]); await ok('PATCH', '/api/tasks/' + a, { show_gantt: 0, base: { show_gantt: 1 } }); assert.equal((await find(a)).show_gantt, 0); assert.ok((await ok('GET', `/api/tasks/${a}/history`)).history.some(h => h.field === 'show_gantt')); await assert.rejects(ok('PATCH', '/api/tasks/' + a, { show_gantt: 1 }, ivan.token), /403/);
  await ok('PATCH', '/api/me/prefs', { comments_in_details: true, лишнее: 1 }, ivan.token); assert.deepEqual((await ok('GET', '/api/state', undefined, ivan.token)).me.prefs, { comments_in_details: true }); assert.deepEqual((await ok('GET', '/api/state')).me.prefs, {}); await ok('PUT', '/api/admin/wiki', { url: 'https://wiki' });
  // Телефон получает настройки, меняет отметку и возвращает её на компьютер.
  const snap = () => ok('GET', '/api/usb/export?device=p', undefined, app.admin), phone = makePhone(); phone.load(await snap()); assert.equal(phone.state.wiki_url, 'https://wiki'); await phone.req('PATCH', '/api/tasks/' + a, { show_gantt: 1 }); await phone.req('PATCH', '/api/me/prefs', { comments_in_details: true }); const n = await phone.req('POST', '/api/tasks', { project_id: project.id, title: 'С телефона', show_gantt: 0 }); assert.equal(n.show_gantt, 0);
  const res = await ok('POST', '/api/usb/sync', phone.export()); assert.deepEqual((res.result || res).conflicts, []); assert.equal((await find(a)).show_gantt, 1); assert.equal((await ok('GET', '/api/state')).tasks.find(x => x.title === 'С телефона').show_gantt, 0); phone.load(await snap()); assert.equal(phone.state.me.prefs.comments_in_details, true);
  // Снимок и пакет прежней версии: отметки нет, задача показывается, лишних изменений не возникает.
  const old = await snap(); old.data.tasks.forEach(x => { delete x.show_gantt; }); delete old.data.settings; const phone2 = makePhone(); phone2.load(old); assert.ok(phone2.state.tasks.every(x => x.show_gantt === 1)); assert.equal(phone2.export().changes.tasks.length, 0);
  await phone2.req('PATCH', '/api/tasks/' + a, { title: 'Новое имя' }); const pkg = phone2.export(); for (const x of pkg.changes.tasks) { delete x.values.show_gantt; delete x.base.show_gantt; } const r2 = await ok('POST', '/api/usb/sync', pkg); assert.deepEqual((r2.result || r2).conflicts, []); assert.equal((await find(a)).title, 'Новое имя');
});

test('Обновление базы 1.6.0: данные на месте, журнал табеля наполнен прежними записями', async (t) => {
  const app = await makeApp(t), { ok, dir, srv, project } = app; const { st } = await sheet(app), me = (await ok('GET', '/api/state')).me.id; await ok('POST', '/api/timesheet/entries', { user_ids: [me], status_id: st['Я'].id, from: '2026-06-01' }); await ok('POST', '/api/tasks', { project_id: project.id, title: 'Т' }); srv.db.db?.exec?.('PRAGMA wal_checkpoint(TRUNCATE)');
  const file = path.join(dir, 'old.db'); srv.db.run(`VACUUM INTO '${file}'`); const d = new DatabaseSync(file); dropV8(d); d.exec('PRAGMA user_version=7'); d.close();
  const db = new DB(file); t.after(() => db.close()); assert.equal(db.get('PRAGMA user_version').user_version, SCHEMA_VERSION); assert.ok(fs.existsSync(db.migratedFrom.backup)); assert.equal(db.get('SELECT show_gantt AS x FROM tasks').x, 1); assert.equal(db.get('SELECT totp_enabled AS x FROM users').x, 0);
  const log = db.all('SELECT * FROM timesheet_log'); assert.equal(log.length, 1); assert.equal(log[0].action, 'add'); assert.match(log[0].details, /01\.06\.2026/);
});
