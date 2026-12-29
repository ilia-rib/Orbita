// Возможности 1.4.0 в настоящем Chromium.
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

async function open(t, context = {}) {
  const app = await makeApp(t); // Без UTF-8 браузер на Linux теряет русские имена скачанных файлов.
  const browser = await chromium.launch({ env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' } }); t.after(() => browser.close());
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

test('ФИО: отображаемое имя подставляется и правится вручную', opts, async (t) => {
  const { login, admin, state, errors } = await open(t); const page = await login(admin); await page.go('admin');
  await page.click('[data-add-user]'); await page.fill('[data-u-username]', 'petrov'); await page.fill('[data-name="last_name"]', 'Петров'); await page.fill('[data-name="first_name"]', 'Иван'); await page.fill('[data-u-password]', 'password1');
  assert.equal(await page.inputValue('[data-name="display_name"]'), 'Иван Петров'); await page.shot('user-new');
  await page.fill('[data-name="display_name"]', 'Иван (склад)'); await page.fill('[data-name="first_name"]', 'Пётр'); assert.equal(await page.inputValue('[data-name="display_name"]'), 'Иван (склад)');
  await page.click('[data-u-save]'); await done(page); let u = (await state()).users.find(x => x.username === 'petrov'); assert.deepEqual([u.display_name, u.first_name, u.last_name], ['Иван (склад)', 'Пётр', 'Петров']);
  await page.locator(`[data-personal="${u.id}"]`).click(); await page.click('[data-pd-edit]'); await page.fill('[data-name="middle_name"]', 'Ильич'); await page.shot('personal-names'); await page.click('[data-pd-save]'); await done(page);
  const dl = page.waitForEvent('download'); await page.click('[data-pd-file]'); const text = fs.readFileSync(await (await dl).path(), 'utf8'); assert.match(text, /Фамилия: Петров\s+Имя: Пётр\s+Отчество: Ильич/);
  assert.deepEqual(errors, []);
});

test('Код проекта: администратор меняет, руководитель видит только для чтения', opts, async (t) => {
  const { login, admin, state, users, ok, project, errors } = await open(t); await ok('POST', '/api/tasks', { project_id: project.id, title: 'A' }); await ok('POST', `/api/projects/${project.id}/members`, { user_id: users.anna.id, role: 'manager' });
  const page = await login(admin); await page.go('projects?settings=' + project.id); await page.fill('[data-f="key"]', 'снаб'); await page.click('[data-main-save]'); await page.shot('project-key'); await page.click('[data-yes]'); await done(page);
  assert.equal((await state()).tasks[0].key, 'СНАБ-1'); assert.equal(await page.inputValue('[data-f="key"]'), 'СНАБ');
  const lead = await login(users.anna.token); await lead.go('projects?settings=' + project.id); assert.equal(await lead.locator('[data-f="key"]').count(), 0); await lead.fill('[data-f="name"]', 'Снабжение'); await lead.click('[data-main-save]'); await done(lead); assert.equal((await state()).projects[0].name, 'Снабжение');
  assert.deepEqual(errors, []);
});

const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
async function plan({ ok, project, users }) {
  const p2 = (await ok('POST', '/api/projects', { department_id: project.department_id, key: 'СТРОЙКА', name: 'Стройка', color: '#0d9488' })).id;
  const mk = async (project_id, title, from, to, extra = {}) => (await ok('POST', '/api/tasks', { project_id, title, start_date: from === null ? null : day(from), due_date: to === null ? null : day(to), ...extra })).id;
  const ids = { a: await mk(project.id, 'Проект фундамента', -4, 2, { assignee_ids: [users.anna.id] }), b: await mk(p2, 'Заливка', 4, 8), c: await mk(p2, 'Стены', 6, 12), sub: await mk(p2, 'Опалубка', 4, 5), none: await mk(p2, 'Без сроков', null, null) };
  return { p2, ids };
}

test('Связи в карточке: добавить, увидеть с другой стороны, открыть, удалить; черновик не теряется', opts, async (t) => {
  const app = await open(t); const { login, admin, state, errors } = app; const { ids } = await plan(app);
  const page = await login(admin); await page.go('tasks'); await page.evaluate(id => window.Orbita.openTask(id), ids.b); await page.waitForSelector('.drawer');
  await page.fill('.drawer [data-fkey="description"]', 'черновик'); await page.click('[data-tab="links"]');
  await page.selectOption('[data-link-kind]', 'depends_on'); await page.fill('[data-link-search]', 'фундамент'); await page.click(`[data-link-add="${ids.a}"]`); await done(page);
  await page.selectOption('[data-link-kind]', 'parent_of'); await page.fill('[data-link-search]', 'опалубка'); await page.click(`[data-link-add="${ids.sub}"]`); await done(page);
  assert.equal((await state()).task_links.length, 1); await page.shot('links'); await page.click('[data-tab="details"]'); assert.equal(await page.inputValue('.drawer [data-fkey="description"]'), 'черновик'); await page.click('[data-role="save-task"]'); await done(page);
  await page.click('[data-tab="history"]'); await page.waitForFunction(() => /добавил\(а\) связь: зависит от WORK-1 · Проект фундамента/.test(document.querySelector('.drawer').textContent));
  await page.click('[data-tab="links"]'); await page.click(`[data-link-open="${ids.a}"]`); const top = page.locator('.drawer').last(); await top.locator('[data-tab="links"]').click(); assert.match(await top.textContent(), /Обязательна для/);
  await top.locator(`[data-link-del="${ids.b}"]`).click(); await done(page); assert.equal((await state()).task_links.length, 0); await top.locator('[data-role="close-drawer"]').click(); await page.waitForFunction(() => document.querySelectorAll('.drawer').length === 1); assert.equal(await page.locator(`[data-link-open="${ids.a}"]`).count(), 0);
  const phone = await login(admin, PHONE); await phone.go('tasks'); await phone.evaluate(id => window.Orbita.openTask(id, { tab: 'links' }), ids.b); await phone.waitForSelector('[data-link-search]'); assert.ok(await phone.evaluate(() => document.querySelector('.drawer').scrollWidth <= innerWidth)); await phone.shot('phone-links');
  assert.deepEqual(errors, []);
});

test('Гант: несколько проектов, стрелки зависимостей, запоминание выбора и файл Excel', opts, async (t) => {
  const app = await open(t); const { login, admin, state, ok, project, errors } = app; const { p2, ids } = await plan(app);
  for (const [id, type, task_id] of [[ids.b, 'depends_on', ids.a], [ids.c, 'depends_on', ids.b], [ids.sub, 'subtask_of', ids.b]]) await ok('POST', `/api/tasks/${id}/links`, { type, task_id });
  const page = await login(admin); await page.go('gantt?project=' + project.id); assert.equal(await page.locator('.gantt-bar').count(), 1);
  await page.locator('[data-picker="gantt-projects"] summary').click(); await page.locator(`[data-picker-value][value="${p2}"]`).check(); assert.equal(await page.locator('.gantt-bar').count(), 4); await page.shot('gantt-picker');
  assert.ok(await page.locator('[data-picker="gantt-projects"]').evaluate(e => e.open), 'список остаётся открытым'); await page.locator('[data-picker="gantt-projects"] summary').click();
  assert.equal(await page.locator('.gantt-group').count(), 2); assert.equal(await page.locator('.gantt-arrows > path').count(), 2);
  // Концы стрелок совпадают с краями полос; «Стены» начинаются раньше конца «Заливки» — стрелка красная.
  const gap = await page.evaluate(([from, to]) => { const p = document.querySelector(`[data-dep="${from}-${to}"]`), svg = p.ownerSVGElement.getBoundingClientRect(), s = p.getPointAtLength(0), e = p.getPointAtLength(p.getTotalLength()), a = document.querySelector(`[data-bar-id="${to}"]`).getBoundingClientRect(), b = document.querySelector(`[data-bar-id="${from}"]`).getBoundingClientRect(); return [svg.left + s.x - a.right, svg.top + s.y - (a.top + a.height / 2), svg.left + e.x - b.left, svg.top + e.y - (b.top + b.height / 2)]; }, [ids.b, ids.a]);
  assert.ok(gap.every(x => Math.abs(x) <= 4), String(gap)); assert.equal(await page.getAttribute(`[data-dep="${ids.c}-${ids.b}"]`, 'class'), 'late');
  const order = await page.locator('[data-gantt-row]').evaluateAll(r => r.map(x => Number(x.dataset.ganttRow))); assert.deepEqual(order, [ids.a, ids.b, ids.sub, ids.c], 'подзадача сразу под родителем'); await page.shot('gantt');
  const bar = await page.locator(`[data-bar-id="${ids.c}"]`).boundingBox(); await page.mouse.move(bar.x + 60, bar.y + 10); await page.mouse.down(); await page.mouse.move(bar.x + 60 + 34 * 3, bar.y + 10, { steps: 4 }); await page.mouse.up(); await done(page);
  assert.equal((await state()).tasks.find(x => x.id === ids.c).start_date, day(9)); assert.equal(await page.getAttribute(`[data-dep="${ids.c}-${ids.b}"]`, 'class'), '');
  const dl = page.waitForEvent('download'); await page.click('[data-action="gantt-excel"]'); const file = await dl; assert.match(file.suggestedFilename(), /^Диаграмма Ганта — проектов 2 — .*\.xlsx$/); const bytes = fs.readFileSync(await file.path()); assert.equal(bytes.subarray(0, 2).toString(), 'PK'); if (shots) fs.writeFileSync(path.join(shots, 'gantt.xlsx'), bytes);
  const xml = bytes.toString('utf8'); for (const x of ['Проект фундамента', 'Стройка', 'Без сроков', 'Анна Смирнова', 'WORK-1']) assert.ok(xml.includes(x), x);
  await done(page); await page.goto('about:blank'); await page.go('gantt'); assert.equal(await page.locator('.gantt-bar').count(), 4, 'выбор запомнился');
  await page.locator('[data-picker="gantt-projects"] summary').click(); for (const id of [project.id, p2]) await page.locator(`[data-picker-value][value="${id}"]`).uncheck(); assert.match(await page.textContent('[data-role="gantt-chart"]'), /Проекты не выбраны/); await page.click('[data-action="gantt-all"]'); assert.equal(await page.locator('.gantt-bar').count(), 4);
  const phone = await login(admin, PHONE); await phone.go(`gantt?project=${project.id},${p2}`); await phone.shot('phone-gantt'); assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(errors, []);
});

test('Автономная сборка: связи видны, Гант и Excel работают без сервера', opts, async (t) => {
  const app = await open(t); const { browser, ok, project, errors } = app; const { p2, ids } = await plan(app); await ok('POST', `/api/tasks/${ids.b}/links`, { type: 'depends_on', task_id: ids.a });
  const snap = await ok('GET', '/api/usb/export?device=x'); const off = await (await browser.newContext(PHONE)).newPage(); off.on('pageerror', e => errors.push(e.message));
  await off.addInitScript(() => {}); await off.goto(pathToFileURL(path.join(root, 'dist/Orbita-Android.html')).href); await off.evaluate(s => { window.Orbita.offline.importSnapshot(s); }, snap); await off.reload(); await off.waitForSelector('#content > *');
  await off.evaluate(q => { location.hash = '#/gantt?project=' + q; }, `${project.id},${p2}`); await off.waitForSelector('.gantt-arrows > path'); const dl = off.waitForEvent('download'); await off.click('[data-action="gantt-excel"]'); assert.match((await dl).suggestedFilename(), /\.xlsx$/);
  await off.evaluate(id => window.Orbita.openTask(id, { tab: 'links' }), ids.b); await off.waitForSelector('[data-link-open]'); assert.equal(await off.locator('[data-link-search], [data-link-del]').count(), 0); assert.match(await off.textContent('.drawer'), /WORK-1/);
  assert.deepEqual(errors, []);
});
