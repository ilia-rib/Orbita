import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function makeContext(withBridge = true) {
  const store = new Map(); const calls = []; const toasts = []; let granted = false;
  const bridge = {
    hasCalendarPermission: () => granted,
    requestCalendarPermission() { setTimeout(() => { granted = true; context.window.OrbitaNativeEvents.onCalendarPermission(true); }, 0); },
    getCalendars() { return JSON.stringify({ calendars: [{ id: '7', displayName: 'Локальный календарь', accountName: 'local', color: 0, primary: false }, { id: '9', displayName: 'Рабочий', accountName: 'work', color: 0, primary: true }] }); },
    addEvent(calendarId, title, description, location, startMs, endMs, allDay) { calls.push({ method: 'addEvent', calendarId, title, description, location, startMs, endMs, allDay }); return JSON.stringify({ ok: true, id: calls.length }); },
    saveFile(filename, mime, base64) { calls.push({ method: 'saveFile', filename, mime, base64 }); return JSON.stringify({ ok: true, name: filename }); },
  };
  class FakeFileReader { readAsDataURL(blob) { blob.arrayBuffer().then(buf => { this.result = `data:${blob.type};base64,${Buffer.from(buf).toString('base64')}`; this.onload(); }); } }
  class FakeBlob { constructor(parts, opts) { this._parts = parts; this.type = (opts || {}).type || ''; } async arrayBuffer() { return Buffer.from(this._parts.join('')); } }
  const context = {
    window: null, console, setTimeout, clearTimeout, FileReader: FakeFileReader, Blob: FakeBlob,
    localStorage: { getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => store.set(k, String(v)) },
  };
  context.window = context; context.globalThis = context;
  const OB = {
    today: () => '2026-12-21',
    project: () => ({ name: 'Портал' }), status: () => ({ name: 'В работе' }), user: () => ({ display_name: 'Иван Петров' }), assigneeNames: () => 'Иван Петров',
    toast: (m, t) => toasts.push({ m, t }),
  };
  context.Orbita = OB; if (withBridge) context.OrbitaNative = bridge;
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, 'public/js/native.js'), 'utf8'), context, { filename: 'native.js' });
  return { context, OB, bridge, calls, toasts, store };
}

test('Нативный Android-мост: выбор календаря, прямая запись задач/событий и сохранение файлов', async () => {
  const { OB, calls, store, toasts } = makeContext(true);
  assert.equal(OB.native.available, true);
  assert.equal(OB.native.hasPermission(), false);
  const calendars = await OB.native.getCalendars();
  assert.equal(calendars.length, 2);
  assert.equal(OB.native.hasPermission(), true, 'после запроса разрешение получено');
  const task = { id: 1, key: 'WORK-1', title: 'Подготовить отчёт', project_id: 3, status_id: 2, assignee_id: 4, description: 'Проверить цифры', due_date: '2026-12-24', start_date: '2026-12-22' };
  await OB.native.addTask('9', task);
  let call = calls.at(-1);
  assert.equal(call.method, 'addEvent'); assert.equal(call.calendarId, '9'); assert.equal(call.allDay, true);
  assert.equal(call.title, 'WORK-1: Подготовить отчёт');
  assert.equal(call.startMs, Date.UTC(2026, 11, 24)); assert.equal(call.endMs, Date.UTC(2026, 11, 25));
  assert.match(call.description, /Портал/); assert.match(call.description, /Иван Петров/); assert.equal(call.location, 'Портал');

  // Событие на весь день: DTEND — следующий день (exclusive), как требует CalendarContract.
  await OB.native.addEventObj('9', { title: 'Обучение', description: '', location: 'Офис', all_day: true, start_at: '2026-12-25', end_at: null });
  call = calls.at(-1); assert.equal(call.allDay, true); assert.equal(call.startMs, Date.UTC(2026, 11, 25)); assert.equal(call.endMs, Date.UTC(2026, 11, 26));
  // Временное событие
  await OB.native.addEventObj('9', { title: 'Совещание', description: 'Планёрка', location: 'Переговорная', all_day: false, start_at: '2026-12-21T09:00:00.000Z', end_at: '2026-12-21T09:45:00.000Z' });
  call = calls.at(-1); assert.equal(call.allDay, false); assert.equal(call.startMs, Date.parse('2026-12-21T09:00:00.000Z')); assert.equal(call.endMs, Date.parse('2026-12-21T09:45:00.000Z'));

  // Выбор календаря: по умолчанию primary, запоминаем выбор.
  const chosen = await OB.native.addWithPicker('task', task); assert.equal(chosen.id, '9'); assert.equal(store.get('orbita_calendar_id'), '9');
  store.set('orbita_calendar_id', '7'); const chosen2 = await OB.native.addWithPicker('event', { title: 'Встреча', all_day: true, start_at: '2026-12-28', end_at: null }); assert.equal(chosen2.id, '7');
  assert.equal(calls.at(-1).calendarId, '7');

  // Сохранение blob через MediaStore-мост (base64 без префикса data URL).
  await OB.native.saveBlob('orbita-from-android.json', new Blob(['{"ok":true}'], { type: 'application/json' }));
  call = calls.at(-1); assert.equal(call.method, 'saveFile'); assert.equal(call.filename, 'orbita-from-android.json'); assert.equal(call.mime, 'application/json'); assert.equal(Buffer.from(call.base64, 'base64').toString(), '{"ok":true}');
  assert.ok(toasts.some(t => /сохранён/i.test(t.m)));
});

test('В обычном браузере нативный мост отсутствует и не включается', async () => {
  const { OB } = makeContext(false);
  assert.equal(OB.native.available, false);
  await assert.rejects(() => OB.native.ensurePermission(), /только в Android-приложении/);
});
