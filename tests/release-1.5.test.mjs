// Возможности 1.5.0: контроль задач, проверка, уведомления, перенос, шаблоны, список сотрудников, сеансы Windows.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DB, SCHEMA_VERSION } from '../src/db.mjs';
import { pidFromNetstat, sessionFromTasklist } from '../src/desktop.mjs';
import { dropV6, makeApp, makePhone } from './helpers.mjs';

async function team(t, options, ...names) {
  const app = await makeApp(t, options), u = {};
  for (const n of names) {
    const { id } = await app.ok('POST', '/api/users', { username: n, display_name: n[0].toUpperCase() + n.slice(1), password: 'password1' });
    u[n] = { id, token: await app.login(n, 'password1') };
  }
  const tok = (who) => (who ? u[who].token : app.admin);
  const state = (who) => app.ok('GET', '/api/state', undefined, tok(who));
  const status = async (who, method, p, body) => (await app.raw(tok(who), method, p, body)).status;
  const member = (who, role = 'member') => app.ok('POST', `/api/projects/${app.project.id}/members`, { user_id: u[who].id, role });
  const task = (body, who) => app.ok('POST', '/api/tasks', { project_id: app.project.id, title: 'Задача', ...body }, tok(who));
  const statusId = async (category, pid = app.project.id) => (await state()).statuses.find(s => s.project_id === pid && s.category === category).id;
  const get = async (id, who) => (await state(who)).tasks.find(x => x.id === id);
  const notes = async (who) => (await state(who)).notifications.map(n => n.kind);
  return { ...app, u, state, status, member, task, statusId, get, notes };
}
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

test('Контроль: по умолчанию руководитель проекта, создатель выбирает один раз, дальше меняет только контролирующий', async (t) => {
  const { ok, u, member, task, status, get, admin, project, state } = await team(t, {}, 'lead', 'maker', 'checker', 'worker');
  for (const n of ['maker', 'checker', 'worker']) await member(n); await member('lead', 'manager'); await ok('PATCH', `/api/projects/${project.id}`, { lead_id: u.lead.id });
  const plain = await task({}, 'maker'); assert.deepEqual((await get(plain.id)).control_ids, [u.lead.id]);
  const { id } = await task({ control_ids: [u.checker.id], assignee_ids: [u.worker.id] }, 'maker'), url = `/api/tasks/${id}`;
  assert.deepEqual((await get(id)).control_ids, [u.checker.id]);
  for (const who of ['maker', 'worker', 'lead', null]) {
    assert.equal(await status(who, 'PATCH', url, { control_ids: [u.maker.id] }), 403, `контроль меняет ${who}`);
    for (const body of [{ title: 'x' }, { due_date: '2027-01-01' }, { start_date: '2027-01-01', due_date: '2027-01-02' }, { priority: 'high' }, { assignee_ids: [] }, { actual_date: '2027-01-01' }, { spent_minutes: 5 }, { visibility: 'restricted' }, { status_id: (await get(id)).status_id, title: 'x' }]) assert.equal(await status(who, 'PATCH', url, body), 403, JSON.stringify(body));
    assert.equal((await get(id, who)).can_edit, false);
  }
  assert.equal(await status('worker', 'POST', `${url}/comments`, { body: 'делаю' }), 200, 'комментарии остаются доступны');
  assert.equal(await status('maker', 'DELETE', url), 403);
  await ok('PATCH', url, { control_ids: [u.checker.id, u.maker.id], title: 'Новое' }, u.checker.token);
  assert.deepEqual([(await get(id)).control_ids, (await get(id, 'maker')).can_edit], [[u.checker.id, u.maker.id], true]);
  await ok('PATCH', url, { due_date: '2027-02-01' }, u.maker.token);
  assert.equal(await status('checker', 'PATCH', url, { control_ids: [] }), 400);
  await ok('PATCH', url, { control_ids: [u.checker.id] }, u.checker.token);
  assert.ok((await ok('GET', `${url}/history`)).history.some(h => h.field === 'control_ids'));
  // Единственный контролирующий отключён: управление переходит к руководителям проекта, а не теряется.
  await ok('PATCH', `/api/users/${u.checker.id}`, { active: false }); assert.equal((await get(id, 'lead')).can_edit, true); assert.equal((await get(id, 'maker')).can_edit, false);
  await ok('PATCH', url, { control_ids: [u.lead.id] }, u.lead.token); void admin; void state;
});

test('Готово: не контролирующий отправляет на проверку, контролирующий завершает; фактическая дата ставится сама', async (t) => {
  const { ok, u, member, task, get, statusId, notes, state, status, project } = await team(t, {}, 'boss', 'worker');
  await member('boss', 'manager'); await member('worker'); const done = await statusId('done'), work = await statusId('in_progress');
  const { id } = await task({ control_ids: [u.boss.id], assignee_ids: [u.worker.id] }), url = `/api/tasks/${id}`;
  assert.deepEqual(await notes('worker'), ['assigned'], 'исполнитель узнал о назначении');
  await ok('PATCH', url, { status_id: work }, u.worker.token); assert.deepEqual(await notes('boss'), ['started']);
  const r = await ok('PATCH', url, { status_id: done }, u.worker.token); assert.equal(r.review, true);
  let x = await get(id); const review = (await state()).statuses.find(s => s.id === x.status_id);
  assert.deepEqual([review.review, review.category, x.actual_date, x.completed_at], [1, 'in_progress', null, null]); assert.ok((await notes('boss')).includes('review'));
  await ok('PATCH', url, { status_id: done }, u.boss.token); x = await get(id); assert.deepEqual([x.status_id, x.actual_date], [done, today()]);
  assert.ok((await notes()).includes('done'), 'руководитель проекта узнал о завершении'); assert.ok(!(await notes('boss')).includes('done'), 'о своём действии не сообщаем');
  await ok('PATCH', url, { actual_date: '2026-12-01' }, u.boss.token); assert.equal(await status('worker', 'PATCH', url, { actual_date: '2026-12-02' }), 403); assert.equal((await get(id)).actual_date, '2026-12-01');
  await ok('PATCH', url, { status_id: work }, u.worker.token); assert.equal((await get(id)).actual_date, null, 'возврат в работу очищает дату');
  await ok('PATCH', url, { status_id: done, actual_date: '2026-12-05' }, u.boss.token); assert.equal((await get(id)).actual_date, '2026-12-05', 'дата, указанная вместе со статусом');

  // Обратный путь: в проекте нет статуса проверки — он появляется перед завершающим.
  await ok('PATCH', url, { status_id: work }, u.boss.token);
  for (const s of (await state()).statuses.filter(s => s.project_id === project.id && s.review)) await ok('DELETE', `/api/statuses/${s.id}`);
  await ok('PATCH', url, { status_id: done }, u.worker.token); x = await get(id); const all = (await state()).statuses.filter(s => s.project_id === project.id).sort((a, b) => a.position - b.position), made = all.findIndex(s => s.id === x.status_id);
  assert.deepEqual([all[made].name, all[made].review, all[made + 1].category], ['На проверке', 1, 'done']);
});

test('Уведомления: только своим, отмечаются прочитанными, «режим бога» их не гасит', async (t) => {
  const { ok, u, member, task, state, notes, statusId } = await team(t, {}, 'anna', 'boris'); await member('anna'); await member('boris');
  const { id } = await task({ assignee_ids: [u.anna.id] }); assert.deepEqual(await notes('boris'), []);
  await ok('PATCH', `/api/tasks/${id}`, { assignee_ids: [u.anna.id, u.boris.id] }); assert.deepEqual([await notes('anna'), await notes('boris')], [['assigned'], ['assigned']], 'повторно не сообщаем');
  const as = (await ok('POST', '/api/admin/impersonate', { user_id: u.anna.id })).token; await ok('POST', '/api/notifications/read', {}, as); assert.equal((await state('anna')).notifications[0].read_at, null);
  await ok('POST', '/api/notifications/read', { ids: [(await state('anna')).notifications[0].id] }, u.anna.token); assert.ok((await state('anna')).notifications[0].read_at); assert.equal((await state('boris')).notifications[0].read_at, null);
  await ok('PATCH', `/api/tasks/${id}`, { status_id: await statusId('in_progress') }, u.anna.token); const n = (await state()).notifications[0]; assert.deepEqual([n.kind, n.task_id, n.actor_name], ['started', id, 'Anna']);
  // Скрытая задача уходит и из уведомлений.
  await ok('PATCH', `/api/tasks/${id}`, { assignee_ids: [u.anna.id], visibility: 'restricted' }); assert.deepEqual(await notes('boris'), []);
});

test('Перенос в другой проект: код, статус, поля, файлы, связи, история, права', async (t) => {
  const { srv, ok, u, member, task, state, status, get, project, admin } = await team(t, {}, 'worker'); await member('worker');
  const p2 = (await ok('POST', '/api/projects', { department_id: project.department_id, key: 'P2', name: 'Второй' })).id;
  const field = async (pid, label, type = 'text') => (await ok('POST', '/api/fields', { project_id: pid, label, type })).id;
  await field(project.id, 'Цех'); await field(project.id, 'Склад'); await field(p2, 'Цех');
  const key = async (pid, label) => (await state()).fields.find(f => f.project_id === pid && f.label === label).key;
  const { id } = await task({ assignee_ids: [u.worker.id], custom: { [await key(project.id, 'Цех')]: '7', [await key(project.id, 'Склад')]: 'А' } }), other = await task({ title: 'Другая' });
  await ok('POST', `/api/tasks/${id}/comments`, { body: 'важно' }); await ok('POST', `/api/tasks/${id}/links`, { type: 'relates', task_id: other.id });
  const up = await fetch(`${srv.localUrl}/api/attachments?task_id=${id}&name=a.txt`, { method: 'POST', headers: { Authorization: `Bearer ${admin}` }, body: 'x' }); assert.equal(up.status, 200);
  assert.equal(await status('worker', 'POST', `/api/tasks/${id}/move`, { project_id: p2 }), 403);
  const plan = await ok('POST', `/api/tasks/${id}/move`, { project_id: p2, preview: true }); assert.deepEqual(plan.lost, ['Склад']); assert.equal((await get(id)).project_id, project.id, 'предпросмотр ничего не меняет');
  assert.equal(await status(null, 'POST', `/api/tasks/${id}/move`, { project_id: p2, updated_at: '2020-01-01T00:00:00.000Z' }), 409); assert.equal(await status(null, 'POST', `/api/tasks/${id}/move`, { project_id: project.id }), 400);
  await ok('POST', `/api/tasks/${id}/move`, { project_id: p2 });
  const s = await state(), x = s.tasks.find(y => y.id === id);
  assert.deepEqual([x.project_id, x.key, x.assignee_ids, x.custom[await key(p2, 'Цех')]], [p2, 'P2-1', [u.worker.id], '7']); assert.equal(s.statuses.find(y => y.id === x.status_id).project_id, p2);
  assert.deepEqual([s.comments.length, s.task_links.length, s.attachments[0].project_id], [1, 1, p2]); assert.equal((await get(id, 'worker')).key, 'P2-1', 'исполнитель получил доступ');
  const h = (await ok('GET', `/api/tasks/${id}/history`)).history; assert.ok(h.some(y => y.field === 'moved' && y.new_value.includes('P2-1'))); assert.ok(h.some(y => y.field === 'lost.Склад'));
});

test('Проект по шаблону: статусы, поля и доски копируются, задачи — нет, участники — по желанию', async (t) => {
  const { ok, raw, login, u, member, task, state, project } = await team(t, {}, 'worker'); await member('worker'); await task({});
  await ok('POST', '/api/statuses', { project_id: project.id, name: 'Согласование', category: 'in_progress' }); await ok('POST', '/api/fields', { project_id: project.id, label: 'Смена', type: 'select', options: [{ value: 'd', label: 'День' }] }); await ok('POST', '/api/boards', { project_id: project.id, name: 'Смены', swimlane: 'priority' });
  const make = async (key, extra) => (await ok('POST', '/api/projects', { department_id: project.department_id, key, name: key, ...extra })).id;
  const a = await make('Ш1', { template_id: project.id }), b = await make('Ш2', { template_id: project.id, copy_members: true }), plain = await make('Ш3', {}), s = await state();
  const names = (list, pid, k) => s[list].filter(x => x.project_id === pid).map(x => x[k]).sort();
  for (const pid of [a, b]) for (const [list, k] of [['statuses', 'name'], ['fields', 'key'], ['boards', 'name']]) assert.deepEqual(names(list, pid, k), names(list, project.id, k), list);
  assert.ok(!names('statuses', plain, 'name').includes('Согласование')); assert.equal(s.tasks.filter(x => x.project_id !== project.id).length, 0);
  assert.deepEqual([a, b].map(pid => s.project_members.some(m => m.project_id === pid && m.user_id === u.worker.id)), [false, true]);
  assert.equal((await ok('POST', '/api/tasks', { project_id: a, title: 'x' })).key, 'Ш1-1');
  // Чужой проект образцом быть не может.
  const { id: boss } = await ok('POST', '/api/users', { username: 'chief', display_name: 'Chief', password: 'password1', role: 'manager' }); await ok('POST', `/api/departments/${project.department_id}/members`, { user_id: boss });
  const r = await raw(await login('chief', 'password1'), 'POST', '/api/projects', { department_id: project.department_id, key: 'Ш4', name: 'x', template_id: project.id }); assert.equal(r.status, 403, JSON.stringify(r.data));
});

test('Список сотрудников: руководителям; личные данные и должность — только по разрешению', async (t) => {
  const { ok, u, member, status, state } = await team(t, {}, 'boss', 'worker'); await member('boss', 'manager'); await member('worker');
  await ok('PUT', `/api/users/${u.worker.id}/personal`, { position: 'Слесарь', passport: '4510 123456', clearance: '3 от 01.02.2020' });
  assert.deepEqual([(await state('boss')).me.is_leader, (await state('worker')).me.is_leader, await status('worker', 'GET', '/api/people')], [true, false, 403]);
  const find = async () => (await ok('GET', '/api/people', undefined, u.boss.token)).people.find(p => p.id === u.worker.id);
  assert.deepEqual([(await find()).can_view_personal, (await find()).position], [false, null]); assert.equal(await status('boss', 'GET', `/api/users/${u.worker.id}/personal`), 403);
  await ok('PATCH', `/api/users/${u.boss.id}`, { personal_viewer: true }); assert.deepEqual([(await find()).can_view_personal, (await find()).position], [true, 'Слесарь']);
  assert.equal((await ok('GET', `/api/users/${u.worker.id}/personal`, undefined, u.boss.token)).data.passport, '4510 123456');
});

test('Обновление базы 1.4.0: паспорт и допуск объединены, контроль заполнен, администратор входит заново', async (t) => {
  const { srv, dir, task, u, project } = await team(t, {}, 'full', 'nodate', 'onlydate', 'empty'); const { id } = await task({});
  await srv.close(); const file = path.join(dir, 'orbita.db'); const d = new DatabaseSync(file); dropV6(d);
  const put = d.prepare('INSERT OR REPLACE INTO user_personal (user_id,data,updated_at) VALUES (?,?,?)');
  put.run(u.full.id, JSON.stringify({ birth_place: 'Тверь', passport_series: '4510', passport_number: '123456', clearance_number: '3', clearance_date: '2020-02-01' }), 'x');
  put.run(u.nodate.id, JSON.stringify({ passport_series: '', passport_number: '123456', clearance_number: '2/15', clearance_date: '' }), 'x');
  put.run(u.onlydate.id, JSON.stringify({ passport_series: '4510', passport_number: null, clearance_date: '2020-02-01' }), 'x'); put.run(u.empty.id, '{}', 'x');
  d.exec('PRAGMA user_version=5'); d.close();
  const db = new DB(file); t.after(() => db.close()); assert.equal(db.get('PRAGMA user_version').user_version, SCHEMA_VERSION);
  const of = (n) => { const x = JSON.parse(db.get('SELECT data FROM user_personal WHERE user_id=?', u[n].id).data); assert.ok(!Object.keys(x).some(k => /_series|passport_number|clearance_/.test(k))); return [x.passport || '', x.clearance || '']; };
  assert.deepEqual(of('full'), ['4510 123456', '3 от 01.02.2020']); assert.deepEqual(of('nodate'), ['123456', '2/15']); assert.equal(of('onlydate')[0], '4510'); assert.match(of('onlydate')[1], /01\.02\.2020/); assert.deepEqual(of('empty'), ['', '']);
  assert.equal(JSON.parse(db.get('SELECT data FROM user_personal WHERE user_id=?', u.full.id).data).birth_place, 'Тверь');
  assert.equal(db.get('SELECT user_id FROM task_controllers WHERE task_id=?', id).user_id, db.get('SELECT lead_id FROM projects WHERE id=?', project.id).lead_id);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM sessions WHERE user_id=1').n, 0); assert.ok(db.get('SELECT COUNT(*) AS n FROM sessions').n > 0, 'сотрудники остаются в системе'); assert.equal(db.all('PRAGMA foreign_key_check').length, 0);
  assert.ok(fs.readdirSync(dir).some(f => /bak/.test(f)), 'копия базы перед обновлением');
});

test('Телефон: контроль и проверка без сервера, прежний снимок и прежний пакет', async (t) => {
  const { ok, u, member, task, get, statusId, state } = await team(t, {}, 'boss', 'worker'); await member('boss', 'manager'); await member('worker');
  const done = await statusId('done'), { id } = await task({ control_ids: [u.boss.id], assignee_ids: [u.worker.id] }), pull = (who) => ok('GET', '/api/usb/export?device=p', undefined, u[who].token);
  const p = makePhone(); p.load(await pull('worker')); assert.equal(p.state.notifications.length, 1);
  await assert.rejects(p.req('PATCH', `/api/tasks/${id}`, { title: 'x' }), /Контроль/); assert.equal(p.OB.canEditTask(p.OB.task(id)), false);
  assert.equal((await p.req('PATCH', `/api/tasks/${id}`, { status_id: done })).review, true); assert.equal(p.OB.isDone(p.OB.task(id)), false);
  const made = (await p.req('POST', '/api/tasks', { project_id: 1, title: 'С телефона', control_ids: [u.boss.id] })).id; assert.ok(made < 0);
  const r = await ok('POST', '/api/usb/sync', p.export(), u.worker.token); assert.deepEqual([r.result.conflicts, r.result.errors], [[], []]); p.load(r); assert.equal(p.offline.pendingCount(), 0);
  const x = await get(id); assert.equal((await state()).statuses.find(s => s.id === x.status_id).review, 1); assert.deepEqual((await state()).tasks.find(y => y.title === 'С телефона').control_ids, [u.boss.id]);
  const b = makePhone(); b.load(await pull('boss')); await b.req('PATCH', `/api/tasks/${id}`, { status_id: done }); assert.equal(b.OB.task(id).actual_date, today());
  const r2 = await ok('POST', '/api/usb/sync', b.export(), u.boss.token); assert.deepEqual([r2.result.conflicts, r2.result.errors], [[], []]); assert.equal((await get(id)).actual_date, today());

  // Телефон 1.4.0 не знает о контроле: правки чужих полей не применяются и показываются, смена статуса проходит.
  const t2 = await task({ title: 'Вторая', control_ids: [u.boss.id] }), was = await get(t2.id), work = await statusId('in_progress');
  const old = { ...b.export(), userId: u.worker.id, username: 'worker', changes: { tasks: [{ id: t2.id, base: { title: 'Вторая', status_id: was.status_id }, values: { title: 'Обход', status_id: work } }] } };
  const r3 = await ok('POST', '/api/usb/sync', old, u.worker.token), y = await get(t2.id); assert.deepEqual([y.title, y.status_id], ['Вторая', work]); assert.equal(r3.result.conflicts.length, 1);
  // Снимок сервера 1.4.0: признаков контроля нет, всё работает по прежним правам.
  const snap = await pull('worker'); for (const q of snap.data.tasks) { delete q.control_ids; delete q.can_edit; } delete snap.data.notifications; for (const s of snap.data.statuses) delete s.review;
  const o = makePhone(); o.load(snap); assert.equal(o.offline.pendingCount(), 0); await o.req('PATCH', `/api/tasks/${t2.id}`, { title: 'Правка' }); assert.equal(o.offline.pendingCount(), 1); assert.equal(o.state.notifications.length, 0);
});

const HELPER = "const fs=require('fs');let p='';setInterval(()=>{let s='';try{s=fs.readFileSync(process.argv[1],'utf8')}catch{}if(s==='exit')process.exit(1);if(s&&s!==p){p=s;console.log(s)}},20)";
async function windows(t, ...names) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbita-wts-')), file = path.join(dir, 's'); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const set = (...list) => { fs.writeFileSync(file + '.new', typeof list[0] === 'string' ? list[0] : JSON.stringify(list)); fs.renameSync(file + '.new', file); };
  const s = (id, state = 0, client = 'PC-1', connected = '100') => ({ id, state, station: state ? '' : 'RDP-Tcp#1', client, connected });
  set(s(2), s(3, 0, 'PC-2')); const desk = { id: 2 };
  const app = await team(t, { desktop: { command: [process.execPath, ['-e', HELPER, file]], lookup: async () => desk.id } }, ...names);
  const alive = async (token) => (await app.raw(token, 'GET', '/api/auth/me')).status === 200;
  const gone = async (token) => { for (let i = 0; i < 100; i++) { if (!await alive(token)) return true; await new Promise(r => setTimeout(r, 50)); } return false; };
  return { ...app, set, s, desk, alive, gone };
}

test('RDP: отключение, выход и чужое подключение сразу завершают вход администратора и «режим бога»', async (t) => {
  const w = await windows(t, 'anna'), { ok, login, u, set, s, desk, alive, gone } = w; const enter = () => login('admin', 'admin12345');
  assert.equal((await ok('GET', '/api/admin/session-guard', undefined, await enter())).watching, true);
  for (const [name, change] of [['отключение', [s(2, 4), s(3, 0, 'PC-2')]], ['завершение сеанса', [s(3, 0, 'PC-2')]], ['подключился другой компьютер', [s(2, 0, 'PC-9', '101'), s(3, 0, 'PC-2')]], ['быстрое переподключение', [s(2, 0, 'PC-1', '102'), s(3, 0, 'PC-2')]]]) {
    set(s(2), s(3, 0, 'PC-2')); await new Promise(r => setTimeout(r, 80)); desk.id = 2; const token = await enter(), god = (await ok('POST', '/api/admin/impersonate', { user_id: u.anna.id }, token)).token;
    desk.id = 3; const other = await enter(); set(...change);
    assert.ok(await gone(token), name); assert.equal(await alive(god), false, name + ': режим бога'); assert.equal(await alive(other), true, name + ': администратор в другом сеансе работает'); assert.equal(await alive(u.anna.token), true, name + ': сотрудника не касается');
  }
  const t2 = (desk.id = 3, await enter()); assert.ok((await ok('GET', '/api/admin/audit?action=session_end', undefined, t2)).entries.length >= 4);
});

test('RDP: сеанс не определился — вход завершает любое изменение; помощник упал — вход остаётся; настройка бездействия', async (t) => {
  const { ok, raw, login, set, s, desk, alive, gone, u } = await windows(t, 'anna'); desk.id = null; const a = await login('admin', 'admin12345'); set(s(2), s(3, 4)); assert.ok(await gone(a));
  desk.id = 2; const b = await login('admin', 'admin12345'); assert.equal((await ok('GET', '/api/state', undefined, b)).me.guard.idle_minutes, 0, 'сеанс Windows известен: бездействие не нужно');
  set('exit'); await new Promise(r => setTimeout(r, 300)); assert.equal(await alive(b), true); assert.equal((await ok('GET', '/api/state', undefined, b)).me.guard.idle_minutes, 30);
  await ok('POST', '/api/admin/session-guard', { idle_minutes: 5 }, b); assert.equal((await ok('GET', '/api/state', undefined, b)).me.guard.idle_minutes, 5);
  assert.equal((await ok('GET', '/api/state', undefined, u.anna.token)).me.guard, null); assert.equal((await raw(u.anna.token, 'POST', '/api/admin/session-guard', { idle_minutes: 0 })).status, 403); assert.equal((await raw(b, 'POST', '/api/admin/session-guard', { idle_minutes: 'x' })).status, 400);
});

test('RDP: вывод netstat и tasklist на русской Windows', () => {
  const net = '\r\nАктивные подключения\r\n\r\n  Имя    Локальный адрес        Внешний адрес          Состояние       PID\r\n  TCP    0.0.0.0:3080           0.0.0.0:0              LISTENING       900\r\n  TCP    127.0.0.1:3080         127.0.0.1:51234        ESTABLISHED     900\r\n  TCP    127.0.0.1:51234        127.0.0.1:3080         ESTABLISHED     4321\r\n  TCP    [::1]:51235            [::1]:3080             ESTABLISHED     77\r\n';
  assert.equal(pidFromNetstat(net, 51234, 3080), 4321); assert.equal(pidFromNetstat(net, 51235, 3080), 77); assert.equal(pidFromNetstat(net, 1, 3080), null);
  assert.equal(sessionFromTasklist('"msedge.exe","4321","RDP-Tcp#1","2","120 000 КБ"\r\n', 4321), 2); assert.equal(sessionFromTasklist('ИНФОРМАЦИЯ: задачи не найдены', 4321), null);
});
