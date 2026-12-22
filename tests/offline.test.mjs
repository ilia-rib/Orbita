import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { startServer } from '../server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function makeStorage() {
  const m = new Map();
  return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => { m.set(k, String(v)); }, removeItem: k => m.delete(k), clear: () => m.clear(), _map: m };
}

test('Android offline engine: импорт снимка, локальные правки, экспорт и обратный импорт', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbita-offline-'));
  const srv = await startServer({ port: 0, host: '127.0.0.1', dataDir: dir });
  t.after(async () => { try { await srv.close(); } catch { /* ignore */ } });
  const call = async (token, method, p, body) => {
    const r = await fetch(srv.localUrl + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const data = await r.json(); if (!r.ok) throw new Error(`${method} ${p}: ${data.error}`); return data;
  };
  let r = await call(null, 'POST', '/api/setup', { username: 'admin', display_name: 'Админ', password: 'admin12345' });
  const admin = r.token; const st = r.state; const project = st.projects[0]; const statuses = st.statuses; const todo = statuses.find(s => s.category === 'todo'); const work = statuses.find(s => s.name === 'В работе'); const done = statuses.find(s => s.category === 'done');
  r = await call(admin, 'POST', '/api/tasks', { project_id: project.id, title: 'Исходная задача', status_id: todo.id, priority: 'normal', due_date: '2027-01-20' }); const taskId = r.id;
  r = await call(admin, 'PATCH', `/api/tasks/${taskId}`, { assignee_id: 1 }); assert.equal(r.status ?? 200, 200);
  r = await call(admin, 'POST', '/api/notes', { title: 'Заметка с ПК', body: 'Исходный текст', color: '#fff7d6', pinned: false, event_at: '2027-01-15' }); const noteId = r.id;
  r = await call(admin, 'POST', '/api/events', { title: 'Событие с ПК', start_at: '2027-01-16T09:00:00.000Z', end_at: '2027-01-16T10:00:00.000Z', all_day: false, color: '#0d9488' }); const eventId = r.id;
  const snap = await call(admin, 'GET', '/api/usb/export?device=android-test');
  assert.equal(snap.kind, 'snapshot');

  const storage = makeStorage();
  async function loadOffline() {
    const context = {
      window: null, console, setTimeout, clearTimeout, setInterval, clearInterval, URL, URLSearchParams, TextEncoder, TextDecoder, Blob, atob, btoa,
      crypto: globalThis.crypto, AbortController, structuredClone,
      localStorage: storage, document: { addEventListener() {}, getElementById() { return null; }, querySelector() { return null; }, querySelectorAll() { return []; }, body: { classList: { add() {}, remove() {} } } },
    };
    context.window = context; context.globalThis = context;
    const ctx = vm.createContext(context);
    for (const file of ['public/js/icons.js', 'public/js/core.js', 'public/js/offline.js']) vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), ctx, { filename: file });
    return ctx;
  }
  let ctx = await loadOffline(); let OB = ctx.Orbita;
  OB.offline.init();
  assert.equal(OB.offline.getInfo().loaded, false, 'до импорта локальных данных нет');
  const imported = OB.offline.importSnapshot(snap);
  OB.state = compiledState();
  function compiledState() { return OB.offline.getState(); }
  assert.equal(OB.state.me.username, 'admin');
  assert.equal(OB.state.tasks.find(t => t.id === taskId).title, 'Исходная задача');
  assert.equal(OB.offline.pendingCount(), 0);

  // Редактируем существующую задачу, создаём новую задачу/заметку/событие.
  await OB.offline.request('PATCH', `/api/tasks/${taskId}`, { title: 'Исходная задача (Android)', spent_minutes: 150, status_id: done.id, due_date: '2027-01-25' });
  const created = await OB.offline.request('POST', '/api/tasks', { project_id: project.id, title: 'Новая задача с Android', status_id: work.id, priority: 'high', assignee_id: 1, due_date: '2027-01-22', estimate_minutes: 240 });
  assert.ok(created.id < 0); assert.equal(created.key, 'WORK-2');
  const newNote = await OB.offline.request('POST', '/api/notes', { title: 'Заметка с Android', body: 'Текст заметки', color: '#dcfce7', pinned: true, event_at: '2027-01-18' });
  const newEvent = await OB.offline.request('POST', '/api/events', { title: 'Событие с Android', start_at: '2027-01-19T11:00:00.000Z', end_at: null, all_day: false, color: '#ea580c' });
  await OB.offline.request('PATCH', `/api/notes/${noteId}`, { title: 'Заметка с ПК', body: 'Обновлено на Android', pinned: true });
  await OB.offline.request('PATCH', `/api/tasks/${taskId}`, { status_id: done.id });
  const pkg = OB.offline.exportChanges();
  assert.equal(pkg.kind, 'changes'); assert.equal(pkg.userId, 1);
  assert.equal(pkg.changes.tasks.length, 2, 'одна изменённая + одна новая задача');
  assert.equal(pkg.changes.notes.length, 2, 'одна новая + одна изменённая заметка');
  assert.equal(pkg.changes.events.length, 1);

  // Отправляем на сервер (как это делает Windows-версия).
  const result = await call(admin, 'POST', '/api/usb/sync', pkg);
  assert.equal(result.result.conflicts.length, 0, JSON.stringify(result.result.conflicts));
  assert.equal(result.result.errors.length, 0, JSON.stringify(result.result.errors));
  assert.ok(result.result.mappings[pkg.changes.tasks.find(t => t.client_id).client_id]);
  assert.equal(result.data.tasks.find(t => t.id === taskId).spent_minutes, 150);
  assert.equal(result.data.tasks.find(t => t.id === taskId).title, 'Исходная задача (Android)');
  const serverNew = result.data.tasks.find(t => t.title === 'Новая задача с Android'); assert.ok(serverNew && serverNew.id > 0);
  assert.ok(result.data.notes.some(n => n.title === 'Заметка с Android'));
  assert.ok(result.data.events.some(e => e.title === 'Событие с Android'));

  // Импортируем ответ на «телефоне» — локальные изменения должны стать чистыми.
  const imported2 = OB.offline.importSnapshot(result);
  OB.state = OB.offline.getState(); OB.state = OB.offline.getState();
  assert.equal(OB.offline.pendingCount(), 0, 'после импорта ответа неотправленных изменений нет');
  assert.ok(OB.state.tasks.some(t => t.title === 'Новая задача с Android' && t.id === serverNew.id));
  assert.ok(OB.state.notes.some(n => n.title === 'Заметка с Android' && n.id > 0));
  assert.ok(OB.state.events.some(e => e.title === 'Событие с Android' && e.id > 0));
  assert.equal(OB.state.tasks.find(t => t.id === taskId).auto_elapsed_minutes != null, true, 'сервер вернул авторасчёт времени');
  assert.equal(imported2.result.created, 3);

  // Повторная загрузка страницы: движок восстанавливает состояние из localStorage.
  ctx = await loadOffline(); OB = ctx.Orbita; assert.equal(OB.offline.init(), true);
  assert.ok(OB.offline.getState().tasks.some(t => t.title === 'Новая задача с Android'));

  // Локальное удаление новой задачи не должно попасть в пакет как серверное удаление.
  const localTask = await OB.offline.request('POST', '/api/tasks', { project_id: project.id, title: 'Удалить локально', status_id: todo.id });
  assert.equal(OB.offline.pendingCount(), 1);
  await OB.offline.request('DELETE', `/api/tasks/${localTask.id}`, {});
  assert.equal(OB.offline.pendingCount(), 0);

  // Автономная сборка не должна содержать внешних скриптов, стилей и сетевых вызовов.
  const html = fs.readFileSync(path.join(root, 'dist', 'Orbita-Android.html'), 'utf8');
  assert.ok(!/<script[^>]+src=/.test(html), 'нет внешних скриптов');
  assert.ok(!/<link[^>]+stylesheet/.test(html), 'нет внешних стилей');
  assert.ok(html.includes('orbita-mode') || html.includes('offline'));
  assert.ok(!/fetch\s*\(\s*['"]https?:\/\//.test(html), 'нет fetch на внешние адреса');
});
