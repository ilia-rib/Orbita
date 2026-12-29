// Возможности 1.5.0 в настоящем Chromium.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { makeApp, root } from './helpers.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* пропускаем */ }
const opts = { skip: chromium ? false : 'Playwright не установлен' };
const shots = process.env.ORBITA_SHOTS;
const PHONE = { viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true };

async function open(t) {
  const app = await makeApp(t); const browser = await chromium.launch({ env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' } }); t.after(() => browser.close());
  const errors = [], users = {};
  const login = async (token, extra = {}) => {
    const page = await (await browser.newContext(extra)).newPage(); page.setDefaultTimeout(8000); page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(tok => { if (location.protocol.startsWith('http') && !localStorage.getItem('orbita_token')) localStorage.setItem('orbita_token', tok); }, token);
    page.go = async (route) => { await page.goto(app.srv.localUrl + '/#/' + route); await page.waitForSelector('#content > *'); };
    page.shot = async (name) => { if (shots) { await page.waitForTimeout(350); await page.screenshot({ path: path.join(shots, name + '.png') }); } };
    page.card = async (id) => { await page.evaluate(i => { window.Orbita.closeAllModals(); window.Orbita.openTask(i); }, id); await page.waitForSelector('.drawer [data-fkey="description"]'); };
    page.fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
    return page;
  };
  for (const [n, display_name] of [['anna', 'Анна Смирнова'], ['boris', 'Борис Орлов']]) users[n] = { id: (await app.ok('POST', '/api/users', { username: n, display_name, password: 'password1' })).id, token: await app.login(n, 'password1') };
  const state = (tok) => app.ok('GET', '/api/state', undefined, tok || app.admin), join = async (role = {}) => { for (const n of Object.keys(users)) await app.ok('POST', `/api/projects/${app.project.id}/members`, { user_id: users[n].id, role: role[n] || 'member' }); };
  const task = async (body, tok) => (await app.ok('POST', '/api/tasks', { project_id: app.project.id, title: 'Задача', ...body }, tok || app.admin)).id;
  return { ...app, browser, errors, users, login, state, join, task };
}
const pick = async (page, name, value) => { const p = page.locator(`[data-picker="${name}"]`).last(); if (!await p.evaluate(e => e.open)) await p.locator('summary').click(); await p.locator(`[data-picker-value][value="${value}"]`).check(); };
const done = (page) => page.waitForSelector('.toast.success').then(async (el) => { const text = await el.textContent(); await page.evaluate(() => document.querySelectorAll('.toast').forEach(x => x.remove())); return text; });
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

test('Карточка: выбор контроля при создании, исполнитель меняет только статус, «Готово» уходит на проверку, уведомления', opts, async (t) => {
  const { login, state, users, join, errors } = await open(t); await join({ anna: 'manager' });
  const anna = await login(users.anna.token); await anna.go('tasks'); await anna.click('#top-new-task'); await anna.fill('[name="title"]', 'Смета'); await pick(anna, 'assignee', users.boris.id); await pick(anna, 'control', users.anna.id);
  await anna.locator('[data-picker="control"] [data-picker-value][value="1"]').uncheck(); await anna.shot('task-new'); await anna.click('.modal [type="submit"]'); await anna.waitForSelector('.drawer'); await done(anna); await anna.shot('task-controller');
  const task = (await state()).tasks[0]; assert.deepEqual(task.control_ids, [users.anna.id]);
  const boris = await login(users.boris.token); await boris.go('tasks'); assert.equal(await boris.textContent('.bell-count'), '1'); await boris.shot('bell');
  await boris.click('#bell-btn'); assert.match(await boris.textContent('.notify-row'), /Анна Смирнова.*назначил/); await boris.shot('notifications'); await boris.click('[data-notify]'); await boris.waitForSelector('.drawer'); await boris.waitForFunction(() => document.querySelector('.bell-count').classList.contains('hidden'));
  const enabled = await boris.locator('.drawer').evaluate(el => [...el.querySelectorAll('[data-fkey], [data-builtin], .drawer-title, textarea, [data-picker]')].filter(x => (x.matches('[data-picker]') ? x.tagName === 'DETAILS' : !x.disabled)).map(x => x.dataset.builtin || x.dataset.fkey || x.dataset.picker || x.className));
  assert.deepEqual([...new Set(enabled)], ['status']); assert.equal(await boris.locator('[data-role="delete-task"], [data-role="move-task"], [data-tab="access"]').count(), 0); await boris.shot('task-executor');
  const doneId = (await state()).statuses.find(s => s.category === 'done').id; await boris.selectOption('.drawer [data-builtin="status"]', String(doneId)); await boris.click('[data-role="save-task"]'); assert.match(await done(boris), /на проверку.*Анна Смирнова/);
  await anna.evaluate(() => window.Orbita.refresh().then(() => window.Orbita.updateBell())); await anna.waitForFunction(() => /на проверку/.test(document.body.textContent) && document.title.startsWith('(1)'));
  await anna.card(task.id); await anna.selectOption('.drawer [data-builtin="status"]', String(doneId)); await anna.click('[data-role="save-task"]'); await done(anna); assert.equal((await state()).tasks[0].actual_date, day(0));
  await anna.card(task.id); await anna.fill('.drawer [data-builtin="actual_date"]', day(-2)); await anna.click('[data-role="save-task"]'); await done(anna); assert.equal((await state()).tasks[0].actual_date, day(-2));
  assert.deepEqual(errors, []);
});

test('Гант: сроки двигает только контролирующий', opts, async (t) => {
  const { login, state, users, join, task, project, errors } = await open(t); await join();
  const mine = await task({ title: 'Своя', start_date: day(1), due_date: day(3), control_ids: [users.anna.id] }), other = await task({ title: 'Чужая', start_date: day(1), due_date: day(3), assignee_ids: [users.anna.id] }), free = await task({ title: 'Без дат' });
  const page = await login(users.anna.token); await page.go('gantt?project=' + project.id); await page.waitForSelector('.gantt-bar');
  assert.deepEqual([await page.locator(`[data-bar-id="${mine}"] .handle`).count(), await page.locator(`[data-bar-id="${other}"] .handle`).count()], [2, 0]); assert.equal(await page.locator(`[data-plan-task="${free}"]`).count(), 0);
  const drag = async (id) => { const b = await page.locator(`[data-bar-id="${id}"]`).boundingBox(); await page.mouse.move(b.x + b.width / 2, b.y + 8); await page.mouse.down(); await page.mouse.move(b.x + b.width / 2 + 70, b.y + 8, { steps: 4 }); await page.mouse.up(); };
  await page.shot('gantt'); await drag(mine); await done(page); let s = await state(); assert.deepEqual([s.tasks.find(x => x.id === mine).start_date, s.tasks.find(x => x.id === mine).due_date], [day(3), day(5)]);
  await drag(other); await page.waitForTimeout(400); s = await state(); assert.equal(s.tasks.find(x => x.id === other).start_date, day(1));
  await page.evaluate(() => window.Orbita.closeAllModals()); await page.locator(`[data-bar-id="${other}"]`).click(); await page.waitForSelector('.drawer'); assert.ok(await page.isDisabled('.drawer [data-builtin="due_date"]')); assert.ok(await page.isEnabled('.drawer [data-builtin="status"]'));
  assert.deepEqual(errors, []);
});

test('Доска: несколько проектов, общие колонки, перетаскивание только в статусы своего проекта', opts, async (t) => {
  const { login, admin, ok, state, task, project, errors } = await open(t); const wide = { viewport: { width: 2100, height: 900 } }; // Все колонки видны: иначе браузер прокручивает доску до начала переноса.
  const p2 = (await ok('POST', '/api/projects', { department_id: project.department_id, key: 'СТРОЙКА', name: 'Стройка', color: '#0d9488' })).id; const extra = (await ok('POST', '/api/statuses', { project_id: p2, name: 'Согласование', category: 'in_progress' })).id;
  const a = await task({ title: 'Первая' }), b = await task({ title: 'Вторая', project_id: p2 });
  const page = await login(admin, wide); await page.go('boards?project=' + project.id); assert.equal(await page.locator('.board-card').count(), 1); await page.shot('board-one');
  await pick(page, 'board-projects', p2); await page.waitForFunction(() => document.querySelectorAll('.board-card').length === 2); assert.ok(await page.locator('[data-picker="board-projects"]').evaluate(e => e.open), 'список остаётся открытым'); await page.locator('[data-picker="board-projects"] summary').click(); await page.shot('board-many');
  await page.selectOption('[data-role="board-lanes"]', 'none'); const names = await page.locator('.board-col-head .nm').allTextContents(); assert.equal(new Set(names).size, names.length); assert.ok(names.includes('Согласование')); assert.equal(names.at(-1), 'Готово'); await page.shot('board-flat');
  const col = (n) => page.locator('.board-col', { has: page.locator('.nm', { hasText: new RegExp(`^${n}$`) }) });
  await page.locator(`[data-card-id="${b}"]`).dragTo(col('Согласование')); await done(page); assert.equal((await state()).tasks.find(x => x.id === b).status_id, extra);
  const was = (await state()).tasks.find(x => x.id === a).status_id; await page.locator(`[data-card-id="${a}"]`).dragTo(col('Согласование')); await page.waitForTimeout(300); assert.equal((await state()).tasks.find(x => x.id === a).status_id, was);
  await page.locator(`[data-card-id="${a}"]`).dragTo(col('Готово')); await done(page); let s = await state(); assert.equal(s.statuses.find(x => x.id === s.tasks.find(y => y.id === a).status_id).project_id, project.id);
  await page.go('dashboard'); await page.evaluate(() => { location.hash = '#/boards'; }); await page.waitForFunction(() => document.querySelectorAll('.board-card').length === 2, null); await page.click(`[data-side-project="${p2}"]`); await page.waitForFunction(() => document.querySelectorAll('.board-card').length === 1);
  await page.selectOption('[data-role="board-select"]', { index: 0 }); await page.click('[data-action="board-all"]'); await page.waitForFunction(() => document.querySelectorAll('.board-card').length === 2);
  assert.deepEqual(errors, []);
});

test('Смена проекта, проект по шаблону, статус проверки', opts, async (t) => {
  const { login, admin, ok, state, task, project, errors } = await open(t); await ok('POST', '/api/statuses', { project_id: project.id, name: 'Согласование', category: 'in_progress' }); const id = await task({ title: 'Переезд' });
  const page = await login(admin); await page.go('projects'); await page.locator('[data-action="new-project"]').first().click(); await page.selectOption('[name="template_id"]', String(project.id)); await page.fill('.modal [name="name"]', 'Новый цех'); await page.fill('.modal [name="key"]', 'ЦЕХ'); await page.check('[name="copy_members"]'); await page.shot('project-template'); await page.click('.modal [type="submit"]'); await done(page);
  let s = await state(); const p2 = s.projects.find(p => p.key === 'ЦЕХ').id; assert.ok(s.statuses.some(x => x.project_id === p2 && x.name === 'Согласование'));
  await page.card(id); await page.click('[data-role="move-task"]'); await page.selectOption('[data-move-project]', String(p2)); await page.waitForFunction(() => /новый код/.test(document.querySelector('[data-move-info]').textContent)); await page.shot('task-move'); await page.click('[data-move-save]'); assert.match(await done(page), /ЦЕХ-1/);
  assert.match(await page.textContent('.drawer .task-key'), /ЦЕХ-1/); await page.click('[data-tab="history"]'); assert.match(await page.textContent('.drawer'), /Новый цех \(ЦЕХ-1\)/); await page.shot('move-history'); s = await state(); assert.equal(s.tasks[0].project_id, p2);
  assert.deepEqual(errors, []);
});

test('Сотрудники: видны руководителю, личные данные по разрешению; поля формы', opts, async (t) => {
  const { login, ok, users, join, errors } = await open(t); await join({ anna: 'manager' });
  const own = await login(users.boris.token); await own.go('people'); assert.equal(await own.locator('.side-link[data-route="people"]').count(), 0); assert.match(await own.textContent('#content'), /недоступен/);
  await own.evaluate(id => window.Orbita.openPersonal(id), users.boris.id); if (await own.locator('[data-pd-edit]').count()) await own.click('[data-pd-edit]'); await own.fill('[data-pd="position"]', 'Прораб'); await own.fill('[data-pd="passport"]', '4510 123456'); await own.fill('[data-pd="clearance"]', '3 от 01.02.2020'); assert.equal(await own.locator('[data-pd="passport_series"], [data-pd="clearance_date"]').count(), 0); await own.shot('personal'); await own.click('[data-pd-save]'); await done(own);
  const anna = await login(users.anna.token); await anna.go('people'); await anna.waitForSelector('.data-table'); assert.match(await anna.textContent('.data-table'), /Борис Орлов.*нет доступа/s); assert.equal(await anna.locator(`[data-person="${users.boris.id}"]`).count(), 0);
  await ok('PATCH', `/api/users/${users.anna.id}`, { personal_viewer: true }); await anna.reload(); await anna.waitForSelector(`[data-person="${users.boris.id}"]`); await anna.fill('[data-people-search]', 'прораб'); assert.equal(await anna.locator('.data-table tbody tr').count(), 1); await anna.shot('people'); await anna.click(`[data-person="${users.boris.id}"]`); await anna.waitForSelector('.modal .kv'); assert.match(await anna.textContent('.modal'), /Прораб.*4510 123456.*3 от 01\.02\.2020/s);
  assert.deepEqual(errors, []);
});

test('Вход администратора: выход по бездействию и после конца сеанса', opts, async (t) => {
  const { login, admin, ok, users, srv, errors } = await open(t);
  const page = await login(admin); await page.go('admin'); await page.click('[data-admin-tab="system"]'); await page.waitForSelector('[data-guard-state]'); await page.shot('guard'); await page.fill('[data-guard-idle]', '7'); await page.click('[data-guard-save]'); await done(page); assert.equal((await ok('GET', '/api/admin/session-guard')).idle_minutes, 7);
  await page.evaluate(() => { localStorage.setItem('orbita_active', String(Date.now() - 8 * 60000)); const now = Date.now.bind(Date); Date.now = () => now() + 8 * 60000; }); await page.waitForSelector('[name="password"]', { timeout: 12000 }); assert.equal((await fetch(srv.localUrl + '/api/auth/me', { headers: { Authorization: 'Bearer ' + admin } })).status, 401);
  await page.reload(); await page.waitForSelector('[name="password"]');
  // «Режим бога»: сервер завершил оба входа — экран закрывается, вернуться в администратора нельзя.
  await page.fill('[name="username"]', 'admin'); await page.fill('[name="password"]', 'admin12345'); await page.click('#auth-submit'); await page.waitForSelector('#content > *'); await page.evaluate(() => { location.hash = '#/admin'; }); await page.click(`[data-impersonate="${users.anna.id}"]`); await page.click('[data-yes]'); await page.waitForSelector('[data-action="exit-impersonation"]');
  srv.db.run('DELETE FROM sessions WHERE impersonated_by IS NOT NULL OR user_id=1'); await page.waitForSelector('[name="password"]', { timeout: 12000 }); assert.equal(await page.evaluate(() => sessionStorage.getItem('orbita_admin_token')), null);
  assert.deepEqual(errors, []);
});

test('Телефон 390 px и автономный файл: новые экраны помещаются, правила контроля действуют', opts, async (t) => {
  const { login, ok, users, join, task, project, browser, errors } = await open(t); await join({ anna: 'manager' }); const p2 = (await ok('POST', '/api/projects', { department_id: project.department_id, key: 'ОЧЕНЬДЛИННЫЙ', name: 'Проект с очень длинным названием для узкого экрана' })).id; await ok('POST', `/api/projects/${p2}/members`, { user_id: users.anna.id, role: 'manager' });
  const id = await task({ title: 'Задача с длинным названием для проверки узкого экрана', assignee_ids: [users.anna.id], start_date: day(0), due_date: day(2) }); const page = await login(users.anna.token, PHONE);
  for (const r of [`boards?project=${project.id},${p2}`, 'people', 'gantt']) { await page.go(r); assert.ok(await page.fits(), r); await page.shot('phone-' + r.slice(0, 5)); }
  await page.click('#bell-btn'); await page.waitForSelector('.notify-row'); assert.ok(await page.fits()); await page.shot('phone-bell'); await page.card(id); assert.ok(await page.fits()); await page.shot('phone-task');
  const snap = await ok('GET', '/api/usb/export?device=p', undefined, users.anna.token), phone = await (await browser.newContext(PHONE)).newPage(); phone.setDefaultTimeout(8000); phone.on('pageerror', e => errors.push(e.message));
  await phone.goto(pathToFileURL(path.join(root, 'dist', 'Orbita-Android.html')).href); const [fc] = await Promise.all([phone.waitForEvent('filechooser'), phone.click('#off-import-btn')]); await fc.setFiles({ name: 'a.orbitasync', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(snap)) }); await phone.waitForSelector('#content > *');
  assert.equal(await phone.textContent('.bell-count'), '1'); assert.equal(await phone.locator('.side-link[data-route="people"]').count(), 0);
  await phone.evaluate(i => window.Orbita.openTask(i), id); await phone.waitForSelector('.drawer [data-builtin="status"]'); assert.ok(await phone.isDisabled('.drawer [data-builtin="due_date"]')); await phone.selectOption('.drawer [data-builtin="status"]', { label: 'Готово' }); await phone.click('[data-role="save-task"]'); assert.match(await done(phone), /на проверку/);
  assert.equal(await phone.evaluate(i => window.Orbita.status(window.Orbita.task(i).status_id).name, id), 'На проверке'); assert.deepEqual(errors, []);
});
