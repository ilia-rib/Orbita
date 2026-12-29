// Возможности 1.6.0 в настоящем Chromium.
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
const shots = process.env.ORBITA_SHOTS;
const PHONE = { viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true };

async function open(t) {
  const app = await makeApp(t); const browser = await chromium.launch({ env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' } }); t.after(() => browser.close());
  const errors = [], users = {};
  const login = async (token, extra = {}) => {
    const page = await (await browser.newContext({ acceptDownloads: true, ...extra })).newPage(); page.setDefaultTimeout(8000); page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(tok => { if (location.protocol.startsWith('http') && !localStorage.getItem('orbita_token')) localStorage.setItem('orbita_token', tok); }, token);
    page.go = async (route) => { await page.goto(app.srv.localUrl + '/#/' + route); await page.waitForSelector('#content > *'); };
    page.shot = async (name) => { if (shots) { await page.waitForTimeout(350); await page.screenshot({ path: path.join(shots, name + '.png') }); } };
    page.fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
    return page;
  };
  for (const [n, display_name] of [['anna', 'Анна Смирнова'], ['boris', 'Борис Орлов']]) users[n] = { id: (await app.ok('POST', '/api/users', { username: n, display_name, password: 'password1' })).id, token: await app.login(n, 'password1') };
  const state = (tok) => app.ok('GET', '/api/state', undefined, tok || app.admin), dept = app.project.department_id;
  const project = async (key, name) => (await app.ok('POST', '/api/projects', { department_id: dept, key, name })).id;
  const task = async (body, tok) => (await app.ok('POST', '/api/tasks', { project_id: app.project.id, title: 'Задача', ...body }, tok || app.admin)).id;
  return { ...app, browser, errors, users, login, state, dept, newProject: project, task };
}
const pick = async (page, name, values) => { const p = page.locator(`[data-picker="${name}"]`).last(); if (!await p.evaluate(e => e.open)) await p.locator('summary').click(); for (const v of values) await page.locator(`[data-picker="${name}"] [data-picker-value][value="${v}"]`).last().check(); };
const done = (page) => page.waitForSelector('.toast.success').then(async (el) => { const text = await el.textContent(); await page.evaluate(() => document.querySelectorAll('.toast').forEach(x => x.remove())); return text; });
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
/** Вставка картинки из буфера обмена в поле ввода. */
const paste = (page, sel, size = 240) => page.evaluate(async ([s, n]) => {
  const c = document.createElement('canvas'); c.width = n; c.height = n / 2; const g = c.getContext('2d'); g.fillStyle = '#5b5bd6'; g.fillRect(0, 0, n, n); g.fillStyle = '#fff'; g.font = '28px sans-serif'; g.fillText('Снимок', 20, 60);
  const data = new DataTransfer(); data.items.add(new File([await new Promise(r => c.toBlob(r, 'image/png'))], 'image.png', { type: 'image/png' }));
  document.querySelector(s).dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
}, [sel, size]);
const loaded = (page, sel) => page.waitForFunction(s => { const i = document.querySelector(s); return i && i.naturalWidth > 0; }, sel);

test('№23, №25, №24: одинаковые статусы объединены, несколько значений в фильтрах отчёта, порядок проектов на доске', opts, async (t) => {
  const { login, admin, users, project, task, newProject, state, ok, errors } = await open(t); const two = await newProject('TWO', 'Второй'), three = await newProject('TRI', 'Третий');
  for (const n of ['anna', 'boris']) await ok('POST', `/api/projects/${project.id}/members`, { user_id: users[n].id });
  await task({ title: 'А', assignee_ids: [users.anna.id], priority: 'high' }); await task({ title: 'Б', assignee_ids: [users.boris.id], priority: 'low' }); await task({ title: 'В', project_id: two, priority: 'critical' }); await task({ title: 'Г', project_id: three });
  // В третьем проекте у того же названия другая категория.
  const s0 = await state(), first = s0.statuses.find(s => s.project_id === project.id), same = s0.statuses.find(s => s.project_id === three && s.name === first.name); await ok('PATCH', '/api/statuses/' + same.id, { category: 'in_progress' });
  const page = await login(admin); await page.go('tasks'); const names = await page.locator('[data-filter="status"] option').allTextContents(); assert.equal(new Set(names).size, names.length); assert.equal(names.filter(n => n === first.name).length, 1);
  await page.selectOption('[data-filter="status"]', { label: first.name }); await page.waitForFunction(() => document.querySelectorAll('.data-table [data-task-id]').length === 4); await page.shot('status-filter');
  await page.go('reports'); const rows = () => page.locator('.data-table tbody tr td:first-child').allTextContents(), labels = async () => (await rows()).map(x => x.trim()); assert.deepEqual(await labels(), [first.name]);
  await pick(page, 'report-assignees', [users.anna.id, users.boris.id]); await page.selectOption('[data-cfg="group_by"]', 'assignee'); assert.deepEqual((await labels()).sort(), ['Анна Смирнова', 'Борис Орлов']);
  await pick(page, 'report-assignees', ['none']); assert.equal((await labels()).length, 3); await page.locator('[data-picker="report-assignees"] summary').click(); await pick(page, 'report-priorities', ['high', 'critical']); assert.deepEqual((await labels()).sort(), ['Анна Смирнова', 'Без исполнителя']); await page.shot('report-filters');
  await page.fill('[data-cfg="name"]', 'Важное'); await page.click('[data-action="save-report"]'); await done(page); assert.deepEqual((await state()).reports[0].config.filters.priorities.sort(), ['critical', 'high']);
  // Отчёт, сохранённый прежней версией.
  const old = await ok('POST', '/api/reports', { name: 'Старый', config: { group_by: 'priority', metric: 'count', chart: 'table', filters: { assignee_id: users.anna.id, priority: 'high' } } });
  await page.evaluate(() => window.Orbita.refresh().then(() => window.Orbita.rerender())); await page.click(`[data-report-id="${old.id}"]`); assert.equal((await labels()).length, 1); assert.match(await page.textContent('[data-picker="report-assignees"] summary'), /Анна/); assert.match(await page.textContent('[data-picker="report-priorities"] summary'), /Высокий/);

  await page.go(`boards?project=${project.id},${two},${three}`); const lanes = () => page.locator('[data-lane]').evaluateAll(l => l.map(x => Number(x.dataset.lane)));
  assert.equal((await page.locator('.swimlane-cols').first().locator('.board-col .nm').allTextContents()).filter(n => n === first.name).length, 1); assert.deepEqual(await lanes(), [project.id, two, three]);
  assert.ok(await page.isDisabled(`[data-lane="${project.id}"] [data-lane-move="-1"]`)); await page.click(`[data-lane="${three}"] [data-lane-move="-1"]`); await page.click(`[data-lane="${three}"] [data-lane-move="-1"]`); assert.deepEqual(await lanes(), [three, project.id, two]); await page.shot('board-order');
  await page.goto('about:blank'); await page.go('boards'); assert.deepEqual(await lanes(), [three, project.id, two]);
  const phone = await login(admin, PHONE); await phone.go(`boards?project=${project.id},${two}`); assert.ok(await phone.fits()); await phone.go('reports'); assert.ok(await phone.fits()); assert.deepEqual(errors, []);
});

test('№19, №20: упоминание сотрудника и картинка из буфера обмена', opts, async (t) => {
  const { login, admin, users, project, task, state, ok, errors } = await open(t); await ok('POST', `/api/projects/${project.id}/members`, { user_id: users.anna.id }); const id = await task({ title: 'Смета' });
  const page = await login(admin); await page.go('tasks'); await page.click(`[data-task-id="${id}"]`); await page.click('[data-tab="comments"]');
  const area = page.locator('[data-role="comment-input"]'); await area.click(); await page.keyboard.type('Проверь, @'); await page.waitForSelector('.mention-list:not(.hidden)'); { const offered = (await page.locator('[data-mention]').allTextContents()).join(); assert.ok(offered.includes('@anna') && !offered.includes('@boris'), 'Борис не участник проекта'); }
  await page.keyboard.type('Смир'); await page.shot('mention'); await page.keyboard.press('Enter'); assert.equal(await area.inputValue(), 'Проверь, @anna '); await page.keyboard.type('https://example.com/a?b=1, срочно');
  await paste(page, '[data-role="comment-input"]'); await page.waitForSelector('.composer-image'); await page.shot('comment-draft');
  // Черновик переживает переход на другую вкладку карточки.
  await page.click('[data-tab="files"]'); await page.click('[data-tab="comments"]'); assert.equal(await page.locator('.composer-image').count(), 1); await page.click('[data-role="add-comment"]');
  await loaded(page, '.comment-image img'); assert.equal(await page.textContent('.comment-item .mention'), '@Анна Смирнова'); assert.equal(await page.getAttribute('.comment-item .body a', 'href'), 'https://example.com/a?b=1'); await page.shot('comment-image');
  assert.equal(await area.inputValue(), ''); await page.click('[data-tab="files"]'); assert.equal(await page.locator('.file-row').count(), 0); await page.click('[data-tab="comments"]'); await page.click('.comment-image'); await loaded(page, '.image-full'); await page.keyboard.press('Escape');
  await paste(page, '[data-role="comment-input"]'); await page.waitForSelector('.composer-image'); await page.click('[data-role="add-comment"]'); await page.waitForFunction(() => document.querySelectorAll('.comment-item').length === 2);
  const anna = await login(users.anna.token); await anna.go('dashboard'); assert.equal(await anna.textContent('.bell-count'), '1'); await anna.click('#bell-btn'); assert.match(await anna.textContent('.notify-row'), /упомянул.*Смета/s); await anna.click('[data-notify]'); await anna.waitForSelector('.drawer');
  const f = await ok('POST', '/api/feedback', { kind: 'bug', priority: 'must', title: 'Ошибка входа', body: '' }); await page.go('feedback'); await page.click(`[data-fb-open="${f.id}"]`); await page.click('[data-fb-ctext]'); await page.keyboard.type('@ann'); await page.keyboard.press('Tab'); await page.keyboard.type('посмотрите'); await page.click('[data-fb-csend]'); await page.waitForSelector('.modal .mention');
  assert.ok(!(await page.evaluate(() => window.Orbita.feedbackTemplate(window.Orbita.state.feedback))).match(/anna|Анна/)); await page.goto('about:blank');
  await anna.goto('about:blank'); await anna.go('dashboard'); await anna.click('#bell-btn'); await anna.click('.notify-row.unread'); await anna.waitForSelector('[data-fb-item]'); assert.match(await anna.textContent('.modal'), /Ошибка входа/); assert.equal((await state()).comments.length, 2); assert.deepEqual(errors, []);
});

test('№18: сотрудник создаёт проект и управляет его задачами', opts, async (t) => {
  const { login, users, dept, state, ok, errors } = await open(t); await ok('POST', `/api/departments/${dept}/members`, { user_id: users.anna.id });
  const page = await login(users.anna.token); await page.go('projects'); assert.equal(await page.locator('[data-side-link="people"]').count(), 0); await page.click('[data-action="new-project"]'); await page.shot('project-new'); await page.fill('[name="key"]', 'anna'); await page.fill('[name="name"]', 'Проект Анны'); await page.click('.modal [type="submit"]'); await done(page);
  const p = (await state(users.anna.token)).projects[0]; assert.equal(p.my_role, 'manager'); await ok('POST', `/api/projects/${p.id}/members`, { user_id: users.boris.id }, users.anna.token);
  const id = (await ok('POST', '/api/tasks', { project_id: p.id, title: 'От Бориса', control_ids: [users.boris.id] }, users.boris.token)).id; await page.go('tasks'); await page.click(`[data-task-id="${id}"]`); assert.ok(await page.isEnabled('.drawer [data-builtin="due_date"]')); assert.equal(await page.locator('[data-role="delete-task"]').count(), 1); assert.deepEqual(errors, []);
});

test('№22: тема с целью, участники, комментарии, реакция, опрос, срок, завершение, PDF', opts, async (t) => {
  const { login, users, state, ok, srv, errors } = await open(t); const anna = await login(users.anna.token), boris = await login(users.boris.token);
  await anna.go('topics'); await anna.click('[data-topic-new]'); await anna.fill('[data-t-title]', 'Переезд офиса'); await anna.click('[data-t-save]'); await anna.waitForSelector('.toast.error'); assert.ok(await anna.inputValue('[data-t-due]') > day(26)); await anna.fill('[data-t-goal]', 'Выбрать дату переезда'); await pick(anna, 'topic-members', [users.boris.id]); await anna.shot('topic-new'); await anna.click('[data-t-save]'); await done(anna);
  const topic = (await state()).topics[0]; assert.deepEqual(topic.member_ids, [users.boris.id]); await anna.waitForSelector('.composer');
  await boris.go('dashboard'); await boris.click('#bell-btn'); await boris.click('[data-notify]'); await boris.waitForSelector('.composer'); await boris.click('[data-composer-text]'); await boris.keyboard.type('Предлагаю май, @'); await boris.keyboard.press('Enter');
  await boris.click('[data-composer-link]'); await boris.fill('[data-link-url]', 'example.com/plan'); await boris.fill('[data-link-name]', 'план'); await boris.click('[data-link-add]'); await paste(boris, '[data-composer-text]', 600); await boris.waitForSelector('.composer-image'); await boris.click('[data-composer-send]'); await loaded(boris, '.comment-image img');
  assert.equal(await boris.getAttribute('.comment-item .body a', 'href'), 'http://example.com/plan'); assert.equal(await boris.locator('[data-topic-close], [data-topic-edit]').count(), 0);
  await anna.go('dashboard'); await anna.evaluate(() => window.Orbita.refresh().then(() => window.Orbita.updateBell())); assert.equal(await anna.textContent('[data-side-link="topics"] .side-count'), '1'); await anna.go('topics'); assert.match(await anna.textContent('.topic-card'), /Новых: 1/); await anna.shot('topics'); await anna.click('.topic-card');
  await anna.click('.reaction-add summary'); await anna.shot('reactions'); await anna.click('.reaction-menu [data-react="🔥"]'); await anna.waitForSelector('.reaction.mine');
  await anna.click('[data-topic-poll]'); await anna.fill('[data-q-text]', 'Какой день удобнее?'); for (const [i, v] of ['Понедельник', 'Суббота'].entries()) await anna.locator('[data-q-options] input').nth(i).fill(v); await anna.shot('poll-new'); await anna.click('[data-q-save]'); await done(anna);
  await boris.evaluate(() => window.Orbita.refresh().then(() => window.Orbita.rerender())); assert.equal(await boris.locator('.poll-result').count(), 0); await boris.click('[data-vote="1"]'); await boris.waitForSelector('.poll-result.mine'); assert.match(await boris.textContent('.poll-result.mine'), /Суббота.*100%.*Борис Орлов/s); await boris.shot('topic');
  // Срок прошёл: автор видит предложение, тема подсвечена.
  srv.db.run('UPDATE topics SET due_date=? WHERE id=?', day(-1), topic.id); await anna.go('topics'); await anna.evaluate(() => window.Orbita.refresh().then(() => window.Orbita.rerender())); assert.equal(await anna.locator('.topic-card.overdue').count(), 1); await anna.shot('topics-overdue'); await anna.click('.topic-card'); await anna.click('[data-topic-keep]'); await done(anna); assert.equal(await anna.locator('[data-topic-keep]').count(), 0); await anna.shot('topic-overdue');
  await anna.click('[data-topic-extend]'); await anna.fill('[data-t-due]', day(10)); await anna.click('[data-t-save]'); await done(anna); assert.equal(await anna.locator('.topic-due').count(), 0); assert.equal(await anna.locator('[data-topic-force], [data-topic-delete]').count(), 0);
  await anna.click('.page-actions [data-topic-close]'); await anna.fill('[data-t-final]', 'Решили переезжать 12 мая, в субботу'); await anna.click('[data-t-finish]'); await done(anna); await anna.waitForSelector('.topic-final'); assert.equal(await anna.locator('.composer').count(), 0); await anna.shot('topic-closed');
  const save = async (full) => { await anna.click('[data-topic-pdf]'); if (!full) await anna.uncheck('[data-x-comments]'); const [d] = await Promise.all([anna.waitForEvent('download'), anna.click('[data-x-save]')]); assert.equal(d.suggestedFilename(), 'Переезд офиса.pdf'); const b = fs.readFileSync(await d.path()); if (shots) fs.writeFileSync(path.join(shots, full ? 'full.pdf' : 'short.pdf'), b); return b; };
  const full = await save(true), short = await save(false); assert.equal(full.subarray(0, 5).toString(), '%PDF-'); assert.ok(full.length > short.length);
  await anna.go('topics'); await anna.click('[data-topic-tab="closed"]'); assert.match(await anna.textContent('.topic-card'), /12 мая/);
  // Бессрочная тема: архив без итога или удаление.
  await anna.click('[data-topic-new]'); await anna.fill('[data-t-title]', 'Идеи'); await anna.fill('[data-t-goal]', 'Собрать идеи'); await anna.check('[data-t-forever]'); await anna.click('[data-t-save]'); await done(anna); await anna.click('[data-topic-delete]'); await anna.locator('.modal .btn-danger, .modal [data-confirm]').last().click(); await done(anna); assert.equal((await state()).topics.length, 1);
  const phone = await login(users.boris.token, PHONE); await phone.go('topics?topic=' + topic.id); await loaded(phone, '.comment-image img'); assert.ok(await phone.fits()); await phone.shot('phone-topic'); await phone.go('topics'); assert.ok(await phone.fits());
  // Автономный режим: тема читается, комментарий уходит с обменом.
  const pkg = await (await fetch(`${srv.localUrl}/api/usb/export`, { headers: { Authorization: 'Bearer ' + users.boris.token } })).json(); await ok('POST', `/api/topics/${topic.id}/reopen`, {}, users.anna.token);
  const fresh = await (await fetch(`${srv.localUrl}/api/usb/export`, { headers: { Authorization: 'Bearer ' + users.boris.token } })).json(); assert.equal(pkg.data.topics[0].final_comment.length > 0, true);
  const off = await login('', PHONE); await off.goto(pathToFileURL(path.join(root, 'dist/Orbita-Android.html')).href); await off.waitForSelector('#off-import-btn'); await off.evaluate(p => { window.Orbita.offline.importSnapshot(p); }, fresh); await off.reload(); await off.waitForSelector('.app-shell');
  assert.equal(await off.locator('[data-side-link="timesheet"]').count(), 0); await off.evaluate(id => { location.hash = '#/topics?topic=' + id; }, topic.id); await off.fill('[data-composer-text]', 'С телефона'); await off.click('[data-composer-send]'); await off.waitForFunction(() => document.querySelectorAll('[data-post]').length === 3); assert.ok(await off.fits()); await off.shot('phone-offline-topic');
  assert.equal(await off.evaluate(() => window.Orbita.offline.pendingCount()), 1); assert.deepEqual(errors, []);
});

test('№21: табель — настройки, запись на период, правка дня, доступ', opts, async (t) => {
  const { login, admin, users, srv, ok, errors } = await open(t); const page = await login(admin, { viewport: { width: 1440, height: 850 } }); await page.go('timesheet'); await page.waitForSelector('.timesheet');
  await page.click('[data-ts-settings]'); await page.click('[data-ts-more]'); const row = page.locator('[data-ts-row]').last(); await row.locator('[data-k="short"]').fill('О'); await row.locator('[data-k="name"]').fill('Отпуск'); await row.locator('[data-k="counts"]').uncheck(); await pick(page, 'ts-editors', [users.anna.id]); await page.shot('timesheet-settings'); await page.click('[data-ts-save]'); await done(page); await page.waitForFunction(() => /Отпуск/.test(document.querySelector('[data-timesheet]').textContent));
  await page.evaluate(() => { for (let i = 0; i < 400 && !/Июнь 2026/.test(document.querySelector('.timesheet-month').textContent); i++) document.querySelector('[data-ts-shift="-1"]').click(); });
  await page.waitForFunction(() => /Июнь 2026/.test(document.querySelector('.timesheet-month').textContent)); await page.click('[data-ts-add]'); await pick(page, 'ts-users', [users.boris.id]); await page.fill('[data-ts-from]', '2026-06-01'); await page.fill('[data-ts-to]', '2026-06-14'); await page.selectOption('[data-ts-status]', { label: 'К — Командировка' }); await page.fill('[data-ts-comment]', 'Тула, завод');
  assert.match(await page.textContent('[data-ts-preview]'), /Рабочих дней: 10 · 80 ч/); await page.shot('timesheet-add'); await page.click('.modal [data-ts-save]'); assert.match(await done(page), /дней: 10, часов: 80/);
  const boris = page.locator('.timesheet tbody tr', { hasText: 'Борис' }); await page.waitForFunction(() => document.querySelectorAll('[data-ts-entry]').length === 10); assert.deepEqual([await boris.locator('[data-ts-days]').textContent(), await boris.locator('[data-ts-hours]').textContent()], ['10', '80']); await page.shot('timesheet');
  await boris.locator('[data-ts-date="2026-06-06"]').click(); await page.selectOption('[data-ts-status]', { label: 'Я — Явка' }); await page.fill('.modal [data-ts-hours]', '4'); await page.click('.modal [data-ts-save]'); await done(page); await boris.locator('[data-ts-date="2026-06-06"][data-ts-entry]').waitFor(); assert.equal(await boris.locator('[data-ts-hours]').textContent(), '84');
  const anna = await login(users.anna.token); await anna.go('timesheet'); await anna.waitForSelector('.timesheet'); assert.equal(await anna.locator('[data-ts-settings]').count(), 0); await anna.evaluate(() => { for (let i = 0; i < 400 && !/Июнь 2026/.test(document.querySelector('.timesheet-month').textContent); i++) document.querySelector('[data-ts-shift="-1"]').click(); }); await anna.waitForSelector('[data-ts-entry]');
  await anna.click('[data-ts-date="2026-06-02"][data-ts-entry]'); assert.equal(await anna.locator('[data-ts-delete]').count(), 0); await anna.selectOption('.modal [data-ts-status]', { label: 'Б — Болен' }); assert.equal(await anna.inputValue('.modal [data-ts-hours]'), '0'); await anna.fill('.modal [data-ts-comment]', 'Справка'); await anna.shot('timesheet-entry'); await anna.click('.modal [data-ts-save]'); await done(anna);
  srv.db.run('UPDATE timesheet_entries SET created_at=?', new Date(Date.now() - 25 * 3600000).toISOString()); await anna.reload(); await anna.waitForSelector('.timesheet'); await anna.evaluate(() => { for (let i = 0; i < 400 && !/Июнь 2026/.test(document.querySelector('.timesheet-month').textContent); i++) document.querySelector('[data-ts-shift="-1"]').click(); }); await anna.waitForSelector('[data-ts-entry]'); await anna.click('[data-ts-date="2026-06-03"][data-ts-entry]'); assert.equal(await anna.locator('.modal [data-ts-save]').count(), 0); assert.match(await anna.textContent('.modal'), /24 часов/); await anna.shot('timesheet-locked');
  await page.click('[data-ts-date="2026-06-03"][data-ts-entry]'); await page.click('[data-ts-delete]'); await page.locator('.modal .btn-danger, .modal [data-confirm]').last().click(); await done(page); assert.equal((await ok('GET', '/api/timesheet?month=2026-06')).entries.length, 10);
  const other = await login(users.boris.token); await other.go('dashboard'); assert.equal(await other.locator('[data-side-link="timesheet"]').count(), 0); await other.go('timesheet'); await other.waitForSelector('.empty-state'); assert.match(await other.textContent('#content'), /недоступен/);
  const phone = await login(users.anna.token, PHONE); await phone.go('timesheet'); await phone.waitForSelector('.timesheet'); assert.ok(await phone.fits()); await phone.shot('phone-timesheet'); assert.deepEqual(errors, []);
});
