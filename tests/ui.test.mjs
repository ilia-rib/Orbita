// Проверки в настоящем Chromium. Playwright не входит в зависимости проекта: без него тесты пропускаются.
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

async function open(t, contextOptions = {}) {
  const app = await makeApp(t);
  const browser = await chromium.launch(); t.after(() => browser.close());
  const page = await (await browser.newContext(contextOptions)).newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(tok => { if (location.protocol.startsWith('http') && !localStorage.getItem('orbita_token')) localStorage.setItem('orbita_token', tok); }, app.admin);
  const { id } = await app.ok('POST', '/api/tasks', { project_id: app.project.id, title: 'Задача', description: 'старое', priority: 'low' });
  const enter = async () => { await page.goto(app.srv.localUrl + '/#/tasks'); await page.waitForSelector('[data-task-id]'); };
  const task = async () => (await app.ok('GET', '/api/state')).tasks.find(x => x.id === id);
  return { ...app, page, id, enter, task, errors };
}
const title = '[data-role="title"]', desc = '.drawer [data-fkey="description"]', save = '[data-role="save-task"]';

test('Карточка не откатывает правки коллеги, а конфликт показывает', opts, async (t) => {
  const { page, ok, id, enter, task, errors } = await open(t);
  await enter();
  await ok('PATCH', `/api/tasks/${id}`, { description: 'правка коллеги', priority: 'critical' });
  await page.evaluate(i => window.Orbita.openTask(i), id);
  await page.fill(title, 'Моё название');
  await page.click(save); await page.waitForSelector('.toast.success');
  let cur = await task();
  assert.deepEqual([cur.title, cur.description, cur.priority], ['Моё название', 'правка коллеги', 'critical']);

  await page.waitForFunction(s => document.querySelector(s)?.value === 'правка коллеги', desc);
  await page.fill(desc, 'моя версия');
  await ok('PATCH', `/api/tasks/${id}`, { description: 'снова коллега' });
  await page.click(save); await page.waitForSelector('[data-yes]');
  assert.match(await page.textContent('.confirm-text'), /снова коллега/);
  await page.click('[data-no]');
  assert.equal(await page.inputValue(desc), 'моя версия'); assert.equal((await task()).description, 'снова коллега');
  await page.click(save); await page.click('[data-yes]');
  await page.waitForFunction(() => !document.querySelector('[data-yes]')); await page.waitForTimeout(300);
  cur = await task(); assert.equal(cur.description, 'моя версия');
  assert.deepEqual(errors, []);
});

test('Переключение вкладок и Escape не стирают несохранённые правки', opts, async (t) => {
  const { page, id, enter, task, errors } = await open(t);
  await enter(); await page.evaluate(i => window.Orbita.openTask(i), id);
  await page.fill(title, 'Черновик'); await page.fill(desc, 'черновик описания');
  await page.click('[data-tab="comments"]'); await page.fill('[data-role="comment-input"]', 'черновик комментария');
  await page.click('[data-tab="history"]'); await page.waitForSelector('.history-item');
  await page.click('[data-tab="comments"]'); assert.equal(await page.inputValue('[data-role="comment-input"]'), 'черновик комментария');
  await page.click('[data-role="add-comment"]'); await page.waitForSelector('.comment-item');
  await page.click('[data-tab="details"]');
  assert.equal(await page.inputValue(title), 'Черновик'); assert.equal(await page.inputValue(desc), 'черновик описания');
  await page.keyboard.press('Escape'); await page.click('[data-no]');
  assert.equal(await page.inputValue(desc), 'черновик описания');
  await page.click('[data-tab="comments"]'); await page.click(save); await page.waitForSelector('.toast.success');
  const cur = await task(); assert.deepEqual([cur.title, cur.description], ['Черновик', 'черновик описания']);
  await page.keyboard.press('Escape'); await page.waitForSelector('.drawer', { state: 'detached' });
  assert.deepEqual(errors, []);
});

test('Стрелки меняют порядок соседних статусов, «Отмена» закрывает окно', opts, async (t) => {
  const { page, ok, project, statuses, enter, errors } = await open(t);
  await enter(); await page.evaluate(i => window.Orbita.openProjectSettings(i), project.id);
  await page.locator('#modal-root button', { hasText: 'Статусы' }).first().click();
  const names = async () => (await ok('GET', '/api/state')).statuses.sort((a, b) => a.position - b.position).map(s => s.name);
  const [a, b, c, d] = statuses.map(s => s.name);
  await page.click(`[data-status-up="${statuses[1].id}"]`); await page.waitForTimeout(400);
  assert.deepEqual(await names(), [b, a, c, d]);
  await page.click(`[data-status-down="${statuses[0].id}"]`); await page.waitForTimeout(400);
  assert.deepEqual(await names(), [b, c, a, d]);
  await page.click('[data-add-status]'); const before = await page.locator('.modal').count();
  await page.locator('.modal').last().getByText('Отмена').click();
  assert.equal(await page.locator('.modal').count(), before - 1);
  assert.deepEqual(errors, []);
});

test('Чужие изменения появляются сами, но не мешают вводу', opts, async (t) => {
  const { page, ok, id, enter } = await open(t);
  await enter(); const poll = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.focus('[data-filter="search"]');
  await ok('PATCH', `/api/tasks/${id}`, { title: 'Новое имя' });
  await poll(); await page.waitForTimeout(300);
  assert.ok(!(await page.textContent('#content')).includes('Новое имя'));
  await page.evaluate(() => document.activeElement.blur());
  await poll(); await page.waitForFunction(() => document.querySelector('#content').textContent.includes('Новое имя'));
});

test('Автономная сборка: местная дата, событие на весь день, импорт с сохранением правок', opts, async (t) => {
  const { page, ok, id, errors } = await open(t, { timezoneId: 'Europe/Moscow' });
  const snap = await ok('GET', '/api/usb/export?device=phone');
  await page.clock.install({ time: new Date('2026-12-22T22:30:00Z') });
  await page.goto(pathToFileURL(path.join(root, 'dist', 'Orbita-Android.html')).href);
  const pick = async (button) => { const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.click(button)]); await fc.setFiles({ name: 'a.orbitasync', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(snap)) }); };
  await pick('#off-import-btn'); await page.waitForSelector('#content');
  const r = await page.evaluate(async (i) => {
    const O = window.Orbita; const done = O.state.statuses.find(s => s.category === 'done');
    await O.api('PATCH', '/api/tasks/' + i, { status_id: done.id });
    location.hash = '#/sync';
    return { date: O.task(i).actual_date, ics: O.eventToICS({ id: 1, title: 'x', start_at: '2026-12-25', all_day: true }) };
  }, id);
  assert.equal(r.date, '2026-12-23');
  const [log] = await Promise.all([page.waitForEvent('download'), page.click('[data-action="save-log"]')]);
  assert.match(fs.readFileSync(await log.path(), 'utf8'), /INFO.*Импорт: задач 1/);
  assert.match(r.ics, /DTSTART;VALUE=DATE:20261225/);
  await page.waitForSelector('[data-action="import-snapshot"]'); await pick('[data-action="import-snapshot"]');
  await page.waitForFunction(() => document.body.textContent.includes('Неотправленных изменений сохранено: 1'));
  assert.deepEqual(errors, []);
});

test('Журнал в интерфейсе: «от имени», фильтр, история удалённой задачи, CSV, журнал сервера', opts, async (t) => {
  const { page, ok, srv, project, enter, errors } = await open(t);
  const ivan = await ok('POST', '/api/users', { username: 'ivan', display_name: 'Иван', password: 'ivan12345' });
  await ok('POST', `/api/projects/${project.id}/members`, { user_id: ivan.id, role: 'member' });
  await enter(); await page.evaluate(() => { location.hash = '#/admin'; });
  await page.click(`[data-impersonate="${ivan.id}"]`); await page.click('[data-yes]'); await page.waitForSelector('[data-action="exit-impersonation"]');
  const made = await page.evaluate(async ([p, me]) => { const r = await window.Orbita.api('POST', '/api/tasks', { project_id: p, title: '=Чужая', control_ids: [me] }); await window.Orbita.refresh(); window.Orbita.openTask(r.id); return r.id; }, [project.id, ivan.id]);
  await page.click('[data-tab="history"]'); assert.match(await page.textContent('.history-item'), /Админ \(администратор\) от имени Иван/);
  await page.evaluate((i) => window.Orbita.api('DELETE', '/api/tasks/' + i), made);
  await page.evaluate(() => window.Orbita.closeAllModals()); await page.click('[data-action="exit-impersonation"]');
  await page.click('[data-admin-tab="audit"]'); await page.waitForSelector('[data-af="impersonated"]'); await page.check('[data-af="impersonated"]');
  await page.waitForFunction(() => document.querySelector('.audit-row')?.textContent.includes('Режим бога: выход'));
  await page.click('.audit-row [data-deleted-task]'); await page.waitForSelector('[data-role="deleted-history"] .history-item'); await page.keyboard.press('Escape');
  const save = async (sel) => { const [d] = await Promise.all([page.waitForEvent('download'), page.click(sel)]); return fs.readFileSync(await d.path(), 'utf8'); };
  const csv = await save('[data-audit-export]'); assert.ok(csv.startsWith('\ufeff"Дата')); assert.match(csv, /"Иван";"Админ";"Создание задачи"/); assert.ok(!csv.includes('Первичная настройка'));
  await page.evaluate(() => { setTimeout(() => { throw new Error('сбой интерфейса'); }, 0); });
  for (let i = 0; i < 40 && !srv.log.readAll().toString().includes('сбой интерфейса'); i++) await page.waitForTimeout(100);
  await page.click('[data-admin-tab="system"]'); await page.waitForSelector('[data-server-log]');
  assert.match(await save('[data-server-log]'), /\[client\] сбой интерфейса user=1/);
  assert.deepEqual(errors, ['сбой интерфейса']);
});
