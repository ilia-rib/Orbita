// Возможности 1.8.0 в настоящем Chromium.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import http from 'node:http';
import { makeApp, root } from './helpers.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* пропускаем */ }
const opts = { skip: chromium ? false : 'Playwright не установлен' };
const shots = process.env.ORBITA_SHOTS;
const PHONE = { viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true };

async function open(t, options) {
  const app = await makeApp(t, options); const browser = await chromium.launch({ env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' } }); t.after(() => browser.close());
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

/** Файл, который страница отдаёт на скачивание. Архив .xlsx без сжатия, поэтому разметку видно прямо в нём. */
const saved = async (page, act, name) => { const [d] = await Promise.all([page.waitForEvent('download'), act()]), file = await d.path(); if (shots) fs.copyFileSync(file, path.join(shots, name)); return { name: d.suggestedFilename(), text: fs.readFileSync(file, 'utf8') }; };

async function staff(t) {
  const env = await open(t), { ok, users } = env; await ok('PATCH', '/api/users/' + users.anna.id, { first_name: 'Анна', last_name: 'Смирнова', middle_name: 'Игоревна' }); await ok('PUT', `/api/users/${users.anna.id}/personal`, { position: 'Инженер' });
  const st = Object.fromEntries((await ok('GET', '/api/timesheet?month=2027-06')).statuses.map(s => [s.short, s])), year = new Date().getFullYear() + 1;
  const add = (who, short, from, to) => ok('POST', '/api/timesheet/entries', { user_ids: who.map(n => users[n].id), status_id: st[short].id, from: `${year}-${from}`, to: to && `${year}-${to}` });
  await add(['anna'], 'О', '02-01', '02-14'); await add(['anna'], 'О', '07-10', '07-23'); await add(['anna'], 'О', '11-01', '11-03'); await add(['boris'], 'О', '08-02', '08-29'); await add(['anna', 'boris'], 'Я', '03-01', '03-31'); return { ...env, st, year, add };
}
const nextYear = async (page) => { await page.click('[data-ts-view="year"]'); await page.click('[data-ts-shift="1"]'); await page.waitForSelector('.ts-seg'); };

test('№40: квартал и год, в том числе будущий', opts, async (t) => {
  const { login, admin, users, year, errors } = await staff(t); const page = await login(admin, { viewport: { width: 1440, height: 900 } }); await page.go('timesheet'); await page.waitForSelector('.timesheet');
  await nextYear(page); assert.equal((await page.textContent('[data-ts-title]')).trim(), `${year} год`); const row = page.locator('.timesheet tbody tr', { hasText: 'Анна' }); assert.equal(await row.locator('.ts-seg').count(), 4); assert.match(await row.locator('.ts-seg').first().getAttribute('title'), /Отпуск: 1 февр.*14 февр/s); assert.ok(await page.evaluate(() => { const s = document.querySelector('.timesheet-scroll'); return s.scrollWidth <= s.clientWidth + 1; })); await page.shot('40-year');
  // Нажатие на полосу года открывает месяц.
  const box = await row.locator('.ts-track').boundingBox(); await page.mouse.click(box.x + box.width * (7.5 / 12), box.y + 5); await page.waitForFunction(() => /Август/.test(document.querySelector('[data-ts-title]').textContent)); await page.click('[data-ts-view="quarter"]'); await page.waitForFunction(() => document.querySelectorAll('[data-ts-day-head]').length === 92); assert.equal((await page.textContent('[data-ts-title]')).trim(), `3 квартал ${year}`); await page.shot('40-quarter');
  assert.ok(await page.evaluate(() => { const s = document.querySelector('.timesheet-scroll'); return s.scrollWidth <= s.clientWidth + 1; })); await page.click('[data-ts-shift="-1"]'); await page.waitForFunction(() => /^2 квартал/.test(document.querySelector('[data-ts-title]').textContent)); await page.click('[data-ts-shift="-1"]'); await page.waitForFunction(() => document.querySelectorAll('[data-ts-entry]').length > 40);
  await row.locator(`[data-ts-date="${year}-02-02"]`).click(); await page.waitForSelector('.modal [data-ts-delete]'); await page.click('.modal [data-close-modal]'); await page.click('[data-ts-today]'); await page.waitForFunction(() => document.querySelectorAll('[data-ts-day-head]').length < 32);
  // Отпуск добавляется вместе с выходными.
  await page.click('[data-ts-view="year"]'); await page.click('[data-ts-shift="1"]'); await page.click('[data-ts-add]'); await pick(page, 'ts-users', [users.boris.id]); await page.selectOption('.modal [data-ts-status]', { label: 'О — Отпуск' }); await page.fill('[data-ts-from]', `${year}-12-06`); await page.fill('[data-ts-to]', `${year}-12-12`); await page.locator('[data-ts-to]').blur(); assert.match(await page.textContent('[data-ts-preview]'), /Календарных дней: 7 · 0 ч.*Выходные входят в отпуск/); await page.click('.modal [data-ts-save]'); assert.match(await done(page), /дней: 7/); assert.equal((await page.textContent('[data-ts-title]')).trim(), `${year} год`);
  const phone = await login(admin, PHONE); await phone.go('timesheet'); await phone.waitForSelector('.timesheet'); await nextYear(phone); assert.ok(await phone.fits()); await phone.shot('40-phone'); assert.deepEqual(errors, []);
});

test('№41: табель за период сохраняется в Excel и PDF', opts, async (t) => {
  const { login, admin, users, year, errors } = await staff(t); const page = await login(admin); await page.go('timesheet'); await page.waitForSelector('.timesheet'); const file = async (format, name, from, to) => { await page.click('[data-ts-file]'); await page.fill('.modal [data-ts-from]', from); await page.fill('.modal [data-ts-to]', to); await page.selectOption('[data-ts-format]', format); if (name === 'ts1.xlsx') { await page.locator(`[data-picker="ts-users"] summary`).click(); await page.locator(`[data-picker="ts-users"] [value="${users.boris.id}"]`).uncheck(); await page.locator(`[data-picker="ts-users"] summary`).click(); await page.shot('41-file'); } return saved(page, () => page.click('.modal [data-ts-save]'), name); };
  const x = await file('xlsx', 'ts1.xlsx', `${year}-02-01`, `${year}-03-31`); assert.equal(x.name, `Табель ${year}-02-01 — ${year}-03-31.xlsx`); assert.match(x.text, /Анна Смирнова/); assert.doesNotMatch(x.text, /Борис/); assert.equal((x.text.match(/>О<\/t>/g) || []).length, 14 + 2); // 14 дней, заголовок итога и обозначение
  assert.match(x.text, new RegExp(`Период: 01.02.${year} — 31.03.${year}`)); const p = await file('pdf', 'ts1.pdf', `${year}-01-01`, `${year}-12-31`); assert.match(p.name, /\.pdf$/); assert.ok(p.text.startsWith('%PDF-1.4') && p.text.includes('/MediaBox [0 0 842.25 595.50]')); assert.deepEqual(errors, []);
});

test('№41: график отпусков — таблица, календарь, файлы, руководители', opts, async (t) => {
  const { login, admin, users, year, ok, dept, errors } = await staff(t); for (const n of ['anna', 'boris']) await ok('POST', `/api/departments/${dept}/members`, { user_id: users[n].id }); const page = await login(admin, { viewport: { width: 1440, height: 900 } }); await page.go('timesheet'); await page.waitForSelector('.timesheet'); await page.click('[data-ts-vacations]'); await page.waitForSelector('[data-vacations] .vac-table'); await page.click('[data-vac-shift="1"]'); await page.waitForFunction((y) => document.querySelector('.vac-head h2')?.textContent.includes(y), String(year));
  const heads = await page.locator('.vac-table th').allTextContents(); assert.equal(heads.length, 3 + 3 * 2); assert.deepEqual(heads.slice(3, 7), ['Дата отпуска первая', 'Количество дней отпуска', 'Дата отпуска вторая', 'Количество дней отпуска']); const row = (id) => page.locator(`[data-vac-row="${id}"] td`).allTextContents();
  assert.deepEqual(await row(users.anna.id), ['Смирнова Анна Игоревна', 'Инженер', '31', `01.02.${year}`, '14', `10.07.${year}`, '14', `01.11.${year}`, '3']); assert.deepEqual(await row(users.boris.id), ['Борис Орлов', '—', '28', `02.08.${year}`, '28', '—', '—', '—', '—']);
  await page.selectOption('[data-ts-dept]', String(dept)); await page.click('[data-vac-heads]'); await pick(page, 'vac-heads', [users.boris.id]); await page.click('[data-vac-save]'); await done(page); await page.waitForFunction(() => /Руководители: Борис Орлов/.test(document.querySelector('.vac-head')?.textContent)); await page.shot('41-table');
  const x = await saved(page, () => page.click('[data-vac-file="xlsx"]'), 'vac-table.xlsx'); for (const s of [`График отпусков на ${year} год`, 'Руководители: Борис Орлов', 'Дата отпуска третья', 'Инженер']) assert.ok(x.text.includes(s), s); await page.waitForSelector('[data-vac-file="pdf"]:not([disabled])'); assert.ok((await saved(page, () => page.click('[data-vac-file="pdf"]'), 'vac-table.pdf')).text.startsWith('%PDF'));
  await page.click('[data-vac-mode="calendar"]'); await page.waitForSelector('.ts-seg'); assert.equal(await page.locator('.ts-seg').count(), 4); await page.shot('41-calendar'); assert.match((await saved(page, () => page.click('[data-vac-file="xlsx"]'), 'vac-cal.xlsx')).text, /Декабрь/); await saved(page, () => page.click('[data-vac-file="pdf"]'), 'vac-cal.pdf');
  await page.locator('.ts-seg').first().click(); await page.waitForSelector('[data-ts-entry]'); assert.deepEqual(errors, []);
});

test('№39: просмотр без права правки', opts, async (t) => {
  const { login, admin, users, year, errors } = await staff(t); const a = await login(admin); await a.go('timesheet'); await a.waitForSelector('.timesheet'); await a.click('[data-ts-settings]'); await a.check('[data-ts-view-all]'); assert.equal(await a.isVisible('[data-ts-viewers]'), false); await a.locator('[data-ts-view-all]').scrollIntoViewIfNeeded(); await a.shot('39-settings'); await a.click('.modal [data-ts-save]'); await done(a);
  const p = await login(users.boris.token); await p.go('dashboard'); await p.click('[data-side-link="timesheet"]'); await p.waitForSelector('.timesheet'); for (const s of ['add', 'remove', 'settings', 'log']) assert.equal(await p.locator(`[data-ts-${s}]`).count(), 0, s); await nextYear(p); await p.click(`[data-ts-month="${year}-02"]`); await p.waitForSelector('[data-ts-entry]'); await p.locator('[data-ts-date]:not([data-ts-entry])').first().click(); assert.equal(await p.locator('.modal').count(), 0);
  await p.click('[data-ts-entry]'); await p.waitForSelector('.modal'); assert.equal(await p.locator('.modal [data-ts-save], .modal [data-ts-delete]').count(), 0); assert.doesNotMatch(await p.textContent('.modal'), /24 часов/); await p.click('.modal [data-close-modal]'); await p.shot('39-view'); await p.click('[data-ts-vacations]'); await p.waitForSelector('.vac-table'); assert.equal(await p.locator('[data-vac-heads]').count(), 0); assert.deepEqual(errors, []);
});

test('№38: статьи вики открываются в одном окне', opts, async (t) => {
  const { login, admin, task, ok, errors } = await open(t); const wiki = async (headers) => { const s = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html; charset=utf-8', ...headers }); r.end(`<title>${q.url} ${q.headers.referer || 'без адреса'}</title>`); }); await new Promise(r => { s.listen(0, '127.0.0.1', r); }); t.after(() => s.close()); return `http://127.0.0.1:${s.address().port}`; };
  const id = await task({ title: 'Со ссылками' }), run = async (url) => {
    await ok('PUT', '/api/admin/wiki', { url }); const page = await login(admin), ctx = page.context(); await page.go('tasks'); await page.evaluate((x) => window.Orbita.openTask(x), id); await page.click('[data-tab="comments"]'); const link = (n) => page.locator('.comment-item .wiki-link').nth(n).click(); await page.waitForSelector('.comment-item .wiki-link');
    const [w] = await Promise.all([ctx.waitForEvent('page'), link(0)]); await w.waitForURL('**/a/1'); await link(1); await page.waitForTimeout(700); return { page, ctx, w, link };
  };
  await ok('POST', `/api/tasks/${id}/comments`, { body: 'вики:1 и вики:2' }); const { page, ctx, w, link } = await run(await wiki({})); assert.equal(ctx.pages().length, 2); assert.match(w.url(), /\/a\/2$/); assert.match(await w.title(), /без адреса/);
  // Окно находится и после обновления страницы «Орбиты», а закрытое открывается снова.
  await page.reload(); await page.waitForSelector('#content > *'); await page.evaluate((x) => window.Orbita.openTask(x), id); await page.click('[data-tab="comments"]'); await link(0); await w.waitForURL('**/a/1'); assert.equal(ctx.pages().length, 2); await w.close(); await Promise.all([ctx.waitForEvent('page'), link(1)]);
  // Вики, которая изолирует свои окна, остаётся доступной: статья открывается в новом.
  const strict = await run(await wiki({ 'cross-origin-opener-policy': 'same-origin' })); assert.equal(strict.ctx.pages().length, 3); assert.deepEqual(errors, []);
});
