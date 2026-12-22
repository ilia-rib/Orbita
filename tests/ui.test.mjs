// Проверки в настоящем Chromium. Playwright не входит в зависимости проекта: без него тесты пропускаются.
import test from 'node:test';
import assert from 'node:assert/strict';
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
  await page.addInitScript(tok => { if (location.protocol.startsWith('http')) localStorage.setItem('orbita_token', tok); }, app.admin);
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
  assert.match(r.ics, /DTSTART;VALUE=DATE:20261225/);
  await page.waitForSelector('[data-action="import-snapshot"]'); await pick('[data-action="import-snapshot"]');
  await page.waitForFunction(() => document.body.textContent.includes('Неотправленных изменений сохранено: 1'));
  assert.deepEqual(errors, []);
});
