import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { spawn } from 'node:child_process';
import { createLogger } from '../src/log.mjs';
import { pruneAudit, setMeta } from '../src/db.mjs';
import { VERSION } from '../src/util.mjs';
import { makeApp, makePhone, root } from './helpers.mjs';

const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'orbita-test-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');

test('Файл журнала: ротация, одна запись — одна строка, токены скрыты', (t) => {
  const dir = tmp(t); const log = createLogger({ dir, maxBytes: 1000, maxFiles: 3 });
  for (let i = 0; i < 60; i++) log.info('t', 'запись ' + i, { i });
  const files = fs.readdirSync(dir).sort();
  assert.deepEqual(files, ['orbita.log', 'orbita.log.1', 'orbita.log.2']);
  for (const f of files) assert.ok(fs.statSync(path.join(dir, f)).size <= 1000);
  const all = log.readAll().toString(); assert.ok(all.includes('запись 59')); assert.ok(!all.includes('запись 0 '));
  assert.ok(all.indexOf('запись 58') < all.indexOf('запись 59'));
  const l2 = createLogger({ dir: tmp(t) });
  l2.warn('t', 'строка\nFATAL подделка', { h: 'Bearer abc.def', k: 'x'.repeat(50) });
  const text = l2.readAll().toString(); assert.equal(text.split('\n').length, 2); assert.ok(!text.includes('abc.def')); assert.ok(!text.includes('xxxx'));
});

test('Недоступная папка журнала не останавливает сервер', (t) => {
  const file = path.join(tmp(t), 'занято'); fs.writeFileSync(file, '');
  createLogger({ dir: file }).info('t', 'x');
});

test('Внутренняя ошибка: код в ответе и подробности в журнале', async (t) => {
  const { srv, raw, admin } = await makeApp(t);
  srv.api.add('GET', '/api/test-boom', () => { throw new Error('поломка'); });
  const r = await raw(admin, 'GET', '/api/test-boom?secret=1');
  const code = r.data.error.match(/: ([0-9a-f]{8})$/)[1];
  assert.equal(r.status, 500); assert.ok(!JSON.stringify(r.data).includes('поломка'));
  const text = srv.log.readAll().toString();
  assert.match(text, new RegExp(`code=${code} method=GET path=/api/test-boom user=1`)); assert.match(text, /поломка\n\s+at /); assert.ok(!text.includes('secret'));
  assert.ok(!text.includes(admin)); assert.ok(!text.includes('admin12345'));
});

async function launch(t, dir, code) {
  const file = path.join(tmp(t), 'run.mjs');
  // Сервер запускается как основной модуль, чтобы сработали обработчики аварий и сигналов.
  fs.writeFileSync(file, `process.argv[1] = ${JSON.stringify(path.join(root, 'server.mjs'))}; process.argv.push('--port','0','--host','127.0.0.1','--data-dir',${JSON.stringify(dir)}); await import(${JSON.stringify('file://' + path.join(root, 'server.mjs'))}); ${code}`);
  const log = path.join(dir, 'logs', 'orbita.log');
  const starts = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('Сервер запущен').length : 1);
  const before = starts();
  const p = spawn(process.execPath, [file], { stdio: 'ignore' });
  const exit = new Promise(r => p.once('exit', (c, s) => r(c ?? s)));
  const started = async () => { for (let i = 0; i < 200 && starts() === before; i++) await new Promise(r => setTimeout(r, 25)); await new Promise(r => setTimeout(r, 100)); };
  return { p, exit, started, text: () => fs.readFileSync(log, 'utf8') };
}
test('Авария, остановка и убитый процесс различаются в журнале', { skip: process.platform === 'win32' }, async (t) => {
  let dir = tmp(t);
  const crash = await launch(t, dir, "setTimeout(() => { Promise.reject(new Error('бах')); }, 300);");
  assert.equal(await crash.exit, 1); assert.match(crash.text(), /FATAL \[server\] Аварийное завершение.*\n\s+Error: бах/);
  dir = tmp(t);
  const killed = await launch(t, dir, ''); await killed.started(); killed.p.kill('SIGKILL'); await killed.exit;
  const next = await launch(t, dir, ''); await next.started(); next.p.kill('SIGHUP'); assert.equal(await next.exit, 0);
  assert.match(next.text(), /WARN {2}\[server\] Прошлый запуск завершился аварийно/); assert.match(next.text(), /signal=SIGHUP[\s\S]*Сервер остановлен/);
  const clean = await launch(t, dir, ''); await clean.started(); clean.p.kill('SIGTERM'); await clean.exit;
  assert.equal(clean.text().match(/Прошлый запуск/g).length, 1);
});

test('«Войти как»: администратор виден в журнале и истории, в том числе через USB и вложенный вход', async (t) => {
  const { ok, raw, login, project } = await makeApp(t);
  const ivan = await ok('POST', '/api/users', { username: 'ivan', display_name: 'Иван', password: 'ivan12345' });
  const boss = await ok('POST', '/api/users', { username: 'boss', display_name: 'Второй админ', password: 'boss12345', role: 'admin' });
  await ok('POST', `/api/projects/${project.id}/members`, { user_id: ivan.id, role: 'member' });
  const asBoss = (await ok('POST', '/api/admin/impersonate', { user_id: boss.id })).token;
  const asIvan = (await ok('POST', '/api/admin/impersonate', { user_id: ivan.id }, asBoss)).token;
  const { id } = await ok('POST', '/api/tasks', { project_id: project.id, title: 'A', control_ids: [ivan.id] }, asIvan);
  await ok('POST', '/api/tasks', { project_id: project.id, title: 'Своя' }, await login('ivan', 'ivan12345'));
  const snap = await ok('GET', '/api/usb/export?device=x', undefined, asIvan);
  const phone = makePhone(); phone.load(snap); await phone.req('PATCH', `/api/tasks/${id}`, { title: 'B' });
  assert.equal((await ok('POST', '/api/usb/sync', phone.export(), asIvan)).result.applied, 1);
  const history = (await ok('GET', `/api/tasks/${id}/history`)).history;
  assert.deepEqual(history.map(h => [h.field, h.user_id, h.acting_admin_name]), [['title', ivan.id, 'Админ'], ['created', ivan.id, 'Админ']]);
  await ok('POST', '/api/auth/logout', {}, asIvan); assert.equal((await raw(asIvan, 'GET', '/api/auth/me')).status, 401);
  const marked = (await ok('GET', '/api/admin/audit?impersonated=1')).entries;
  assert.ok(marked.every(e => e.acting_admin_id === 1 && e.acting_admin_name === 'Админ'));
  for (const a of ['task_create', 'task_update', 'usb_import', 'impersonate_end']) assert.ok(marked.some(e => e.action === a && e.user_name === 'Иван'), a);
  const own = (await ok('GET', '/api/admin/audit?action=task_create')).entries.find(e => e.details.includes('Своя')); assert.equal(own.acting_admin_id, null);
  await ok('DELETE', `/api/users/${ivan.id}`);
  assert.ok((await ok('GET', '/api/admin/audit?action=task_create')).entries.every(e => e.user_name === 'Иван'));
});

test('Журнал действий: недостающие события, блокировка один раз, личные записи без заголовков', async (t) => {
  const { ok, raw, login, project } = await makeApp(t);
  const task = await ok('POST', '/api/tasks', { project_id: project.id, title: 'T' });
  const c = await ok('POST', `/api/tasks/${task.id}/comments`, { body: 'текст комментария' }); await ok('DELETE', `/api/comments/${c.id}`);
  const n = await ok('POST', '/api/notes', { title: 'СЕКРЕТ' }); await ok('PATCH', `/api/notes/${n.id}`, { title: 'СЕКРЕТ2' }); await ok('DELETE', `/api/notes/${n.id}`);
  const e = await ok('POST', '/api/events', { title: 'СЕКРЕТ', start_at: '2026-01-01', all_day: true }); await ok('DELETE', `/api/events/${e.id}`);
  const r = await ok('POST', '/api/reports', { name: 'Отчёт' }); await ok('DELETE', `/api/reports/${r.id}`);
  await ok('POST', '/api/auth/logout', {}, await login('admin', 'admin12345'));
  for (let i = 0; i < 15; i++) await raw(null, 'POST', '/api/auth/login', { username: 'nobody', password: 'x' });
  const { entries } = await ok('GET', '/api/admin/audit?limit=1000'); const actions = entries.map(x => x.action);
  for (const a of ['comment_create', 'comment_delete', 'note_create', 'note_update', 'note_delete', 'event_create', 'event_delete', 'report_create', 'report_delete', 'logout']) assert.ok(actions.includes(a), a);
  assert.equal(actions.filter(a => a === 'login_blocked').length, 1); assert.match(entries.find(x => x.action === 'login_failed').details, /логин: nobody/);
  assert.ok(!/СЕКРЕТ|текст комментария/.test(JSON.stringify(entries)));
});

test('Журнал действий: поиск, даты, страницы, срок хранения, доступ', async (t) => {
  const { srv, ok, raw, login } = await makeApp(t);
  const add = (details, day) => srv.db.run("INSERT INTO audit_log (user_id,user_name,action,details,created_at) VALUES (1,'Админ','x',?,?)", details, day + 'T12:00:00.000Z');
  add('Проект РОМАШКА 100%', '2020-01-01'); add('другое', '2020-06-01'); for (let i = 0; i < 5; i++) add('n' + i, '2021-01-01');
  const get = (q) => ok('GET', '/api/admin/audit?' + new URLSearchParams(q));
  assert.equal((await get({ q: 'ромашка' })).entries.length, 1); assert.equal((await get({ q: '100%' })).entries.length, 1); assert.equal((await get({ q: '%%' })).entries.length, 0);
  assert.equal((await get({ from: '2020-01-01T00:00:00Z', to: '2020-02-01T00:00:00Z' })).entries.length, 1);
  assert.equal((await raw(srv && (await login('admin', 'admin12345')), 'GET', '/api/admin/audit?from=bad')).status, 400);
  const p1 = await get({ action: 'x', limit: 3 }); assert.ok(p1.hasMore);
  const p2 = await get({ action: 'x', limit: 10, before: p1.entries[2].id }); assert.equal(p2.entries.length, 4); assert.ok(!p2.hasMore);
  assert.equal(pruneAudit(srv.db), 0, 'по умолчанию ничего не удаляется');
  assert.equal((await raw(await login('admin', 'admin12345'), 'PUT', '/api/admin/audit-retention', { days: 1 })).status, 400);
  assert.equal((await ok('PUT', '/api/admin/audit-retention', { days: 365 })).deleted, 7);
  add('старое', '2020-01-01'); setMeta(srv.db, 'audit_retention_days', 90); assert.equal(pruneAudit(srv.db), 1);
  await ok('POST', '/api/users', { username: 'ivan', display_name: 'И', password: 'ivan12345' }); const ivan = await login('ivan', 'ivan12345');
  for (const [m, u] of [['GET', '/api/admin/audit'], ['PUT', '/api/admin/audit-retention'], ['GET', '/api/admin/server-log'], ['GET', '/api/admin/deleted-tasks/1'], ['GET', '/api/admin/deleted-tasks?project_id=1']]) assert.equal((await raw(ivan, m, u, m === 'PUT' ? { days: 0 } : undefined)).status, 403, u);
});

test('История удалённой задачи и задач удалённого проекта сохраняется', async (t) => {
  const { ok, project, statuses } = await makeApp(t);
  const a = await ok('POST', '/api/tasks', { project_id: project.id, title: 'A' }); const b = await ok('POST', '/api/tasks', { project_id: project.id, title: 'B' });
  await ok('PATCH', `/api/tasks/${a.id}`, { status_id: statuses[1].id }); await ok('DELETE', `/api/tasks/${a.id}`); await ok('DELETE', `/api/projects/${project.id}`);
  const h = await ok('GET', `/api/admin/deleted-tasks/${a.id}`); const st = h.history.find(x => x.field === 'status_id');
  assert.equal(st.new_value, statuses[1].name); assert.equal(st.user_name, 'Админ'); assert.equal(h.history.at(-1).field, 'created');
  assert.deepEqual((await ok('GET', `/api/admin/deleted-tasks?project_id=${project.id}`)).tasks.map(x => x.task_id), [b.id, a.id]);
});

test('Ошибки клиента: пишутся в журнал сервера с ограничением и только после входа', async (t) => {
  const { srv, ok, raw } = await makeApp(t);
  assert.equal((await raw(null, 'POST', '/api/client-log', { entries: [] })).status, 401);
  for (let i = 0; i < 5; i++) await ok('POST', '/api/client-log', { entries: Array.from({ length: 20 }, () => ({ message: 'сбой\nклиента', stack: 'Error\n at x', page: '#/tasks' })) });
  const text = srv.log.readAll().toString(); assert.equal(text.match(/\[client\] сбой клиента user=1 page=#\/tasks/g).length, 60);
});

test('Лог телефона: сбои есть, отказов и содержимого задач нет, размер ограничен', () => {
  const store = new Map(), listeners = {};
  const c = { console, setTimeout, clearTimeout, URLSearchParams, location: { hash: '#/tasks?x=1' }, navigator: { userAgent: 'UA' }, addEventListener: (n, f) => { listeners[n] = f; },
    localStorage: { get length() { return store.size; }, key: i => [...store.keys()][i], getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) }, document: { addEventListener() {} } };
  c.window = c; vm.createContext(c);
  c.Orbita = { mode: 'offline', VERSION, native: { getLog: () => 'ЛОГ JAVA' } }; vm.runInContext(read('public/js/log.js'), c);
  const { log } = c.Orbita;
  log.error({ status: 400, message: 'заполните поле' }); log.error({ status: 507, message: 'нет места' });
  listeners.error({ error: new Error('падение'), message: 'Uncaught' }); listeners.error({ error: null, message: 'ResizeObserver loop limit' }); listeners.unhandledrejection({ reason: new Error('отказ') });
  let text = log.text(); for (const x of ['нет места', 'падение', 'отказ', 'ЛОГ JAVA', '#/tasks ']) assert.ok(text.includes(x), x);
  assert.ok(!text.includes('заполните поле')); assert.ok(!text.includes('ResizeObserver'));
  for (let i = 0; i < 1000; i++) log.error(new Error('e' + i)); assert.ok(store.get('orbita_log_v1').length <= 60000); assert.ok(log.text().includes('e999'));
  for (let i = 0; i < 5; i++) log.error({ message: 'повтор' }); assert.ok(log.text().includes('повтор (повторов: 5)'));
});

test('Версия одинакова во всех частях', () => {
  assert.equal(JSON.parse(read('package.json')).version, VERSION);
  assert.ok(read('public/js/core.js').includes(`OB.VERSION = '${VERSION}'`)); assert.ok(read('android/AndroidManifest.xml').includes(`versionName="${VERSION}"`));
});
