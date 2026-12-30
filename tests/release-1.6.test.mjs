// Возможности 1.6.0: проверки сервера и автономного режима.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { startServer } from '../server.mjs';
import { DB } from '../src/db.mjs';
import { monthLater, remindTopics } from '../src/topics.mjs';
import { todayISO } from '../src/util.mjs';
import { makeApp, makePhone, dropV7 } from './helpers.mjs';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
async function people(t, extra = {}) {
  const app = await makeApp(t), u = {};
  for (const [n, display_name, role] of [['anna', 'Анна Смирнова', 'member'], ['boris', 'Борис Орлов', 'member'], ['vera', 'Вера Лис', 'reader']]) {
    const { id } = await app.ok('POST', '/api/users', { username: n, display_name, password: 'password1', role }); u[n] = { id, token: await app.login(n, 'password1') };
  }
  const state = (tok = app.admin) => app.ok('GET', '/api/state', undefined, tok), status = async (...a) => (await app.raw(...a)).status;
  const notes = async (n) => (await state(u[n].token)).notifications;
  return { ...app, u, state, status, notes, ...extra };
}

test('База 1.5.0 обновляется: уведомления и файлы на месте, новые разделы доступны', async (t) => {
  const app = await people(t); await app.ok('POST', `/api/projects/${app.project.id}/members`, { user_id: app.u.anna.id });
  await app.ok('POST', '/api/tasks', { project_id: app.project.id, title: 'Старая', assignee_ids: [app.u.anna.id] });
  const file = path.join(app.dir, 'old.db'); app.srv.db.run('VACUUM INTO ?', file);
  const d = new DatabaseSync(file); dropV7(d); d.exec('PRAGMA user_version=6'); d.close();
  const db = new DB(file); assert.equal(db.migratedFrom.schema, 6);
  assert.deepEqual(db.all('SELECT kind,user_id FROM notifications').map(x => ({ ...x })), [{ kind: 'assigned', user_id: app.u.anna.id }]);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM timesheet_statuses').n, 6); assert.equal(db.all('PRAGMA foreign_key_check').length, 0); db.close();
});

test('Упоминания: уведомление получает тот, кому доступна запись', async (t) => {
  const { ok, u, project, notes, state } = await people(t);
  await ok('POST', '/api/users', { username: 'anna.k', display_name: 'Анна К.', password: 'password1' });
  await ok('POST', `/api/projects/${project.id}/members`, { user_id: u.anna.id });
  const { id } = await ok('POST', '/api/tasks', { project_id: project.id, title: 'Смета' });
  await ok('POST', `/api/tasks/${id}/comments`, { body: 'Посмотри, @Anna, и @boris. Почта: x@anna, @annabel' });
  const [n] = await notes('anna'); assert.deepEqual([n.kind, n.task_id, n.actor_name], ['mention', id, 'Админ']); assert.equal((await notes('anna')).length, 1);
  assert.equal((await notes('boris')).length, 0, 'у Бориса нет доступа к задаче');
  await ok('POST', `/api/tasks/${id}/comments`, { body: '@anna сама себе' }, u.anna.token); assert.equal((await notes('anna')).length, 1);
  const f = await ok('POST', '/api/feedback', { kind: 'bug', priority: 'must', title: 'Ошибка' }); await ok('POST', `/api/feedback/${f.id}/comments`, { body: 'Уточните, @boris' }, u.anna.token);
  assert.deepEqual((await notes('boris')).map(x => [x.kind, x.feedback_id, x.actor_name]), [['mention', f.id, 'Анна Смирнова']]);
  await ok('POST', '/api/notifications/read', {}, u.boris.token); assert.ok((await notes('boris'))[0].read_at);
  await ok('POST', `/api/feedback/${f.id}/comments`, { body: 'И вы, @anna.k., тоже' }); assert.equal((await state()).feedback_comments.length, 2);
});

test('Картинка в комментарии к задаче', async (t) => {
  const { ok, u, project, state, status, srv, admin } = await people(t); const { id } = await ok('POST', '/api/tasks', { project_id: project.id, title: 'Задача' });
  const c = await ok('POST', `/api/tasks/${id}/comments`, { body: '', images: [{ name: 'снимок.png', data: PNG }] }); let s = await state();
  const a = s.attachments.find(x => x.comment_id === c.id); assert.deepEqual([a.name, a.task_id, a.mime], ['снимок.png', id, 'image/png']);
  const res = await fetch(`${srv.localUrl}/api/attachments/${a.id}`, { headers: { Authorization: 'Bearer ' + admin } }); assert.equal(Buffer.from(await res.arrayBuffer()).toString('base64'), PNG.split(',')[1]);
  assert.equal(await status(u.anna.token, 'GET', `/api/attachments/${a.id}`), 403);
  for (const images of [[{ data: 'data:image/png;base64,' + Buffer.from('<svg/>').toString('base64') }], Array(11).fill({ data: PNG }), 'x']) assert.equal(await status(admin, 'POST', `/api/tasks/${id}/comments`, { body: 'x', images }), 400);
  assert.equal(await status(admin, 'POST', `/api/tasks/${id}/comments`, { body: '', images: [] }), 400);
  await ok('DELETE', '/api/comments/' + c.id); s = await state(); assert.equal(s.attachments.length, 0); assert.equal(srv.db.get('SELECT COUNT(*) AS n FROM attachment_data').n, 0);
});

test('Сотрудник создаёт проект: видит только команда, у создателя полные права на задачи', async (t) => {
  const { ok, u, state, status, project, statuses, admin } = await people(t);
  const dept = project.department_id; await ok('POST', `/api/departments/${dept}/members`, { user_id: u.anna.id });
  await ok('POST', '/api/projects', { department_id: dept, key: 'X', name: 'Чужой' }); assert.equal(await status(u.vera.token, 'POST', '/api/projects', { department_id: dept, key: 'V', name: 'Нет' }), 403);
  assert.equal(await status(u.boris.token, 'POST', '/api/projects', { department_id: dept, key: 'B', name: 'Не свой отдел' }), 403);
  const p = await ok('POST', '/api/projects', { department_id: dept, key: 'ANN', name: 'Проект Анны' }, u.anna.token);
  let s = await state(u.anna.token); assert.equal(s.me.can_create_projects, true); assert.equal(s.me.is_leader, false); assert.deepEqual(s.projects.map(x => [x.id, x.my_role, x.owner_id]), [[p.id, 'manager', u.anna.id]]);
  assert.equal((await state(u.boris.token)).projects.length, 0); assert.equal(await status(u.anna.token, 'GET', '/api/people'), 403);
  await ok('POST', `/api/projects/${p.id}/members`, { user_id: u.boris.id }, u.anna.token); assert.equal((await state(u.boris.token)).projects.length, 1);
  // Контроль у Бориса, но создатель проекта всё равно меняет и удаляет задачу.
  const task = await ok('POST', '/api/tasks', { project_id: p.id, title: 'Задача Бориса', control_ids: [u.boris.id] }, u.boris.token);
  s = await state(u.anna.token); assert.equal(s.tasks[0].can_edit, true); const done = s.statuses.find(x => x.project_id === p.id && x.category === 'done');
  await ok('PATCH', '/api/tasks/' + task.id, { title: 'Правка Анны', status_id: done.id }, u.anna.token); s = await state(u.anna.token); assert.deepEqual([s.tasks[0].title, s.tasks[0].status_id], ['Правка Анны', done.id]);
  await ok('DELETE', '/api/tasks/' + task.id, undefined, u.anna.token); await ok('PATCH', '/api/projects/' + p.id, { name: 'Новое имя' }, u.anna.token);
  // В проекте администратора правило контроля прежнее.
  await ok('POST', `/api/projects/${project.id}/members`, { user_id: u.anna.id, role: 'manager' }); const other = await ok('POST', '/api/tasks', { project_id: project.id, title: 'Под контролем', status_id: statuses[0].id });
  assert.equal(await status(u.anna.token, 'PATCH', '/api/tasks/' + other.id, { title: 'Нельзя' }), 403); assert.ok(admin);
  const phone = makePhone(); phone.load(await ok('GET', '/api/usb/export', undefined, u.anna.token)); await phone.req('POST', '/api/tasks', { project_id: p.id, title: 'С телефона', control_ids: [u.boris.id] }); assert.equal(phone.state.tasks.find(x => x.title === 'С телефона').can_edit, true);
});

test('Обсуждения: тема, участники, комментарии, реакции, опросы, завершение и архив', async (t) => {
  const { ok, u, state, status, notes, srv, admin } = await people(t), A = u.anna.token, B = u.boris.token, V = u.vera.token;
  assert.equal(await status(A, 'POST', '/api/topics', { title: 'Без цели' }), 400); assert.equal(await status(V, 'POST', '/api/topics', { title: 'Ч', goal: 'Ц' }), 403);
  const { id } = await ok('POST', '/api/topics', { title: 'Переезд', goal: 'Выбрать дату', member_ids: [u.vera.id] }, A);
  let s = await state(V); assert.deepEqual([s.topics[0].title, s.topics[0].due_date, s.topics[0].member_ids], ['Переезд', monthLater(todayISO()), [u.vera.id]]); assert.deepEqual((await notes('vera')).map(n => n.kind), ['topic_added']);
  assert.equal((await state(B)).topics.length, 0); assert.equal(await status(B, 'POST', `/api/topics/${id}/posts`, { body: 'x' }), 404); assert.equal((await state()).topics.length, 1);
  const post = await ok('POST', `/api/topics/${id}/posts`, { body: 'Предлагаю май, @anna @boris', images: [{ data: PNG }] }, V);
  assert.deepEqual((await notes('anna')).map(n => [n.kind, n.topic_id]), [['mention', id]]); assert.equal((await notes('boris')).length, 0);
  s = await state(A); const image = s.topic_posts[0].images[0]; assert.equal(await status(B, 'GET', '/api/topic-images/' + image.id), 404);
  assert.equal((await fetch(`${srv.localUrl}/api/topic-images/${image.id}`, { headers: { Authorization: 'Bearer ' + A } })).status, 200);
  for (const [tok, emoji] of [[A, '👍'], [V, '👍'], [A, '🔥'], [A, '🔥']]) await ok('POST', `/api/topic-posts/${post.id}/reaction`, { emoji }, tok);
  assert.equal(await status(A, 'POST', `/api/topic-posts/${post.id}/reaction`, { emoji: '<b>' }), 400); assert.deepEqual((await state(A)).topic_posts[0].reactions, [{ emoji: '👍', user_ids: [u.anna.id, u.vera.id] }]);
  // Опрос: итоги видны после голосования, анонимный не раскрывает имён.
  assert.equal(await status(A, 'POST', `/api/topics/${id}/posts`, { body: 'Когда?', poll: { options: ['Май', 'Май'] } }), 400);
  const poll = await ok('POST', `/api/topics/${id}/posts`, { body: 'Когда?', poll: { options: ['Май', 'Июнь'] } }, A), many = await ok('POST', `/api/topics/${id}/posts`, { body: 'Чем?', poll: { options: ['1', '2', '3'], multiple: true, anonymous: true } }, A);
  const view = async (tok, p) => (await state(tok)).topic_posts.find(x => x.id === p.id).poll;
  await ok('POST', `/api/topic-posts/${poll.id}/vote`, { choices: [1] }, V); assert.deepEqual([(await view(V, poll)).counts, (await view(V, poll)).voters], [[0, 1], [[], [u.vera.id]]]); assert.deepEqual([(await view(A, poll)).counts, (await view(A, poll)).total], [null, 1]);
  assert.equal(await status(V, 'POST', `/api/topic-posts/${poll.id}/vote`, { choices: [0, 1] }), 400); assert.equal(await status(V, 'POST', `/api/topic-posts/${poll.id}/vote`, { choices: [5] }), 400);
  await ok('POST', `/api/topic-posts/${many.id}/vote`, { choices: [0, 2] }, V); assert.deepEqual([(await view(V, many)).counts, (await view(V, many)).voters], [[1, 0, 1], null]);
  await ok('POST', `/api/topic-posts/${poll.id}/vote`, { choices: [] }, V); assert.equal((await view(V, poll)).total, 0);
  assert.equal(await status(V, 'POST', `/api/topic-posts/${poll.id}/close-poll`), 403); await ok('POST', `/api/topic-posts/${poll.id}/close-poll`, {}, A); assert.equal(await status(V, 'POST', `/api/topic-posts/${poll.id}/vote`, { choices: [0] }), 400);
  // Завершение: автор или администратор, обязательно с итогом.
  assert.equal(await status(V, 'POST', `/api/topics/${id}/close`, { final_comment: 'Итог' }), 403); assert.equal(await status(A, 'POST', `/api/topics/${id}/close`, {}), 400); assert.equal(await status(A, 'POST', `/api/topics/${id}/close`, { force: true }), 400); assert.equal(await status(A, 'DELETE', `/api/topics/${id}`), 403);
  await ok('POST', `/api/topics/${id}/close`, { final_comment: 'Переезжаем 12 мая' }, A); s = await state(V); assert.equal(s.topics[0].final_comment, 'Переезжаем 12 мая'); assert.equal((await notes('vera'))[0].kind, 'topic_closed');
  for (const [m, p, b] of [['POST', `/api/topics/${id}/posts`, { body: 'x' }], ['PATCH', `/api/topics/${id}`, { title: 'x' }], ['DELETE', `/api/topic-posts/${post.id}`], ['POST', `/api/topic-posts/${post.id}/reaction`, { emoji: '👍' }]]) assert.equal(await status(admin, m, p, b), 400, p);
  await ok('POST', `/api/topics/${id}/reopen`, {}, A); await ok('DELETE', `/api/topic-posts/${post.id}`, undefined, V); assert.equal(srv.db.get('SELECT COUNT(*) AS n FROM topic_images').n, 0); await ok('DELETE', `/api/topics/${id}`); assert.equal((await state()).topics.length, 0);
});

test('Срок темы: напоминание один раз, продление, отказ, бессрочные темы', async (t) => {
  assert.deepEqual(['2026-01-31', '2026-12-29', '2028-01-30'].map(monthLater), ['2026-02-28', '2027-01-29', '2028-02-29']);
  const { ok, u, state, status, notes, srv } = await people(t), A = u.anna.token, { id } = await ok('POST', '/api/topics', { title: 'Срок', goal: 'Цель', due_date: '2026-01-10' }, A);
  const kinds = async () => (await notes('anna')).map(n => n.kind);
  remindTopics(srv.db, '2026-01-09'); assert.deepEqual(await kinds(), []); remindTopics(srv.db, '2026-01-10'); remindTopics(srv.db, '2026-01-11'); assert.deepEqual(await kinds(), ['topic_due']);
  await ok('POST', `/api/topics/${id}/keep`, {}, A); assert.equal((await state(A)).topics[0].due_kept, '2026-01-10');
  await ok('PATCH', `/api/topics/${id}`, { due_date: '2026-02-10' }, A); assert.equal((await state(A)).topics[0].due_kept, null); remindTopics(srv.db, '2026-02-11'); assert.equal((await kinds()).length, 2);
  await ok('PATCH', `/api/topics/${id}`, { due_date: null }, A); remindTopics(srv.db, '2030-01-01'); assert.equal((await kinds()).length, 2);
  await ok('POST', `/api/topics/${id}/close`, { force: true }, A); assert.ok((await state(A)).topics[0].closed_at); assert.equal(await status(A, 'DELETE', `/api/topics/${id}`), 403);
  const free = await ok('POST', '/api/topics', { title: 'Бессрочная', goal: 'Цель', due_date: null }, A); await ok('DELETE', '/api/topics/' + free.id, undefined, A);
  await ok('POST', '/api/topics', { title: 'Без автора', goal: 'Цель', due_date: '2026-01-10' }, A); await ok('PATCH', '/api/users/' + u.anna.id, { active: false }); remindTopics(srv.db, '2026-03-01'); assert.equal((await state()).notifications[0].kind, 'topic_due');
});

test('Табель: доступ, диапазон по рабочим дням, запрет правок через 24 часа, удаление', async (t) => {
  const { ok, u, state, status, srv, admin } = await people(t), A = u.anna.token, get = (tok = admin, m = '2026-06') => ok('GET', '/api/timesheet?month=' + m, undefined, tok);
  assert.equal(await status(A, 'GET', '/api/timesheet?month=2026-06'), 403); assert.equal((await state(A)).me.can_timesheet, false); let d = await get(); const st = Object.fromEntries(d.statuses.map(s => [s.short, s]));
  assert.deepEqual([d.settings, Object.keys(st)], [{ work_days: [1, 2, 3, 4, 5], hours: 8, special: [], periods: [], default_department_id: null }, ['Я', 'П', 'Б', 'К', 'Д', 'О']]);
  const conf = { ...d.settings, statuses: d.statuses, editor_ids: [u.anna.id] }; await ok('PUT', '/api/timesheet/settings', conf); assert.equal(await status(A, 'PUT', '/api/timesheet/settings', conf), 403); assert.equal((await state(A)).me.can_timesheet, true); assert.equal((await get(A)).editor_ids, undefined);
  // 1 июня 2026 — понедельник: с 1 по 14 июня десять рабочих дней.
  let r = await ok('POST', '/api/timesheet/entries', { user_ids: [u.boris.id], from: '2026-06-01', to: '2026-06-14', status_id: st['К'].id, comment: 'Тула' }, A); assert.deepEqual(r, { created: 10, replaced: 0, skipped: 0, minutes: 4800 });
  d = await get(A); assert.deepEqual([d.entries.length, d.entries[0].comment, d.entries[0].minutes, d.entries[0].created_name, d.entries[0].locked], [10, 'Тула', 480, 'Анна Смирнова', false]);
  r = await ok('POST', '/api/timesheet/entries', { user_ids: [u.boris.id], from: '2026-06-12', to: '2026-06-15', status_id: st['Б'].id }, A); assert.deepEqual(r, { created: 1, replaced: 0, skipped: 1, minutes: 0 });
  r = await ok('POST', '/api/timesheet/entries', { user_ids: [u.boris.id], from: '2026-06-06', status_id: st['Я'].id, hours: 4 }, A); assert.deepEqual([r.created, r.minutes], [1, 240]);
  const e = d.entries[0]; await ok('PATCH', '/api/timesheet/entries/' + e.id, { status_id: st['Д'].id, hours: 6, comment: 'Дома' }, A); assert.equal(await status(A, 'DELETE', '/api/timesheet/entries/' + e.id), 403);
  srv.db.run('UPDATE timesheet_entries SET created_at=? WHERE id=?', new Date(Date.now() - 24 * 3600 * 1000).toISOString(), e.id);
  assert.equal((await get(A)).entries[0].locked, true); assert.equal(await status(A, 'PATCH', '/api/timesheet/entries/' + e.id, { hours: 8 }), 403);
  r = await ok('POST', '/api/timesheet/entries', { user_ids: [u.boris.id], from: '2026-06-01', to: '2026-06-02', status_id: st['Я'].id, replace: true }, A); assert.deepEqual([r.replaced, r.skipped], [1, 1]);
  await ok('PATCH', '/api/timesheet/entries/' + e.id, { hours: 7 }); await ok('DELETE', '/api/timesheet/entries/' + e.id); assert.equal((await get()).entries.length, 11);
  for (const body of [{}, { from: '2026-06-01' }, { from: '2026-06-02', to: '2026-06-01' }, { from: '2026-06-06', to: '2026-06-07' }, { from: '2020-01-01', to: '2026-01-01' }, { from: '2026-06-01', hours: 25 }]) assert.equal(await status(admin, 'POST', '/api/timesheet/entries', { user_ids: body.from ? [u.boris.id] : [], status_id: st['Я'].id, ...body, ...(body.from === '2026-06-01' && !body.hours ? { user_ids: [] } : {}) }), 400);
  // Статусы: переименование, новый, использованный скрывается, неиспользованный удаляется.
  await ok('PUT', '/api/timesheet/settings', { work_days: [1, 2, 3, 4, 5, 6], hours: 7.5, statuses: [{ ...st['Я'], name: 'На месте' }, { name: 'Отпуск', short: 'О', color: '#0891b2', counts: false }] });
  d = await get(); assert.deepEqual(d.statuses.filter(s => !s.archived).map(s => s.name), ['На месте', 'Отпуск']); assert.deepEqual(d.statuses.filter(s => s.archived).map(s => s.short).sort(), ['Б', 'К']); assert.deepEqual(d.editor_ids, [u.anna.id]);
  r = await ok('POST', '/api/timesheet/entries', { user_ids: [u.anna.id], from: '2026-07-01', to: '2026-07-05', status_id: st['Я'].id }); assert.deepEqual([r.created, r.minutes], [4, 1800]);
  await ok('PATCH', '/api/users/' + u.boris.id, { active: false }); assert.ok((await get()).users.some(x => x.id === u.boris.id && !x.active)); assert.ok(!(await get(admin, '2026-07')).users.some(x => x.id === u.boris.id));
});

test('USB: обсуждения на телефоне, комментарий возвращается, данные 1.5.0 читаются', async (t) => {
  const { ok, u, state, srv } = await people(t), A = u.anna.token, { id } = await ok('POST', '/api/topics', { title: 'Тема', goal: 'Цель', member_ids: [u.anna.id] }); await ok('POST', `/api/topics/${id}/posts`, { body: 'Привет, @anna' });
  const pkg = await ok('GET', '/api/usb/export', undefined, A); assert.deepEqual(pkg.data.notifications, []); assert.deepEqual(pkg.data.notices.map(n => n.kind), ['mention', 'topic_added']);
  const phone = makePhone(); phone.load(pkg); assert.deepEqual([phone.state.topics.length, phone.state.notifications.length], [1, 2]);
  await phone.req('POST', `/api/topics/${id}/posts`, { body: 'С телефона, @admin' }); await assert.rejects(phone.req('POST', '/api/topics', { title: 'x', goal: 'y' })); assert.equal(phone.offline.pendingCount(), 1);
  // Новый снимок до отправки не теряет комментарий.
  phone.load(await ok('GET', '/api/usb/export', undefined, A)); assert.equal(phone.offline.pendingCount(), 1);
  const out = phone.export(), res = await ok('POST', '/api/usb/sync', out, A); assert.equal(res.result.errors.length, 0); phone.load(res); assert.equal(phone.offline.pendingCount(), 0);
  await ok('POST', '/api/usb/sync', out, A); const s = await state(); assert.deepEqual(s.topic_posts.map(p => p.body), ['Привет, @anna', 'С телефона, @admin']); assert.ok(s.notifications.some(n => n.kind === 'mention'));
  const old = structuredClone(pkg); for (const k of ['notices', 'topics', 'topic_posts']) delete old.data[k]; const p2 = makePhone(); p2.load(old); assert.deepEqual([p2.state.topics, p2.state.topic_posts].map(x => x.length), [0, 0]);
  const legacy = await ok('POST', '/api/usb/sync', { ...structuredClone(out), exportId: 'old', changes: { tasks: [], notes: [], events: [], comments: [] } }, A); assert.equal(legacy.result.errors.length, 0); assert.ok(srv && startServer);
});
