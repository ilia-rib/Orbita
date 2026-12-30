// Возможности 1.8.0: сохранение табеля, график отпусков, квартал и год, просмотр без права правки.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { dropV9, makeApp } from './helpers.mjs';
import { DB, SCHEMA_VERSION } from '../src/db.mjs';
import { vacationSegments } from '../src/timesheet.mjs';

const user = async (app, username, extra = {}) => { const { id } = await app.ok('POST', '/api/users', { username, display_name: username, password: 'password1', ...extra }); return { id, token: await app.login(username, 'password1') }; };
const sheet = async (app, token) => { const d = await app.ok('GET', '/api/timesheet?month=2027-06', undefined, token), st = Object.fromEntries(d.statuses.map(s => [s.short, s])); return { d, st, save: (extra) => app.ok('PUT', '/api/timesheet/settings', { work_days: [1, 2, 3, 4, 5], hours: 8, statuses: d.statuses, ...extra }) }; };

test('№41: отрезки отпуска в календарных днях', () => {
  const free = (d) => [0, 6].includes(new Date(d + 'T00:00:00Z').getUTCDay());
  assert.deepEqual(vacationSegments([], free), []);
  // Запись только по рабочим дням (как в 1.7.0): выходные между ними отпуск не прерывают.
  assert.deepEqual(vacationSegments(['2027-06-03', '2027-06-04', '2027-06-07'], free), [{ from: '2027-06-03', to: '2027-06-07', days: 5 }]);
  assert.deepEqual(vacationSegments(['2027-06-03', '2027-06-07', '2027-06-08'], free), [{ from: '2027-06-03', to: '2027-06-03', days: 1 }, { from: '2027-06-07', to: '2027-06-08', days: 2 }]);
  assert.deepEqual(vacationSegments(['2028-02-28', '2028-02-29', '2028-03-01'], free), [{ from: '2028-02-28', to: '2028-03-01', days: 3 }]);
});

test('№41: график отпусков на год — отрезки, должность, руководители', async (t) => {
  const app = await makeApp(t), { ok, raw } = app; const ivan = await user(app, 'ivan', { first_name: 'Иван', last_name: 'Яковлев', middle_name: 'Петрович' }), petr = await user(app, 'petr'), boss = await user(app, 'boss', { role: 'manager' });
  const dept = (await ok('POST', '/api/departments', { name: 'Цех' })).id; for (const u of [ivan, petr, boss]) await ok('POST', `/api/departments/${dept}/members`, { user_id: u.id }); await ok('PUT', `/api/users/${ivan.id}/personal`, { position: 'Токарь', passport: '4510 123456' });
  const { st } = await sheet(app); assert.equal(st['О'].vacation, true); assert.equal(st['Я'].vacation, false);
  const add = (b) => ok('POST', '/api/timesheet/entries', { user_ids: [ivan.id], status_id: st['О'].id, ...b });
  // Отпуск записывается и на выходные, часы не начисляются.
  const r = await add({ from: '2027-06-07', to: '2027-06-20' }); assert.deepEqual([r.created, r.minutes], [14, 0]); await add({ from: '2027-12-25', to: '2028-01-09' }); await add({ user_ids: [petr.id], from: '2027-07-01', to: '2027-07-10' }); await add({ user_ids: [petr.id], status_id: st['Я'].id, from: '2027-07-12', to: '2027-07-14' });
  const plan = await ok('GET', '/api/timesheet/vacations?year=2027'), of = (u) => plan.users.find(x => x.id === u.id);
  assert.deepEqual(of(ivan).segments, [{ from: '2027-06-07', to: '2027-06-20', days: 14 }, { from: '2027-12-25', to: '2027-12-31', days: 7 }]); assert.deepEqual([of(ivan).total, of(ivan).full_name, of(ivan).position], [21, 'Яковлев Иван Петрович', 'Токарь']); assert.deepEqual([of(petr).total, of(boss).total], [10, 0]); assert.ok(!JSON.stringify(plan).includes('4510'));
  assert.deepEqual((await ok('GET', '/api/timesheet/vacations?year=2028')).users.find(x => x.id === ivan.id).segments, [{ from: '2028-01-01', to: '2028-01-09', days: 9 }]); assert.equal((await raw(app.admin, 'GET', '/api/timesheet/vacations?year=27')).status, 400);
  // Руководители: по роли, затем указанные администратором.
  const heads = async () => (await ok('GET', '/api/timesheet/vacations?year=2027')).departments.find(d => d.id === dept).head_ids; assert.deepEqual(await heads(), [boss.id]); await ok('PUT', '/api/timesheet/heads', { department_id: dept, user_ids: [petr.id] }); assert.deepEqual(await heads(), [petr.id]);
  await (await sheet(app)).save({ hours: 7 }); assert.deepEqual(await heads(), [petr.id]); await ok('PUT', '/api/timesheet/heads', { department_id: dept, user_ids: [] }); assert.deepEqual(await heads(), [boss.id]); assert.equal((await raw(boss.token, 'PUT', '/api/timesheet/heads', { department_id: dept, user_ids: [] })).status, 403);
});

test('№41: отметка «отпуск» у статуса сохраняется, если страница прежней версии её не прислала', async (t) => {
  const app = await makeApp(t), { d, save } = await sheet(app); const strip = d.statuses.map(({ vacation: _v, ...s }) => s); await save({ statuses: strip }); assert.equal((await sheet(app)).st['О'].vacation, true);
  await save({ statuses: d.statuses.map(s => ({ ...s, vacation: s.short === 'К' })) }); const { st } = await sheet(app); assert.deepEqual([st['О'].vacation, st['К'].vacation], [false, true]);
  // Командировка со статусом отпуска и отметкой «часы»: на выходные часы не начисляются.
  const r = await app.ok('POST', '/api/timesheet/entries', { user_ids: [1], status_id: st['К'].id, from: '2027-06-07', to: '2027-06-13' }); assert.deepEqual([r.created, r.minutes], [7, 5 * 480]);
});

test('№40: квартал и год одним запросом', async (t) => {
  const app = await makeApp(t), { ok } = app, { st } = await sheet(app); for (const from of ['2028-01-01', '2028-06-30', '2028-12-31']) await ok('POST', '/api/timesheet/entries', { user_ids: [1], status_id: st['Я'].id, from }); const n = async (q) => (await ok('GET', '/api/timesheet?' + q)).entries.length;
  assert.deepEqual([await n('from=2028-01-01&to=2028-12-31'), await n('from=2028-04-01&to=2028-06-30')], [3, 1]); // високосный год целиком
});

test('№39: просмотр табеля выбранным сотрудникам и всем', async (t) => {
  const app = await makeApp(t), { ok, raw } = app; const ivan = await user(app, 'ivan'), anna = await user(app, 'anna'), petr = await user(app, 'petr', { role: 'reader' }), { save, st } = await sheet(app), can = async (u) => (await ok('GET', '/api/state', undefined, u.token)).me.can_timesheet, code = async (u, m, p, b) => (await raw(u.token, m, p, b)).status;
  const e = async () => (await ok('GET', '/api/timesheet?month=2027-06')).entries[0]; await ok('POST', '/api/timesheet/entries', { user_ids: [ivan.id], status_id: st['Я'].id, from: '2027-06-01' }); assert.equal(await code(ivan, 'GET', '/api/timesheet?month=2027-06'), 403);
  await save({ editor_ids: [anna.id], viewer_ids: [ivan.id, anna.id] }); const seen = await ok('GET', '/api/timesheet?month=2027-06', undefined, ivan.token); assert.deepEqual([seen.can_edit, seen.entries[0].locked, seen.viewer_ids, seen.settings.heads, seen.settings.view_all], [false, true, undefined, undefined, undefined]); assert.equal((await ok('GET', '/api/timesheet?month=2027-06', undefined, anna.token)).can_edit, true); assert.deepEqual([await can(ivan), await can(anna), await can(petr)], [true, true, false]);
  // Любая правка и журнал закрыты.
  const id = (await e()).id; for (const [m, p, b] of [['POST', '/api/timesheet/entries', { user_ids: [ivan.id], status_id: st['Я'].id, from: '2027-06-02' }], ['PATCH', '/api/timesheet/entries/' + id, { hours: 1 }], ['DELETE', '/api/timesheet/entries/' + id], ['POST', '/api/timesheet/entries/delete', { user_ids: [ivan.id], from: '2027-06-01' }], ['PUT', '/api/timesheet/settings', {}], ['GET', '/api/timesheet/log']]) assert.equal(await code(ivan, m, p, b), 403, p); assert.equal(await code(ivan, 'GET', '/api/timesheet/vacations?year=2027'), 200);
  const { d } = await sheet(app); assert.deepEqual([d.editor_ids, d.viewer_ids, d.view_all], [[anna.id], [ivan.id], false]); await save({ view_all: true, viewer_ids: [] }); assert.equal(await can(petr), true); assert.equal(await code(petr, 'POST', '/api/timesheet/entries', {}), 403); assert.equal((await sheet(app)).d.editor_ids.length, 1);
  assert.match((await ok('GET', '/api/timesheet/log')).entries[0].details, /смотрят табель: все сотрудники/); await save({ hours: 8 }); assert.equal(await can(petr), true); await save({ view_all: false }); assert.equal(await can(petr), false);
});

test('Обновление базы 1.7.0: отпуск отмечается сам или добавляется, доступ редакторов сохраняется', async (t) => {
  for (const [names, want] of [[[], [['Отпуск', 'О']]], [[['Отпуск', 'ОТ'], ['Отпуск без содержания', 'ОС']], [['Отпуск', 'ОТ']]], [[['Очное', 'О']], [['Отпуск', 'Отп']]]]) {
    const app = await makeApp(t), ivan = await user(app, 'ivan'), file = path.join(app.dir, 'old.db'); app.srv.db.run(`VACUUM INTO '${file}'`); const d = new DatabaseSync(file); dropV9(d); d.exec(`INSERT INTO timesheet_editors (user_id) VALUES (${ivan.id}); PRAGMA user_version=8`); for (const [n, s] of names) d.prepare("INSERT INTO timesheet_statuses (name,short,color,counts,position) VALUES (?,?,'#111111',0,9)").run(n, s); d.close();
    const db = new DB(file); t.after(() => db.close()); assert.equal(db.get('PRAGMA user_version').user_version, SCHEMA_VERSION); assert.deepEqual(db.all('SELECT name,short FROM timesheet_statuses WHERE vacation=1').map(s => [s.name, s.short]), want); assert.equal(db.get('SELECT can_edit AS x FROM timesheet_editors').x, 1);
  }
});
