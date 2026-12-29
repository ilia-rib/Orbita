import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { startServer } from '../server.mjs';
import { DB, SCHEMA_VERSION } from '../src/db.mjs';
import { isLocalAddress } from '../src/api.mjs';
import { dropV4, makeApp, makePhone, root } from './helpers.mjs';

const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'orbita-test-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };

// ---------- сервер ----------
test('PATCH с base: конфликт по тому же полю даёт 409, правки разных полей объединяются', async (t) => {
  const { ok, raw, admin, project } = await makeApp(t);
  const { id } = await ok('POST', '/api/tasks', { project_id: project.id, title: 'A', description: 'old', priority: 'low' });
  await ok('PATCH', `/api/tasks/${id}`, { description: 'коллега' });
  await ok('PATCH', `/api/tasks/${id}`, { title: 'B', base: { title: 'A' } });
  const r = await raw(admin, 'PATCH', `/api/tasks/${id}`, { description: 'моё', base: { description: 'old' } });
  assert.equal(r.status, 409);
  assert.deepEqual(r.data.details.conflicts, [{ field: 'description', current: 'коллега' }]);
  const task = (await ok('GET', '/api/state')).tasks.find(x => x.id === id);
  assert.equal(task.title, 'B'); assert.equal(task.description, 'коллега');
});

test('Отключение или понижение администратора завершает его сеансы от имени других', async (t) => {
  const { ok, raw, login } = await makeApp(t);
  for (const patch of [{ active: false }, { role: 'member' }, { password: 'another12345' }]) {
    const name = 'boss' + Object.keys(patch)[0];
    const { id } = await ok('POST', '/api/users', { username: name, display_name: 'B', password: 'boss12345', role: 'admin' });
    const god = (await ok('POST', '/api/admin/impersonate', { user_id: 1 }, await login(name, 'boss12345'))).token;
    assert.equal((await raw(god, 'GET', '/api/auth/me')).status, 200);
    await ok('PATCH', `/api/users/${id}`, patch);
    assert.equal((await raw(god, 'GET', '/api/auth/me')).status, 401, JSON.stringify(patch));
  }
});

test('Перебор логинов с одного IP ограничен, в том числе параллельный', async (t) => {
  const { raw } = await makeApp(t);
  const codes = await Promise.all(Array.from({ length: 80 }, (_, i) => raw(null, 'POST', '/api/auth/login', { username: 'user' + i, password: 'x' }).then(r => r.status)));
  assert.equal(codes.filter(c => c === 401).length, 60);
  assert.equal(codes.filter(c => c === 429).length, 20);
});

test('Первичная настройка разрешена только с компьютера сервера', () => {
  assert.ok(isLocalAddress('127.0.0.1')); assert.ok(isLocalAddress('::1')); assert.ok(isLocalAddress('::ffff:127.0.0.1'));
  assert.ok(!isLocalAddress('203.0.113.7')); assert.ok(!isLocalAddress(undefined));
});

test('Проверка данных: дата, цикл подзадач, задача заметки, размер запроса', async (t) => {
  const { ok, raw, admin, project } = await makeApp(t);
  const ids = [];
  for (const title of ['1', '2', '3']) ids.push((await ok('POST', '/api/tasks', { project_id: project.id, title })).id);
  assert.equal((await raw(admin, 'PATCH', `/api/tasks/${ids[0]}`, { due_date: '2026-02-30' })).status, 400);
  await ok('PATCH', `/api/tasks/${ids[0]}`, { due_date: '2028-02-29' });
  await ok('PATCH', `/api/tasks/${ids[1]}`, { parent_id: ids[0] });
  await ok('PATCH', `/api/tasks/${ids[2]}`, { parent_id: ids[1] });
  assert.equal((await raw(admin, 'PATCH', `/api/tasks/${ids[0]}`, { parent_id: ids[2] })).status, 400);
  assert.equal((await raw(admin, 'POST', '/api/notes', { title: 'n', task_id: 9999 })).status, 404);
  assert.equal((await raw(admin, 'POST', '/api/notes', { title: 'n', body: 'x'.repeat(5e6) })).status, 413);
});

test('Нельзя привязать заметку к задаче недоступного проекта', async (t) => {
  const { ok, raw, login, project } = await makeApp(t);
  const { id } = await ok('POST', '/api/tasks', { project_id: project.id, title: 'секрет' });
  await ok('POST', '/api/users', { username: 'ivan', display_name: 'И', password: 'ivan12345' });
  assert.equal((await raw(await login('ivan', 'ivan12345'), 'POST', '/api/notes', { title: 'n', task_id: id })).status, 403);
});

test('Значение поля по умолчанию сохраняется в новой задаче и проверяется', async (t) => {
  const { ok, raw, admin, project } = await makeApp(t);
  const field = { project_id: project.id, label: 'Размер', type: 'select', options: ['S', 'M'] };
  assert.equal((await raw(admin, 'POST', '/api/fields', { ...field, default_value: 'XL' })).status, 400);
  const f = await ok('POST', '/api/fields', { ...field, default_value: 'M' });
  const { id } = await ok('POST', '/api/tasks', { project_id: project.id, title: 'A' });
  assert.equal((await ok('GET', '/api/state')).tasks.find(x => x.id === id).custom[f.key], 'M');
  await ok('PATCH', `/api/fields/${f.id}`, { default_value: 'S' });
  const b = await ok('POST', '/api/tasks', { project_id: project.id, title: 'B' });
  assert.equal((await ok('GET', '/api/state')).tasks.find(x => x.id === b.id).custom[f.key], 'S');
});

test('Статус можно поставить на позицию 0', async (t) => {
  const { ok, statuses } = await makeApp(t);
  await ok('PATCH', `/api/statuses/${statuses[3].id}`, { position: 0 });
  assert.equal((await ok('GET', '/api/state')).statuses.find(s => s.id === statuses[3].id).position, 0);
});

test('33 000 задач: вход и состояние работают, since возвращает unchanged', async (t) => {
  const { srv, ok, project, statuses } = await makeApp(t);
  srv.db.tx(() => { for (let i = 0; i < 33000; i++) srv.db.run("INSERT INTO tasks (project_id,number,key,title,status_id,created_at,updated_at) VALUES (?,?,?,?,?,'2026','2026')", project.id, 1000 + i, 'Z-' + i, 'z', statuses[0].id); });
  const s = await ok('GET', '/api/state');
  assert.equal(s.tasks.length, 33000);
  assert.equal((await ok('GET', '/api/state?since=' + s.version)).unchanged, true);
  await ok('POST', '/api/notes', { title: 'n' });
  assert.equal((await ok('GET', '/api/state?since=' + s.version)).unchanged, undefined);
});

test('Полная история доступна по задаче, в состоянии — только последние записи', async (t) => {
  const { srv, ok, project } = await makeApp(t);
  const { id } = await ok('POST', '/api/tasks', { project_id: project.id, title: 'A' });
  srv.db.tx(() => { for (let i = 0; i < 600; i++) srv.db.run("INSERT INTO task_history (task_id,field,created_at) VALUES (?,'title','2026')", id); });
  assert.equal((await ok('GET', '/api/state')).history.length, 500);
  assert.equal((await ok('GET', `/api/tasks/${id}/history`)).history.length, 601);
  assert.equal((await ok('GET', '/api/usb/export')).data.history.length, 601);
});

test('Занятые порты пропускаются, явно заданный порт — нет', async (t) => {
  const hold = (port) => new Promise((resolve) => { const s = net.createServer(); s.once('error', () => resolve(null)); s.listen(port, '127.0.0.1', () => resolve(s)); });
  const held = [await hold(4380), await hold(4381), await hold(4382)];
  t.after(() => held.forEach(s => s && s.close()));
  const srv = await startServer({ host: '127.0.0.1', dataDir: tmp(t) });
  assert.ok(srv.port > 4382); await srv.close();
  await assert.rejects(startServer({ port: 4380, host: '127.0.0.1', dataDir: tmp(t) }), { code: 'EADDRINUSE' });
});

test('--open без программы для открытия браузера не останавливает сервер', { skip: process.platform === 'win32' }, async (t) => {
  const p = spawn(process.execPath, [path.join(root, 'server.mjs'), '--port', '0', '--host', '127.0.0.1', '--data-dir', tmp(t), '--open'], { env: { PATH: '/nonexistent' } });
  let err = ''; p.stderr.on('data', d => { err += d; });
  const exited = new Promise(r => p.once('exit', r));
  const stop = Date.now() + 10000;
  while (!err.includes('Не удалось открыть браузер') && p.exitCode === null && Date.now() < stop) await new Promise(r => setTimeout(r, 50));
  await new Promise(r => setTimeout(r, 200));
  assert.equal(p.exitCode, null, err); assert.match(err, /Не удалось открыть браузер/);
  p.kill('SIGKILL'); await exited;
});

test('Миграции: старая база обновляется с резервной копией, более новая не открывается', (t) => {
  const dir = tmp(t), file = path.join(dir, 'orbita.db');
  new DB(file).close();
  let d = new DatabaseSync(file); dropV4(d); d.exec(`DROP INDEX idx_comments_task; DROP TABLE deleted_tasks; DROP INDEX idx_audit_created; PRAGMA user_version = 0;
    ALTER TABLE audit_log DROP COLUMN user_name; ALTER TABLE audit_log DROP COLUMN acting_admin_id; ALTER TABLE audit_log DROP COLUMN acting_admin_name;
    ALTER TABLE task_history DROP COLUMN acting_admin_id; ALTER TABLE task_history DROP COLUMN acting_admin_name;`); d.close();
  const db = new DB(file);
  assert.equal(db.get('PRAGMA user_version').user_version, SCHEMA_VERSION);
  assert.ok(db.get("SELECT 1 AS x FROM sqlite_master WHERE name='idx_comments_task'")); db.close();
  assert.equal(fs.readdirSync(dir).filter(f => f.endsWith('.bak')).length, 1);
  d = new DatabaseSync(file); d.exec('PRAGMA user_version = 999'); d.close();
  assert.throws(() => new DB(file), /более новой версией/);
});

// ---------- USB-синхронизация ----------
const setup = async (t) => {
  const app = await makeApp(t);
  const { id } = await app.ok('POST', '/api/tasks', { project_id: app.project.id, title: 'Общая', description: 'd', priority: 'low' });
  const snap = () => app.ok('GET', '/api/usb/export?device=phone');
  const sync = (pkg) => app.ok('POST', '/api/usb/sync', pkg);
  const phone = makePhone(); phone.load(await snap());
  const serverTask = async (tid = id) => (await app.ok('GET', '/api/state')).tasks.find(x => x.id === tid);
  return { ...app, id, snap, sync, phone, serverTask };
};

test('USB: новые задачи двух телефонов с одним именем устройства не теряются', async (t) => {
  const { phone, snap, sync, ok, project } = await setup(t);
  const second = makePhone(); second.load(await snap());
  await phone.req('POST', '/api/tasks', { project_id: project.id, title: 'С первого' });
  await second.req('POST', '/api/tasks', { project_id: project.id, title: 'Со второго' });
  await sync(phone.export()); await sync(second.export());
  phone.offline.reset(); phone.load(await snap());
  await phone.req('POST', '/api/tasks', { project_id: project.id, title: 'После очистки' });
  await sync(phone.export());
  const titles = (await ok('GET', '/api/state')).tasks.map(x => x.title);
  for (const x of ['С первого', 'Со второго', 'После очистки']) assert.ok(titles.includes(x), x);
});

test('USB: комментарии и заметка к новой задаче доходят до сервера без дублей', async (t) => {
  const { phone, sync, ok, project, id } = await setup(t);
  const own = await ok('POST', `/api/tasks/${id}/comments`, { body: 'удалить' });
  phone.load(await ok('GET', '/api/usb/export?device=phone'));
  await phone.req('DELETE', `/api/comments/${own.id}`);
  const local = await phone.req('POST', '/api/tasks', { project_id: project.id, title: 'Новая' });
  await phone.req('POST', `/api/tasks/${local.id}/comments`, { body: 'к новой' });
  await phone.req('POST', `/api/tasks/${id}/comments`, { body: 'к старой' });
  await phone.req('POST', '/api/notes', { title: 'Заметка', task_id: local.id });
  const pkg = phone.export();
  const answer = await sync(pkg); assert.deepEqual(answer.result.errors, []);
  await sync(pkg);
  phone.load(answer); assert.equal(phone.offline.pendingCount(), 0);
  const st = await ok('GET', '/api/state'); const created = st.tasks.find(x => x.title === 'Новая');
  assert.deepEqual(st.comments.map(c => [c.task_id, c.body]).sort(), [[id, 'к старой'], [created.id, 'к новой']].sort());
  assert.equal(st.notes.length, 1); assert.equal(st.notes[0].task_id, created.id);
});

test('USB: правки, сделанные после выгрузки, переживают импорт ответа', async (t) => {
  const { phone, sync, project, id, serverTask } = await setup(t);
  const local = await phone.req('POST', '/api/tasks', { project_id: project.id, title: 'Новая' });
  await phone.req('PATCH', `/api/tasks/${id}`, { title: 'Первая правка' });
  const pkg = phone.export();
  await phone.req('PATCH', `/api/tasks/${id}`, { title: 'Вторая правка', priority: 'high' });
  await phone.req('PATCH', `/api/tasks/${local.id}`, { description: 'дописал' });
  await phone.req('POST', '/api/notes', { title: 'Позже' });
  await phone.req('POST', `/api/tasks/${local.id}/comments`, { body: 'позже' });
  const r = phone.load(await sync(pkg));
  assert.equal(r.kept, 4); assert.equal(phone.offline.pendingCount(), 4);
  assert.equal(phone.state.tasks.length, 2, 'новая задача не задвоилась');
  const answer = await sync(phone.export());
  assert.deepEqual(answer.result.conflicts, []); assert.deepEqual(answer.result.errors, []);
  phone.load(answer); assert.equal(phone.offline.pendingCount(), 0);
  const task = await serverTask(); assert.equal(task.title, 'Вторая правка'); assert.equal(task.priority, 'high');
  assert.equal(answer.data.tasks.find(x => x.title === 'Новая').description, 'дописал');
});

test('USB: обычный снимок не стирает неотправленные правки, конфликт не теряется', async (t) => {
  const { phone, snap, sync, ok, id, project, serverTask } = await setup(t);
  await phone.req('PATCH', `/api/tasks/${id}`, { title: 'Телефон', description: 'Телефон' });
  await phone.req('POST', '/api/tasks', { project_id: project.id, title: 'Новая' });
  await ok('PATCH', `/api/tasks/${id}`, { title: 'Компьютер' });
  await ok('POST', '/api/tasks', { project_id: project.id, title: 'Заняла номер 2' });
  phone.load(await snap());
  assert.equal(phone.offline.pendingCount(), 2);
  assert.equal(new Set(phone.state.tasks.map(x => x.key)).size, 3, 'ключи не повторяются');
  const answer = await sync(phone.export());
  assert.deepEqual(answer.result.conflicts.map(c => c.field), ['title']);
  phone.load(answer); assert.equal(phone.offline.pendingCount(), 0);
  assert.equal(phone.state.tasks.find(x => x.id === id).title, 'Компьютер');
  assert.equal((await serverTask()).description, 'Телефон');
});

test('USB: отклонённая сервером задача остаётся на телефоне', async (t) => {
  const { phone, sync, ok, project } = await setup(t);
  await ok('POST', '/api/fields', { project_id: project.id, label: 'Клиент', type: 'text', is_required: true });
  const local = await phone.req('POST', '/api/tasks', { project_id: project.id, title: 'Без клиента' });
  const answer = await sync(phone.export()); assert.equal(answer.result.errors.length, 1);
  phone.load(answer);
  const kept = phone.state.tasks.find(x => x.title === 'Без клиента'); assert.equal(kept.id, local.id);
  const field = phone.state.fields.find(f => f.label === 'Клиент');
  await phone.req('PATCH', `/api/tasks/${kept.id}`, { custom: { [field.key]: 'ООО' } });
  assert.equal((await sync(phone.export())).result.created, 1);
});

test('USB: удаления после выгрузки и правки собственных полей', async (t) => {
  const { phone, sync, ok, project, id, serverTask } = await setup(t);
  const a = (await ok('POST', '/api/fields', { project_id: project.id, label: 'A', type: 'text' })).key, b = (await ok('POST', '/api/fields', { project_id: project.id, label: 'B', type: 'text' })).key;
  phone.load(await ok('GET', '/api/usb/export?device=phone'));
  const local = await phone.req('POST', '/api/tasks', { project_id: project.id, title: 'Лишняя' });
  await phone.req('PATCH', `/api/tasks/${id}`, { custom: { [a]: 'телефон' } });
  await ok('PATCH', `/api/tasks/${id}`, { custom: { [b]: 'компьютер' } });
  const pkg = phone.export();
  await phone.req('DELETE', `/api/tasks/${local.id}`);
  const answer = await sync(pkg); assert.deepEqual(answer.result.conflicts, []);
  phone.load(answer);
  assert.ok(!phone.state.tasks.some(x => x.title === 'Лишняя'), 'удалённая задача не вернулась');
  const last = await sync(phone.export()); assert.equal(last.result.deleted, 1);
  assert.deepEqual((await serverTask()).custom, { [a]: 'телефон', [b]: 'компьютер' });
});

test('USB: чужой снимок и нехватка памяти не портят данные телефона', async (t) => {
  const { phone, snap, ok, login, sync, project } = await setup(t);
  await phone.req('POST', '/api/tasks', { project_id: project.id, title: 'Моя' });
  await ok('POST', '/api/users', { username: 'ivan', display_name: 'И', password: 'ivan12345' });
  const foreign = await ok('GET', '/api/usb/export', undefined, await login('ivan', 'ivan12345'));
  assert.throws(() => phone.load(foreign), e => e.status === 409);
  assert.throws(() => phone.load({ ...foreign, userId: 1, serverId: 'другая база', data: { ...foreign.data } }), e => e.status === 409);
  await assert.rejects(sync({ ...phone.export(), serverId: 'другая база' }), /409/);
  const good = await snap(); const set = phone.storage.set;
  phone.storage.set = () => { throw new Error('quota'); };
  assert.throws(() => phone.load(good), e => e.status === 507);
  phone.storage.set = set;
  assert.equal(phone.offline.pendingCount(), 1); assert.ok(phone.state.tasks.some(x => x.title === 'Моя'));
  phone.load(foreign, { discard: true }); assert.equal(phone.offline.pendingCount(), 0);
});
