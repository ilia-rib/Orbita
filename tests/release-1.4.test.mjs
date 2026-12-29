// Возможности 1.4.0: ФИО, код проекта, связи задач, выгрузка в Excel.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { DB, SCHEMA_VERSION } from '../src/db.mjs';
import { dropV5, makeApp, makePhone, root } from './helpers.mjs';

const user = async (app, username, extra = {}) => {
  const { id } = await app.ok('POST', '/api/users', { username, display_name: username, password: 'password1', ...extra });
  return { id, token: await app.login(username, 'password1') };
};
const stateOf = (app, token) => app.ok('GET', '/api/state', undefined, token ?? app.admin);

test('ФИО: отображаемое имя берётся из имени и фамилии, пока его не изменили вручную', async (t) => {
  const app = await makeApp(t); const { ok, raw } = app;
  const { id } = await ok('POST', '/api/users', { username: 'ivan', first_name: 'Иван', last_name: 'Петров', middle_name: 'Сергеевич', password: 'password1' });
  const get = async () => (await stateOf(app)).users.find(u => u.id === id);
  let u = await get(); assert.deepEqual([u.display_name, u.first_name, u.last_name, u.middle_name], ['Иван Петров', 'Иван', 'Петров', 'Сергеевич']);
  await ok('PATCH', `/api/users/${id}`, { last_name: 'Сидоров' }); assert.equal((await get()).display_name, 'Иван Сидоров');
  await ok('PATCH', `/api/users/${id}`, { display_name: 'Ваня (склад)' }); await ok('PATCH', `/api/users/${id}`, { last_name: 'Орлов' });
  u = await get(); assert.equal(u.display_name, 'Ваня (склад)', 'своё имя не затирается'); assert.equal(u.last_name, 'Орлов');
  await ok('PATCH', `/api/users/${id}`, { display_name: '' }); assert.equal((await get()).display_name, 'Иван Орлов', 'пустое поле возвращает имя по умолчанию');
  assert.equal((await raw(app.admin, 'POST', '/api/users', { username: 'nobody', password: 'password1' })).status, 400);

  const token = await app.login('ivan', 'password1');
  await ok('PATCH', '/api/me', { first_name: 'Иоанн' }, token); assert.equal((await get()).display_name, 'Иоанн Орлов');
  await ok('PUT', `/api/users/${id}/personal`, { birth_place: 'Тверь', first_name: 'Иван', last_name: 'Орлов', middle_name: '' }, token);
  u = await get(); assert.deepEqual([u.first_name, u.middle_name, u.display_name], ['Иван', '', 'Иван Орлов']);
  // Запрос прежней версии не знает этих полей и ничего в них не портит.
  await ok('PUT', `/api/users/${id}/personal`, { birth_place: 'Тула' }, token); assert.equal((await get()).last_name, 'Орлов');
  const old = await user(app, 'old', { display_name: 'Старый Пользователь' }); assert.equal((await stateOf(app)).users.find(x => x.id === old.id).first_name, '');
});

test('Код проекта меняет только администратор; ключи задач следуют за ним, номера и ссылки сохраняются', async (t) => {
  const app = await makeApp(t); const { ok, raw, project } = app; const boss = await user(app, 'boss'); await ok('POST', `/api/projects/${project.id}/members`, { user_id: boss.id, role: 'manager' });
  const a = await ok('POST', '/api/tasks', { project_id: project.id, title: 'A' }); assert.equal(a.key, 'WORK-1');
  const phone = makePhone(); phone.load(await ok('GET', '/api/usb/export?device=p')); await phone.req('PATCH', `/api/tasks/${a.id}`, { title: 'С телефона' }); await phone.req('POST', '/api/tasks', { project_id: project.id, title: 'Новая' }); const pkg = phone.export();
  const other = await ok('POST', '/api/projects', { department_id: project.department_id, key: 'ЗАНЯТ', name: 'П' });
  assert.equal((await raw(boss.token, 'PATCH', `/api/projects/${project.id}`, { key: 'X' })).status, 403);
  assert.equal((await raw(boss.token, 'PATCH', `/api/projects/${project.id}`, { key: 'WORK', name: 'Имя' })).status, 200, 'прежний код в запросе не мешает');
  for (const [key, status] of [['занят', 409], ['', 400], ['1234567890123', 400], ['А\nБ', 400]]) assert.equal((await raw(app.admin, 'PATCH', `/api/projects/${project.id}`, { key })).status, status, key);
  await ok('PATCH', `/api/projects/${project.id}`, { key: 'склад №1' });
  let s = await stateOf(app); assert.equal(s.projects.find(p => p.id === project.id).key, 'СКЛАД №1'); assert.equal(s.tasks[0].key, 'СКЛАД №1-1'); assert.equal(s.projects.find(p => p.id === other.id).key, 'ЗАНЯТ');
  // Пакет, выгруженный до смены кода, принимается; следующий номер не сбивается.
  const answer = await ok('POST', '/api/usb/sync', pkg); assert.deepEqual([answer.result.errors, answer.result.conflicts], [[], []]);
  s = await stateOf(app); assert.deepEqual(s.tasks.map(x => [x.key, x.title]).sort(), [['СКЛАД №1-1', 'С телефона'], ['СКЛАД №1-2', 'Новая']]);
  phone.load(answer); assert.equal(phone.state.tasks.length, 2); assert.equal(phone.offline.pendingCount(), 0);
  await ok('PATCH', `/api/projects/${project.id}`, { key: 'work' }); assert.equal((await ok('POST', '/api/tasks', { project_id: project.id, title: 'B' })).key, 'WORK-3');
  const log = await ok('GET', '/api/admin/audit?action=project_key'); assert.match(log.entries.at(-1).details, /WORK → СКЛАД №1/);
});

test('Связи задач: пять видов, обратная сторона, циклы, права и видимость', async (t) => {
  const app = await makeApp(t); const { ok, raw, project } = app; const p2 = (await ok('POST', '/api/projects', { department_id: project.department_id, key: 'P2', name: 'Второй' })).id;
  const mk = async (title, extra = {}) => (await ok('POST', '/api/tasks', { project_id: project.id, title, ...extra })).id;
  const a = await mk('A'), b = await mk('B'), c = await mk('C'), far = await mk('Дальняя', { project_id: p2 }), secret = await mk('Секрет', { visibility: 'restricted' });
  const link = async (id, type, task_id, token = app.admin, path = '') => (await raw(token, 'POST', `/api/tasks/${id}/links${path}`, { type, task_id })).status;
  assert.equal(await link(a, 'depends_on', b), 200); assert.equal(await link(b, 'required_for', a), 409, 'это та же связь с другой стороны');
  assert.equal(await link(b, 'depends_on', c), 200); assert.equal(await link(c, 'depends_on', a), 400, 'цикл'); assert.equal(await link(a, 'required_for', b), 400);
  assert.equal(await link(a, 'relates', far), 200, 'связь между проектами'); assert.equal(await link(far, 'relates', a), 409);
  assert.equal(await link(a, 'parent_of', c), 200); assert.equal(await link(c, 'parent_of', a), 400); assert.equal(await link(b, 'parent_of', c), 409, 'второй родитель');
  assert.equal(await link(a, 'relates', a), 400); assert.equal(await link(a, 'constructor', b), 400); assert.equal(await link(a, 'relates', secret), 200);
  let s = await stateOf(app); assert.equal(s.task_links.length, 4); assert.equal(s.tasks.find(x => x.id === c).parent_id, a);
  const hist = (await ok('GET', `/api/tasks/${b}/history`)).history.filter(h => h.field === 'link').map(h => JSON.parse(h.new_value).type).sort(); assert.deepEqual(hist, ['depends_on', 'required_for']);

  const m = await user(app, 'member'), r = await user(app, 'reader');
  await ok('POST', `/api/projects/${project.id}/members`, { user_id: m.id }); await ok('POST', `/api/projects/${project.id}/members`, { user_id: r.id, role: 'reader' });
  await ok('PATCH', `/api/tasks/${b}`, { control_ids: [m.id] });
  s = await stateOf(app, m.token); assert.equal(s.task_links.length, 2, 'связи с недоступными задачами скрыты');
  assert.equal(await link(b, 'relates', far, m.token), 403); assert.equal(await link(b, 'relates', secret, m.token), 403); assert.equal(await link(b, 'relates', a, r.token), 403);
  assert.equal((await raw(m.token, 'PATCH', `/api/tasks/${b}`, { parent_id: secret })).status, 403);
  assert.equal(await link(b, 'required_for', a, r.token, '/remove'), 403); assert.equal(await link(b, 'required_for', a, m.token, '/remove'), 200, 'удалить можно с любой стороны'); assert.equal(await link(b, 'required_for', a, m.token, '/remove'), 404);
  assert.equal(await link(c, 'subtask_of', a, app.admin, '/remove'), 200); assert.equal((await stateOf(app)).tasks.find(x => x.id === c).parent_id, null);
  // На телефоне связи видны, а удаление задачи убирает их; история удалённой задачи читается.
  const phone = makePhone(); phone.load(await ok('GET', '/api/usb/export?device=p')); assert.equal(phone.OB.taskLinks(phone.OB.task(b))[0].task.id, c);
  await ok('DELETE', `/api/tasks/${b}`); assert.equal((await stateOf(app)).task_links.length, 2);
  const gone = await ok('GET', `/api/admin/deleted-tasks/${b}`); assert.ok(gone.history.some(h => h.new_value === 'обязательна для WORK-1'), JSON.stringify(gone.history));
});

test('Телефон понимает снимок без связей, а прежний телефон — снимок со связями', async (t) => {
  const app = await makeApp(t); const { ok, project } = app; const a = (await ok('POST', '/api/tasks', { project_id: project.id, title: 'A' })).id;
  const snap = await ok('GET', '/api/usb/export?device=p'); assert.equal(snap.version, 1); delete snap.data.task_links; for (const u of snap.data.users) { delete u.first_name; delete u.last_name; }
  const phone = makePhone(); phone.load(snap); assert.equal(phone.OB.taskLinks(phone.OB.task(a)).length, 0);
});

test('Обновление схемы 4 → 5 сохраняет данные и делает копию', async (t) => {
  const app = await makeApp(t); await app.ok('POST', '/api/tasks', { project_id: app.project.id, title: 'A' });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbita-v5-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'orbita.db'), src = new DatabaseSync(path.join(app.dir, 'orbita.db')); src.exec(`VACUUM INTO '${file}'`); src.close();
  const d = new DatabaseSync(file); dropV5(d); d.exec('PRAGMA user_version = 4'); d.close();
  const db = new DB(file); t.after(() => db.close()); assert.equal(db.get('PRAGMA user_version').user_version, SCHEMA_VERSION); assert.ok(fs.existsSync(db.migratedFrom.backup));
  assert.deepEqual({ ...db.get('SELECT display_name,first_name,last_name FROM users') }, { display_name: 'Админ', first_name: '', last_name: '' }); assert.equal(db.get('SELECT COUNT(*) AS n FROM tasks').n, 1);
});

test('Файл Excel: целый архив, даты числами, спецсимволы и формулы остаются текстом', async (t) => {
  const context = { window: {}, Blob, TextEncoder }; context.window.Orbita = {}; vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, 'public/js/xlsx.js'), 'utf8'), context);
  const blob = context.window.Orbita.makeXlsx([{ name: 'Лист: [1]/очень длинное название листа', cols: [10, 20], rows: [[{ v: '=1+1 <&>"\u0001 Ёж', s: { bold: true } }, { date: '2026-12-29' }], [{ v: 5 }, null]], merges: ['A2:B2'], freeze: { row: 1, col: 1 }, filter: 'A1:B2' }]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbita-x-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); const file = path.join(dir, 'a.xlsx'); fs.writeFileSync(file, Buffer.from(await blob.arrayBuffer()));
  let out; try { out = execFileSync('python3', ['-c', 'import zipfile,sys;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print("\\n".join(z.namelist()));print(z.read("xl/worksheets/sheet1.xml").decode());print(z.read("xl/workbook.xml").decode())', file], { encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf8' } }); } catch (e) { if (e.code === 'ENOENT') return t.skip('нет Python'); throw e; }
  assert.match(out, /=1\+1 &lt;&amp;&gt;&quot; Ёж/); assert.ok(!out.includes('<f>')); assert.match(out, /<v>46385<\/v>/); const name = out.match(/<sheet name="([^"]+)"/)[1]; assert.ok(name.length <= 31 && !/[:[\]/]/.test(name), name);
});
