// Возможности 1.3.0: читатель, группы, видимость, исполнители, личные данные, файлы, обратная связь.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DB, SCHEMA_VERSION } from '../src/db.mjs';
import { execFile } from 'node:child_process';
import { dropV4, makeApp, makePhone, root } from './helpers.mjs';

async function team(t, ...names) {
  const app = await makeApp(t); const u = {};
  for (const n of names) {
    const { id } = await app.ok('POST', '/api/users', { username: n.padEnd(3, 'x'), display_name: n[0].toUpperCase() + n.slice(1), password: 'password1' });
    u[n] = { id, token: await app.login(n.padEnd(3, 'x'), 'password1') };
  }
  const state = (who) => app.ok('GET', '/api/state', undefined, who ? u[who].token : app.admin);
  const status = async (who, method, p, body) => (await app.raw(who ? u[who].token : app.admin, method, p, body)).status;
  const member = (who, role = 'member') => app.ok('POST', `/api/projects/${app.project.id}/members`, { user_id: u[who].id, role });
  const task = (body, who) => app.ok('POST', '/api/tasks', { project_id: app.project.id, title: 'Задача', ...body }, who ? u[who].token : app.admin);
  return { ...app, u, state, status, member, task };
}

test('Читатель видит проект и задачи, но ничего не меняет — ни через сервер, ни через USB', async (t) => {
  const { ok, u, state, status, member, task, project } = await team(t, 'reader', 'global');
  await member('reader', 'reader'); await member('global', 'manager'); await ok('PATCH', `/api/users/${u.global.id}`, { role: 'reader' });
  const { id } = await task({}); const c = await ok('POST', `/api/tasks/${id}/comments`, { body: 'текст' });
  for (const who of ['reader', 'global']) {
    const s = await state(who);
    assert.equal(s.tasks.length, 1); assert.equal(s.projects[0].my_role, 'reader');
    assert.equal(await status(who, 'POST', '/api/tasks', { project_id: project.id, title: 'x' }), 403);
    assert.equal(await status(who, 'PATCH', `/api/tasks/${id}`, { title: 'x' }), 403);
    assert.equal(await status(who, 'DELETE', `/api/tasks/${id}`), 403);
    assert.equal(await status(who, 'POST', `/api/tasks/${id}/comments`, { body: 'x' }), 403);
    assert.equal(await status(who, 'DELETE', `/api/comments/${c.id}`), 403);
    assert.equal(await status(who, 'PATCH', `/api/projects/${project.id}`, { name: 'x' }), 403);
    assert.equal(await status(who, 'POST', `/api/attachments?project_id=${project.id}&name=a`, {}), 403);
    assert.equal(await status(who, 'GET', `/api/tasks/${id}/history`), 200);
    assert.equal(await status(null, 'PATCH', `/api/tasks/${id}`, { assignee_ids: [u[who].id] }), 400, 'читателя нельзя назначить исполнителем');
    assert.equal(await status(who, 'POST', '/api/notes', { title: 'своя заметка' }), 200);
  }
  const snap = await ok('GET', '/api/usb/export?device=p', undefined, u.reader.token); const phone = makePhone(); phone.load(snap);
  await assert.rejects(phone.req('PATCH', `/api/tasks/${id}`, { title: 'с телефона' }), /Читатель/);
  // Пакет, собранный прежней версией, сервер тоже не примет.
  const pkg = phone.export(); pkg.changes.tasks.push({ id, base: { title: 'Задача' }, values: { title: 'обход' } });
  const r = await ok('POST', '/api/usb/sync', pkg, u.reader.token);
  assert.match(r.result.errors[0].message, /Читатель/); assert.equal((await state()).tasks[0].title, 'Задача');
});

test('Группа даёт всем участникам роль в проекте, действует более сильная', async (t) => {
  const { ok, u, state, status, member, project } = await team(t, 'a', 'b');
  const g = await ok('POST', '/api/groups', { name: 'Бухгалтерия', role: 'reader', member_ids: [u.a.id, u.b.id] });
  assert.equal(await status('a', 'POST', '/api/groups', { name: 'x' }), 403);
  assert.equal((await state('a')).projects.length, 0);
  await ok('POST', `/api/projects/${project.id}/groups`, { group_id: g.id });
  await member('b');
  assert.equal((await state('a')).projects[0].my_role, 'reader'); assert.equal((await state('b')).projects[0].my_role, 'member');
  assert.ok((await state('a')).departments.length, 'отдел проекта виден и без членства в нём');
  assert.equal(await status('a', 'POST', '/api/tasks', { project_id: project.id, title: 'x' }), 403);
  await ok('PATCH', `/api/groups/${g.id}`, { role: 'manager' });
  assert.equal((await state('a')).projects[0].my_role, 'manager'); assert.equal((await state('a')).me.can_create_projects, true);
  await ok('POST', `/api/projects/${project.id}/groups`, { group_id: g.id, role: 'member' });
  assert.equal((await state('a')).projects[0].my_role, 'member', 'роль, заданная в проекте, важнее роли группы');
  await ok('PATCH', `/api/groups/${g.id}`, { member_ids: [u.b.id] });
  assert.equal((await state('a')).projects.length, 0);
  await ok('DELETE', `/api/groups/${g.id}`); assert.equal((await state('b')).projects.length, 1);
});

test('Задача с ограниченной видимостью скрыта отовсюду', async (t) => {
  const { srv, ok, raw, u, state, status, member, task } = await team(t, 'author', 'doer', 'listed', 'grouped', 'other');
  for (const n of ['author', 'doer', 'listed', 'grouped', 'other']) await member(n);
  const g = await ok('POST', '/api/groups', { name: 'Г', member_ids: [u.grouped.id] });
  const { id } = await task({ title: 'Секрет', assignee_ids: [u.doer.id], visibility: 'restricted', viewer_user_ids: [u.listed.id], viewer_group_ids: [g.id], control_ids: [u.author.id] }, 'author');
  const c = await ok('POST', `/api/tasks/${id}/comments`, { body: 'тайна' });
  const up = await fetch(`${srv.localUrl}/api/attachments?task_id=${id}&name=${encodeURIComponent('План.txt')}`, { method: 'POST', headers: { Authorization: `Bearer ${u.author.token}` }, body: 'данные' }); assert.equal(up.status, 200);
  const file = (await up.json()).id;
  for (const who of ['author', 'doer', 'listed', 'grouped', null]) { const s = await state(who); assert.equal(s.tasks.length, 1, String(who)); assert.equal(s.attachments.length, 1); }
  const s = await state('other');
  assert.equal(JSON.stringify([s.tasks, s.comments, s.history, s.attachments]), '[[],[],[],[]]');
  assert.ok(!JSON.stringify(await ok('GET', '/api/usb/export?device=o', undefined, u.other.token)).includes('Секрет'));
  for (const [m, p, b] of [['PATCH', `/api/tasks/${id}`, { title: 'x' }], ['DELETE', `/api/tasks/${id}`], ['GET', `/api/tasks/${id}/history`], ['POST', `/api/tasks/${id}/comments`, { body: 'x' }],
    ['DELETE', `/api/comments/${c.id}`], ['GET', `/api/attachments/${file}`], ['DELETE', `/api/attachments/${file}`], ['POST', '/api/notes', { title: 'x', task_id: id }]]) assert.equal(await status('other', m, p, b), 403, `${m} ${p}`);
  assert.equal(await status('listed', 'PATCH', `/api/tasks/${id}`, { visibility: 'project' }), 403, 'видимость меняет контролирующий');
  await ok('PATCH', `/api/tasks/${id}`, { viewer_group_ids: [] }, u.author.token); assert.equal((await state('grouped')).tasks.length, 0); assert.equal((await state('listed')).tasks.length, 1);
  await ok('PATCH', `/api/tasks/${id}`, { visibility: 'project' }, u.author.token); assert.equal((await state('other')).tasks.length, 1);
  void raw;
});

test('Несколько исполнителей: порядок, прежний формат запроса, удаление пользователя, конфликт', async (t) => {
  const { ok, raw, admin, u, state, member, task } = await team(t, 'a', 'b', 'c');
  const { id } = await task({ assignee_ids: [u.a.id, u.b.id, u.c.id, u.a.id] });
  const get = async () => (await state()).tasks[0];
  assert.deepEqual([(await get()).assignee_ids, (await get()).assignee_id], [[u.a.id, u.b.id, u.c.id], u.a.id]);
  assert.equal((await state('c')).tasks.length, 1, 'исполнитель добавлен в проект');
  await ok('PATCH', `/api/tasks/${id}`, { assignee_id: u.b.id }); assert.deepEqual((await get()).assignee_ids, [u.b.id, u.c.id]);
  await ok('DELETE', `/api/users/${u.b.id}`); assert.deepEqual([(await get()).assignee_ids, (await get()).assignee_id], [[u.c.id], u.c.id]);
  const r = await raw(admin, 'PATCH', `/api/tasks/${id}`, { assignee_ids: [u.a.id], base: { assignee_ids: [] } });
  assert.equal(r.status, 409); assert.equal(r.data.details.conflicts[0].field, 'assignee_ids');
  await ok('PATCH', `/api/tasks/${id}`, { assignee_ids: [] }); assert.equal((await get()).assigned_at, null);
  const h = (await ok('GET', `/api/tasks/${id}/history`)).history; assert.ok(h.some(x => x.field === 'assignee_ids')); assert.equal(h.find(x => x.field === 'assignee_id').old_value, String(u.c.id));
  void member;
});

test('Личные данные: видны владельцу, администратору и по разрешению; не попадают в журнал и на телефон', async (t) => {
  const { ok, u, state, status } = await team(t, 'owner', 'hr', 'one', 'other');
  const url = `/api/users/${u.owner.id}/personal`;
  const data = { birth_date: '1990-02-28', birth_place: 'Тверь', passport: '4510 987654', position: 'Инженер', passport_issued_at: '2010-03-01', passport_issued_by: 'ОВД', registration_address: 'ул. Мира', clearance: '7/77 от 01.01.2020', marital_status: 'married', children: [{ name: 'Маша', birth_date: '2015-05-05' }, {}] };
  await ok('PUT', url, data, u.owner.token);
  assert.deepEqual((await ok('GET', url, undefined, u.owner.token)).data, { ...data, children: [data.children[0]] });
  for (const who of ['hr', 'one', 'other']) assert.equal(await status(who, 'GET', url), 403);
  assert.equal(await status('hr', 'PUT', `/api/users/${u.owner.id}/personal-access`, { viewer_ids: [u.hr.id] }), 403);
  await ok('PATCH', `/api/users/${u.hr.id}`, { personal_viewer: true }); await ok('PUT', `/api/users/${u.owner.id}/personal-access`, { viewer_ids: [u.one.id] });
  const seen = await ok('GET', url, undefined, u.one.token); assert.equal(seen.can_edit, false); assert.equal(seen.viewer_ids, undefined);
  assert.equal(await status('one', 'PUT', url, data), 403); assert.equal(await status('one', 'GET', `/api/users/${u.other.id}/personal`), 403);
  assert.equal(await status('hr', 'GET', `/api/users/${u.other.id}/personal`), 200); assert.equal(await status('other', 'GET', url), 403);
  assert.deepEqual((await state('one')).personal_owner_ids.sort(), [u.owner.id, u.one.id].sort());
  assert.equal(await status('owner', 'PUT', url, { birth_date: '1990-02-30' }), 400);
  for (const text of [await state(), await ok('GET', '/api/usb/export?device=x', undefined, u.owner.token), await ok('GET', '/api/admin/audit')].map(x => JSON.stringify(x))) assert.ok(!text.includes('987654') && !text.includes('Маша'));
  assert.ok((await ok('GET', '/api/admin/audit?action=personal_view')).entries.length >= 2);
});

test('Код проекта: любые символы, повтор ищется без учёта регистра кириллицы', async (t) => {
  const { ok, status, project, state } = await team(t);
  const make = (key) => status(null, 'POST', '/api/projects', { department_id: project.department_id, name: 'П', key });
  const { id } = await ok('POST', '/api/projects', { department_id: project.department_id, name: 'П', key: 'отдел №1/ж' });
  assert.equal((await ok('POST', '/api/tasks', { project_id: id, title: 'x' })).key, 'ОТДЕЛ №1/Ж-1');
  assert.equal(await make('ОТДЕЛ №1/ж'), 409); assert.equal(await make('Я'), 200); assert.equal(await make('😀'), 200);
  assert.equal(await make('  '), 400); assert.equal(await make('1234567890123'), 400); assert.equal(await make('a\nb'), 400);
  assert.ok((await state()).projects.length === 4);
});

test('Файлы и значки: содержимое без изменений, кириллица в имени, запрет SVG', async (t) => {
  const { srv, admin, ok, status, project, state, u, member } = await team(t, 'a', 'out'); await member('a');
  const body = Buffer.from([0, 255, 1, 2, 10, 13, 0]);
  const post = (q, b = body) => fetch(`${srv.localUrl}/api/attachments?${new URLSearchParams(q)}`, { method: 'POST', headers: { Authorization: `Bearer ${admin}` }, body: b });
  const { id } = await (await post({ project_id: project.id, name: '../Отчёт «1».bin' })).json();
  const res = await fetch(`${srv.localUrl}/api/attachments/${id}`, { headers: { Authorization: `Bearer ${u.a.token}` } });
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), body); assert.match(res.headers.get('content-disposition'), /^attachment;.*filename\*=UTF-8''\.\._%D0/);
  assert.equal((await state('a')).attachments[0].size, 7); assert.equal(await status('out', 'GET', `/api/attachments/${id}`), 403);
  assert.equal(await status('a', 'DELETE', `/api/attachments/${id}`), 403); await ok('DELETE', `/api/attachments/${id}`);
  assert.equal(srv.db.get('SELECT COUNT(*) AS n FROM attachment_data').n, 0); assert.equal((await post({ project_id: project.id, name: 'x' }, '')).status, 400);
  assert.equal((await post({ project_id: project.id, name: 'x' }, Buffer.alloc(50 * 1024 * 1024 + 1))).status, 413);
  const png = 'data:image/png;base64,iVBORw0KGgo=';
  await ok('PATCH', '/api/me', { avatar: png, color: '#0d9488', middle_name: 'Петрович', role: 'admin' }, u.a.token);
  const me = (await state('a')).me; assert.deepEqual([me.avatar, me.color, me.middle_name, me.role], [png, '#0d9488', 'Петрович', 'member']);
  assert.equal(await status('a', 'PATCH', '/api/me', { avatar: 'data:image/svg+xml;base64,PHN2Zz4=' }), 400);
  assert.equal(await status('a', 'PATCH', '/api/me', { avatar: png + '" onerror="x' }), 400);
});

test('Заметки: только мне, выбранным, всем; чужие нельзя менять', async (t) => {
  const { ok, u, state, status } = await team(t, 'a', 'b', 'c'); const g = await ok('POST', '/api/groups', { name: 'Г', member_ids: [u.c.id] });
  const { id } = await ok('POST', '/api/notes', { title: 'Моя' }, u.a.token); const seen = async (w) => (await state(w)).notes.length;
  assert.equal(await seen('b'), 0);
  await ok('PATCH', `/api/notes/${id}`, { visibility: 'shared', viewer_user_ids: [u.b.id] }, u.a.token); assert.deepEqual([await seen('b'), await seen('c')], [1, 0]);
  await ok('PATCH', `/api/notes/${id}`, { viewer_group_ids: [g.id] }, u.a.token); assert.equal(await seen('c'), 1);
  assert.equal(await status('b', 'PATCH', `/api/notes/${id}`, { title: 'x' }), 403); assert.equal(await status('b', 'DELETE', `/api/notes/${id}`), 403);
  const phone = makePhone(); phone.load(await ok('GET', '/api/usb/export?device=b', undefined, u.b.token)); assert.equal(phone.state.notes[0].title, 'Моя');
  await assert.rejects(phone.req('PATCH', `/api/notes/${id}`, { title: 'x' }), /другого пользователя/); assert.equal(phone.offline.pendingCount(), 0);
  await ok('PATCH', `/api/notes/${id}`, { visibility: 'private' }, u.a.token); assert.equal(await seen('b'), 0);
});

test('Обратная связь: модерация, архив с датами, комментарии, работа с телефона', async (t) => {
  const { ok, u, state, status } = await team(t, 'a', 'b');
  const { id } = await ok('POST', '/api/feedback', { kind: 'bug', priority: 'must', title: 'Сбой', body: 'шаги' }, u.a.token);
  assert.equal(await status('a', 'POST', '/api/feedback', { kind: 'bug', priority: 'urgent', title: 'x' }), 400);
  await ok('POST', `/api/feedback/${id}/comments`, { body: 'и у меня' }, u.b.token);
  assert.equal(await status('b', 'PATCH', `/api/feedback/${id}`, { title: 'x' }), 403); await ok('PATCH', `/api/feedback/${id}`, { priority: 'should' }, u.a.token);
  assert.equal(await status('a', 'DELETE', `/api/feedback/${id}`), 403); assert.equal(await status('a', 'POST', '/api/feedback/status', { ids: [id], done: true }), 403);
  await ok('POST', '/api/feedback/status', { ids: [id], done: true });
  let f = (await state('b')).feedback[0]; assert.equal(f.status, 'done'); assert.ok(f.created_at && f.completed_at); assert.equal(await status('a', 'PATCH', `/api/feedback/${id}`, { title: 'x' }), 403);
  await ok('POST', '/api/feedback/status', { ids: [id], done: false }); assert.equal((await state()).feedback[0].completed_at, null);

  const phone = makePhone(); phone.load(await ok('GET', '/api/usb/export?device=p', undefined, u.a.token));
  const made = await phone.req('POST', '/api/feedback', { kind: 'feature', priority: 'could', title: 'С телефона' });
  await phone.req('POST', `/api/feedback/${made.id}/comments`, { body: 'к новому' }); await phone.req('POST', `/api/feedback/${id}/comments`, { body: 'к старому' });
  assert.equal(phone.offline.pendingCount(), 3);
  phone.load(await ok('GET', '/api/usb/export?device=p', undefined, u.a.token)); assert.equal(phone.offline.pendingCount(), 3, 'обычный снимок не стирает новые обращения');
  const pkg = phone.export(); const r = await ok('POST', '/api/usb/sync', pkg, u.a.token); assert.deepEqual([r.result.errors, r.result.created], [[], 3]);
  await ok('POST', '/api/usb/sync', pkg, u.a.token); assert.equal((await state()).feedback.length, 2, 'повтор пакета не создаёт дублей');
  phone.load(r); assert.equal(phone.offline.pendingCount(), 0); assert.equal(phone.state.feedback_comments.length, 3);
  await ok('DELETE', `/api/feedback/${id}`); assert.equal((await state()).feedback_comments.length, 1);
});

test('Телефон: правка проекта и нескольких исполнителей; прежние данные и пакеты понятны', async (t) => {
  const { ok, u, state, member, task, project } = await team(t, 'a', 'b', 'boss'); await member('boss', 'manager'); await member('a');
  const { id } = await task({ assignee_ids: [u.a.id, u.b.id], control_ids: [u.boss.id] }); const pull = () => ok('GET', '/api/usb/export?device=p', undefined, u.boss.token);
  const phone = makePhone(); phone.load(await pull());
  await phone.req('PATCH', `/api/projects/${project.id}`, { name: 'Имя с телефона', color: '#0d9488' }); await phone.req('PATCH', `/api/tasks/${id}`, { assignee_ids: [u.b.id, u.boss.id] });
  await ok('PATCH', `/api/projects/${project.id}`, { description: 'с компьютера' });
  phone.load(await pull()); assert.equal(phone.offline.pendingCount(), 2); assert.equal(phone.state.projects[0].description, 'с компьютера');
  const r = await ok('POST', '/api/usb/sync', phone.export(), u.boss.token); assert.deepEqual([r.result.errors, r.result.conflicts], [[], []]);
  let s = await state(); assert.deepEqual([s.projects[0].name, s.projects[0].description, s.projects[0].color], ['Имя с телефона', 'с компьютера', '#0d9488']); assert.deepEqual(s.tasks[0].assignee_ids, [u.b.id, u.boss.id]);
  phone.load(r); assert.equal(phone.offline.pendingCount(), 0);

  // Подделанный пакет не раскрывает свойства чужого проекта через описание конфликта.
  await ok('DELETE', `/api/projects/${project.id}/members/${u.b.id}`);
  const spy = await ok('POST', '/api/usb/sync', { ...phone.export(), userId: u.b.id, username: 'bxx', changes: { projects: [{ id: project.id, base: { name: 'x' }, values: { name: 'y' } }] } }, u.b.token);
  assert.equal(spy.result.conflicts.length, 0); assert.equal(spy.result.errors.length, 1); assert.ok(!JSON.stringify(spy).includes('Имя с телефона'));

  // Пакет телефона 1.2.0: меняет только первого исполнителя.
  const old = { ...phone.export() }; old.changes = { tasks: [{ id, base: { assignee_id: u.b.id }, values: { assignee_id: u.a.id } }], notes: [], events: [], comments: [] };
  assert.equal((await ok('POST', '/api/usb/sync', old, u.boss.token)).result.applied, 1); s = await state(); assert.deepEqual(s.tasks[0].assignee_ids, [u.a.id, u.boss.id]);

  // Снимок сервера 1.2.0 и память телефона 1.2.0: новых полей нет.
  const snap = await pull(); for (const x of snap.data.tasks) for (const k of ['assignee_ids', 'visibility', 'viewer_user_ids', 'viewer_group_ids']) delete x[k];
  for (const k of ['shared_notes', 'attachments', 'user_groups', 'group_members', 'project_groups', 'feedback', 'feedback_comments']) delete snap.data[k]; for (const p of snap.data.projects) delete p.my_role;
  const p2 = makePhone(); p2.load(snap); assert.deepEqual([...p2.state.tasks[0].assignee_ids], [u.a.id]); assert.equal(p2.offline.pendingCount(), 0);
  await p2.req('PATCH', `/api/projects/${project.id}`, { name: 'ещё раз' }); assert.equal(p2.offline.pendingCount(), 1);
  const mem = JSON.parse(p2.storage.get('orbita_offline_v1')); for (const x of mem.state.tasks) delete x.assignee_ids; for (const b of Object.values(mem.base.tasks)) { b.assignee_id = b.assignee_ids[0]; delete b.assignee_ids; } delete mem.base.projects; delete mem.state.feedback;
  mem.exports = [{ id: 'e', changes: { tasks: [{ id, base: { assignee_id: u.a.id }, values: { assignee_id: u.a.id, title: 'x' } }], notes: [], events: [], comments: [] } }];
  p2.storage.set('orbita_offline_v1', JSON.stringify(mem)); assert.ok(p2.offline.init()); assert.deepEqual([...p2.state.tasks[0].assignee_ids], [u.a.id]); assert.equal(p2.offline.pendingCount(), 0);
  assert.equal((await p2.req('POST', '/api/feedback', { kind: 'bug', priority: 'must', title: 'x' })).id < 0, true);
});

test('Обновление схемы 3 → 4 сохраняет исполнителей и делает копию', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbita-mig-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); const file = path.join(dir, 'orbita.db');
  // База в том виде, в котором её оставляет 1.2.0: убираем всё, что добавляет новая миграция.
  const src = new DB(file); const ts = '2026-01-01T00:00:00.000Z';
  src.run("INSERT INTO users (username,display_name,password_hash,password_salt,created_at,updated_at) VALUES ('u','U','x','x',?,?)", ts, ts); src.run('INSERT INTO departments (name,created_at,updated_at) VALUES (?,?,?)', 'D', ts, ts);
  src.run("INSERT INTO projects (department_id,key,name,created_at,updated_at) VALUES (1,'K','P',?,?)", ts, ts); src.run("INSERT INTO statuses (project_id,name,created_at,updated_at) VALUES (1,'S',?,?)", ts, ts);
  src.run("INSERT INTO tasks (project_id,number,key,title,status_id,assignee_id,created_at,updated_at) VALUES (1,1,'K-1','T',1,1,?,?)", ts, ts); src.close();
  const d = new DatabaseSync(file); dropV4(d);
  d.exec('PRAGMA user_version = 3'); d.close();
  const db = new DB(file); t.after(() => db.close());
  assert.equal(db.get('PRAGMA user_version').user_version, SCHEMA_VERSION); assert.ok(fs.existsSync(db.migratedFrom.backup));
  assert.deepEqual({ ...db.get('SELECT * FROM task_assignees') }, { task_id: 1, user_id: 1, position: 0 }); assert.equal(db.get('SELECT visibility FROM tasks').visibility, 'project');
});

test('Обновление папки: новые файлы на месте, данные и ярлык прежние, запущенный сервер не трогаем', async (t) => {
  const old = fs.mkdtempSync(path.join(os.tmpdir(), 'orbita-old-')); t.after(() => fs.rmSync(old, { recursive: true, force: true }));
  fs.mkdirSync(path.join(old, 'src')); fs.mkdirSync(path.join(old, 'data'));
  fs.writeFileSync(path.join(old, 'src', 'util.mjs'), "export const VERSION = '1.0.0';"); fs.writeFileSync(path.join(old, 'src', 'old.mjs'), ''); fs.writeFileSync(path.join(old, 'server.mjs'), ''); fs.writeFileSync(path.join(old, 'data', 'orbita.db'), 'база');
  const { srv } = await makeApp(t); const run = (dir) => new Promise(r => execFile(process.execPath, [path.join(root, 'scripts', 'update.mjs'), dir], (e, out, err) => r({ code: e ? e.code : 0, out: out + err })));
  fs.writeFileSync(path.join(old, 'Орбита.bat'), `node server.mjs --port ${new URL(srv.localUrl).port}`);
  let r = await run(old); assert.equal(r.code, 1); assert.match(r.out, /сейчас запущена/); assert.ok(fs.existsSync(path.join(old, 'src', 'old.mjs')));
  fs.writeFileSync(path.join(old, 'Орбита.bat'), 'node server.mjs --port 1');
  r = await run(`"${old}"`); assert.equal(r.code, 0, r.out); assert.match(r.out, /1\.0\.0 → \d+\.\d+\.\d+/);
  assert.equal(fs.readFileSync(path.join(old, 'data', 'orbita.db'), 'utf8'), 'база'); assert.match(fs.readFileSync(path.join(old, 'Орбита.bat'), 'utf8'), /--port 1/);
  assert.ok(!fs.existsSync(path.join(old, 'src', 'old.mjs')) && fs.existsSync(path.join(old, 'src', 'feedback.mjs')) && !fs.existsSync(path.join(old, '.update')));
  assert.equal((await run(root)).code, 1); assert.equal((await run(os.tmpdir())).code, 1);
});
