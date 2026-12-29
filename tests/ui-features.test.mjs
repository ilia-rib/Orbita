// Возможности 1.3.0 в настоящем Chromium.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { makeApp, root } from './helpers.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* пропускаем */ }
const opts = { skip: chromium ? false : 'Playwright не установлен' };
// Снимки экрана сохраняются, только если задана папка.
const shots = process.env.ORBITA_SHOTS;
const PHONE = { viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

async function open(t, context = {}) {
  const app = await makeApp(t); const browser = await chromium.launch(); t.after(() => browser.close());
  const errors = [], users = {};
  const login = async (token, extra = {}) => {
    const page = await (await browser.newContext({ ...context, ...extra })).newPage(); page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(tok => { if (location.protocol.startsWith('http') && !localStorage.getItem('orbita_token')) localStorage.setItem('orbita_token', tok); }, token);
    page.go = async (route) => { await page.goto(app.srv.localUrl + '/#/' + route); await page.waitForSelector('#content > *'); };
    page.shot = async (name) => { if (shots) { await page.waitForTimeout(350); await page.screenshot({ path: path.join(shots, name + '.png') }); } };
    return page;
  };
  for (const [n, display_name] of [['anna', 'Анна Смирнова'], ['boris', 'Борис Орлов']]) users[n] = { id: (await app.ok('POST', '/api/users', { username: n, display_name, password: 'password1' })).id, token: await app.login(n, 'password1') };
  return { ...app, browser, errors, users, login, state: (tok) => app.ok('GET', '/api/state', undefined, tok || app.admin) };
}
const pick = async (page, name, value) => { const p = page.locator(`[data-picker="${name}"]`).last(); if (!await p.evaluate(e => e.open)) await p.locator('summary').click(); await p.locator(`[data-picker-value][value="${value}"]`).check(); };
const done = (page) => page.waitForSelector('.toast.success').then(() => page.evaluate(() => document.querySelectorAll('.toast').forEach(x => x.remove())));

test('Меню: на широком экране сворачивается и запоминается, на узком выезжает', opts, async (t) => {
  const { login, admin, errors } = await open(t); const left = (p) => p.evaluate(() => Math.round(document.getElementById('sidebar').getBoundingClientRect().right));
  const page = await login(admin); await page.go('tasks'); assert.ok(await left(page) > 200);
  await page.click('#menu-btn'); await page.waitForFunction(() => document.getElementById('sidebar').getBoundingClientRect().right <= 0);
  assert.equal(await page.evaluate(() => Math.round(document.querySelector('.main-wrap').getBoundingClientRect().left)), 0);
  await page.reload(); await page.waitForSelector('#content > *'); assert.ok(await left(page) <= 0); await page.click('#menu-btn'); await page.waitForFunction(() => document.getElementById('sidebar').getBoundingClientRect().right > 200);
  const phone = await login(admin, PHONE); await phone.go('tasks'); assert.ok(await left(phone) <= 0); await phone.tap('#menu-btn'); await phone.waitForFunction(() => document.getElementById('sidebar').getBoundingClientRect().left === 0);
  await phone.shot('phone-menu'); await phone.tap('[data-side-link="feedback"]'); await phone.waitForFunction(() => document.getElementById('sidebar').getBoundingClientRect().right <= 0); assert.match(await phone.textContent('h1'), /Обратная связь/);
  assert.deepEqual(errors, []);
});

test('Отделы, проект с кириллицей в коде, палитра, значок, группа и её роль', opts, async (t) => {
  const { login, admin, state, users, errors, ok } = await open(t); const page = await login(admin);
  await ok('POST', '/api/departments', { name: 'Пустой отдел' });
  await page.go('projects'); await page.click('[data-page-tab="departments"]'); assert.equal(await page.locator('[data-dept-card]').count(), 2); await page.shot('departments');
  await page.locator('[data-dept-card]', { hasText: 'Пустой отдел' }).locator('[data-edit-dept]').click(); await page.fill('[data-role="dept-name"]', 'Архив'); await page.click('[data-role="save-dept"]'); await done(page);
  assert.ok((await state()).departments.some(d => d.name === 'Архив'));
  await page.click('[data-action="new-project"]'); await page.fill('[name="key"]', 'снабж №2'); await page.fill('[name="name"]', 'Снабжение'); await page.locator('.palette input[value="#0d9488"]').check();
  const chooser = page.waitForEvent('filechooser'); await page.click('[data-avatar-pick]'); await (await chooser).setFiles({ name: 'a.png', mimeType: 'image/png', buffer: PNG }); await page.waitForSelector('[data-avatar-preview] img'); await page.shot('project-new');
  await page.click('.modal [type="submit"]'); await done(page); await page.waitForSelector('[data-settings-tab]');
  let p = (await state()).projects.find(x => x.name === 'Снабжение'); assert.equal(p.key, 'СНАБЖ №2'); assert.equal(p.color, '#0d9488'); assert.match(p.avatar, /^data:image\/jpeg/);

  await page.go('admin'); await page.click('[data-admin-tab="groups"]'); await page.click('[data-add-group]'); await page.fill('[data-g-name]', 'Наблюдатели'); await page.selectOption('[data-g-role]', 'reader'); await pick(page, 'group-members', users.anna.id); await page.shot('group'); await page.click('[data-g-save]'); await done(page);
  await page.go('projects?settings=' + p.id); await page.click('[data-settings-tab="members"]'); await page.selectOption('[data-add-group-select]', { index: 1 }); await page.click('[data-add-group]'); await page.waitForSelector('[data-group-role]'); await page.shot('access');
  await ok('POST', '/api/tasks', { project_id: p.id, title: 'Закупка' });

  const reader = await login(users.anna.token); await reader.go('tasks'); await reader.click('.data-table [data-task-id]'); await reader.waitForSelector('.drawer');
  assert.equal(await reader.locator('[data-role="save-task"], [data-role="delete-task"], [data-tab="access"]').count(), 0); assert.ok(await reader.isDisabled('.drawer [data-fkey="description"]')); await reader.shot('reader');
  assert.ok(await reader.isHidden('#top-new-task')); await reader.go('boards?project=' + p.id); assert.equal(await reader.getAttribute('.board-card', 'draggable'), 'false'); assert.equal(await reader.locator('.board-add').count(), 0);
  assert.deepEqual(errors, []);
});

test('Задача: несколько исполнителей, файлы, ограниченная видимость', opts, async (t) => {
  const { login, admin, state, users, ok, project, errors } = await open(t); for (const u of Object.values(users)) await ok('POST', `/api/projects/${project.id}/members`, { user_id: u.id });
  const page = await login(admin); await page.go('tasks'); await page.click('#top-new-task'); await page.fill('[name="title"]', 'Общая'); await pick(page, 'assignee', users.boris.id); await pick(page, 'assignee', users.anna.id); await page.shot('task-new'); await page.click('.modal [type="submit"]'); await page.waitForSelector('.drawer'); await done(page);
  let task = (await state()).tasks[0]; assert.deepEqual(task.assignee_ids, [users.boris.id, users.anna.id]);
  await page.shot('task'); await page.locator('.drawer [data-picker="assignee"] summary').click(); await page.locator(`.drawer [data-picker-value][value="${users.boris.id}"]`).uncheck(); await page.click('[data-role="save-task"]'); await done(page);
  assert.deepEqual((await state()).tasks[0].assignee_ids, [users.anna.id]);
  await page.fill('.drawer [data-fkey="description"]', 'черновик');
  await page.click('[data-tab="files"]'); const chooser = page.waitForEvent('filechooser'); await page.click('[data-file-add]'); await (await chooser).setFiles([{ name: 'Смета «1».txt', mimeType: 'text/plain', buffer: Buffer.from('итого') }, { name: 'b.bin', mimeType: '', buffer: Buffer.from([0, 1]) }]);
  await page.waitForFunction(() => document.querySelectorAll('.drawer .file-row').length === 2); await done(page); await page.shot('files');
  const dl = page.waitForEvent('download'); await page.locator('[data-file-get]').first().click(); assert.equal(fs.readFileSync(await (await dl).path(), 'utf8'), 'итого');
  await page.click('[data-tab="access"]'); await page.check('[name="task-visibility"][value="restricted"]'); await page.shot('visibility'); await page.click('[data-role="save-access"]'); await done(page);
  assert.equal((await state(users.boris.token)).tasks.length, 0); assert.equal((await state(users.anna.token)).tasks.length, 1);
  await page.click('[data-tab="details"]'); assert.equal(await page.inputValue('.drawer [data-fkey="description"]'), 'черновик', 'правка пережила переход по вкладкам'); await page.click('[data-role="save-task"]'); await done(page); assert.equal((await state()).tasks[0].description, 'черновик');
  assert.deepEqual(errors, []);
});

test('Личные данные: ввод, возраст, текст, доступ коллеге', opts, async (t) => {
  const { login, admin, users, errors } = await open(t); const page = await login(users.anna.token); await page.go('dashboard');
  await page.click('[data-open-profile]'); await page.shot('profile'); await page.fill('[data-name="middle_name"]', 'Петровна'); await page.click('[data-p-save]'); await done(page);
  await page.click('[data-open-profile]'); await page.click('[data-p-personal]'); const y = new Date().getFullYear();
  await page.fill('[data-pd="birth_date"]', `${y - 41}-01-01`); await page.fill('[data-pd="passport_series"]', '4510'); await page.fill('[data-pd="passport_number"]', '123456'); await page.selectOption('[data-pd="marital_status"]', 'married');
  await page.click('[data-child-add]'); await page.fill('[data-child-name]', 'Маша'); await page.fill('[data-child-date]', `${y - 5}-01-01`); assert.equal(await page.textContent('[data-child-age]'), '5 лет'); await page.shot('personal-edit'); await page.click('[data-pd-save]'); await done(page);
  await page.shot('personal'); const dl = page.waitForEvent('download'); await page.click('[data-pd-file]'); const text = fs.readFileSync(await (await dl).path(), 'utf8');
  for (const x of ['Отчество: Петровна', 'Серия и номер: 4510 123456', '(41 год)', '1. Маша: 01.01.', '(5 лет)', 'женат (замужем)']) assert.ok(text.includes(x), x + '\n' + text);
  const boss = await login(admin); await boss.go('admin'); await boss.locator(`[data-personal="${users.anna.id}"]`).click(); await pick(boss, 'personal-viewers', users.boris.id); await boss.click('[data-pd-access]'); await done(boss);
  const boris = await login(users.boris.token); await boris.go('dashboard'); await boris.click('[data-open-profile]'); await boris.selectOption('[data-p-others]', String(users.anna.id)); await boris.waitForSelector('.kv'); assert.match(await boris.textContent('.modal'), /4510 123456/); assert.equal(await boris.locator('[data-pd-edit]').count(), 0);
  assert.deepEqual(errors, []);
});

test('Обратная связь и видимость заметки', opts, async (t) => {
  const { login, admin, users, errors, state } = await open(t); const page = await login(users.anna.token); await page.go('feedback');
  for (const [title, prio] of [['Не печатается отчёт', 'must'], ['Тёмная тема', 'could']]) { await page.click('[data-fb-new]'); await page.fill('[data-fb-title]', title); await page.fill('[data-fb-body]', 'Подробности: ' + title); await page.check(`[name="fb-priority"][value="${prio}"]`); await page.click('[data-fb-save]'); await done(page); }
  assert.equal(await page.locator('[data-fb-select], [data-fb-export]').count(), 0); await page.locator('[data-fb-open]').first().click(); await page.fill('[data-fb-ctext]', 'Повторилось'); await page.click('[data-fb-csend]'); await page.waitForSelector('.modal .comment-item'); await page.shot('feedback-item');
  const boss = await login(admin); await boss.go('feedback'); await boss.check('[data-fb-all]'); await boss.shot('feedback-admin'); await boss.click('[data-fb-export]'); const text = await boss.inputValue('[data-fb-text]'); await boss.shot('feedback-export');
  assert.match(text, /ОБЯЗАТЕЛЬНО К ИСПРАВЛЕНИЮ \(1\)[\s\S]*Не печатается отчёт[\s\S]*- Повторилось[\s\S]*НЕОБЯЗАТЕЛЬНО \(1\)/); assert.ok(!text.includes('Смирнова'));
  await boss.locator('.modal [data-close-modal]').click(); await boss.locator('[data-fb-select]').nth(1).uncheck(); await boss.click('[data-fb-done]'); await done(boss); await boss.click('[data-fb-tab="done"]');
  assert.equal(await boss.evaluate(() => getComputedStyle(document.querySelector('.feedback-title')).textDecorationLine), 'line-through'); assert.match(await boss.textContent('.feedback-row'), /предложено .*реализовано/); await boss.shot('feedback-archive');

  await page.go('notes'); await page.locator('[data-action^="new-note"]').first().click(); await page.fill('[data-n-title]', 'План'); await page.selectOption('[data-n-visibility]', 'shared'); await pick(page, 'viewer-users', users.boris.id); await page.shot('note'); await page.click('[data-n-save]'); await done(page);
  const boris = await login(users.boris.token); await boris.go('notes'); await boris.click('[data-note-id]'); assert.ok(await boris.isDisabled('[data-n-title]')); assert.equal(await boris.locator('[data-n-save]').count(), 0); assert.equal((await state()).notes[0].visibility, 'shared');
  assert.deepEqual(errors, []);
});

test('Телефон: проект редактируется и в браузере, и в автономной версии', opts, async (t) => {
  const { login, admin, state, ok, project, users, errors, browser } = await open(t, PHONE); const page = await login(admin); await page.go('projects'); await page.tap('[data-project-settings]');
  // Шрифты на телефонах разные: проверяем с запасом по ширине текста.
  await page.addStyleTag({ content: '.drawer * { letter-spacing: 1.2px !important; }' });
  for (const tab of ['fields', 'statuses', 'members']) { await page.tap(`[data-settings-tab="${tab}"]`); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= 390 && document.querySelector('.drawer-body').scrollWidth <= 390), tab); }
  await page.shot('phone-access'); await page.tap('[data-settings-tab="main"]'); await page.fill('[data-f="name"]', 'С телефона'); await page.tap('[data-main-save]'); await done(page); assert.equal((await state()).projects[0].name, 'С телефона');

  await ok('POST', `/api/projects/${project.id}/members`, { user_id: users.anna.id, role: 'manager' }); await ok('POST', '/api/tasks', { project_id: project.id, title: 'Т', assignee_ids: [users.anna.id, users.boris.id] });
  const pkg = await ok('GET', '/api/usb/export?device=p', undefined, users.anna.token); const off = await (await browser.newContext(PHONE)).newPage(); off.on('pageerror', e => errors.push(e.message)); off.shot = page.shot && (async (n) => { if (shots) { await off.waitForTimeout(350); await off.screenshot({ path: path.join(shots, n + '.png') }); } });
  await off.goto(pathToFileURL(path.join(root, 'dist', 'Orbita-Android.html')).href); const chooser = off.waitForEvent('filechooser'); await off.tap('#off-import-btn'); await (await chooser).setFiles({ name: 'a.orbitasync', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(pkg)) }); await off.waitForSelector('#content > *');
  await off.evaluate(() => { location.hash = '#/projects'; }); await off.tap('[data-project-settings]'); await off.fill('[data-f="name"]', 'Без сети'); await off.shot('offline-project'); await off.tap('[data-main-save]'); await off.waitForFunction(() => window.Orbita.offline.pendingCount() === 1);
  await off.evaluate(() => window.Orbita.closeAllModals()); for (const r of ['feedback', 'notes', 'boards', 'tasks', 'gantt', 'reports', 'dashboard', 'sync']) { await off.evaluate(x => { location.hash = '#/' + x; }, r); await off.waitForTimeout(120); assert.equal(await off.locator('#content .alert-danger').count(), 0, r); }
  const r = await ok('POST', '/api/usb/sync', await off.evaluate(() => window.Orbita.offline.exportChanges('p')), users.anna.token); assert.deepEqual(r.result.errors, []); assert.equal((await state()).projects[0].name, 'Без сети');
  assert.deepEqual(errors, []);
});
