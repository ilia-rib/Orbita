import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../server.mjs';

async function makeApp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbita-test-'));
  const srv = await startServer({ port: 0, host: '127.0.0.1', dataDir: dir });
  const call = async (token, method, p, body, headers = {}) => {
    const res = await fetch(srv.localUrl + p, {
      method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const ct = res.headers.get('content-type') || '';
    const data = ct.includes('application/json') ? await res.json() : await res.arrayBuffer();
    return { status: res.status, data, headers: res.headers };
  };
  return { srv, call, dir };
}

test('Орбита: полный сценарий API, права, автозатраты и USB-синхронизация', async (t) => {
  const { srv, call } = await makeApp();
  t.after(async () => { await srv.close(); });

  // Первичная настройка
  let r = await call(null, 'GET', '/api/public');
  assert.equal(r.status, 200);
  assert.equal(r.data.setupRequired, true);
  r = await call(null, 'POST', '/api/setup', { username: 'admin', display_name: 'Администратор', password: 'admin12345' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  let adminToken = r.data.token;
  assert.equal(r.data.state.me.role, 'admin');
  assert.equal(r.data.state.projects.length, 1);
  const firstProject = r.data.state.projects[0];

  // Создание пользователей
  r = await call(adminToken, 'POST', '/api/users', { username: 'ivan', display_name: 'Иван Петров', password: 'ivan12345', role: 'member', color: '#2563eb' });
  assert.equal(r.status, 200);
  const ivanId = r.data.id;
  r = await call(adminToken, 'POST', '/api/users', { username: 'lead', display_name: 'Анна Руководитель', password: 'lead12345', role: 'manager' });
  assert.equal(r.status, 200);
  const leadId = r.data.id;
  r = await call(adminToken, 'POST', '/api/users', { username: 'bad', password: '123' });
  assert.equal(r.status, 400);
  r = await call(adminToken, 'POST', '/api/users', { username: 'ivan', display_name: 'Дубль', password: 'ivan12345' });
  assert.equal(r.status, 409);

  // Вход обычного пользователя
  r = await call(null, 'POST', '/api/auth/login', { username: 'ivan', password: 'ivan12345' });
  assert.equal(r.status, 200);
  let ivanToken = r.data.token;
  r = await call(null, 'POST', '/api/auth/login', { username: 'ivan', password: 'wrongpass' });
  assert.equal(r.status, 401);
  r = await call(adminToken, 'POST', `/api/projects/${firstProject.id}/members`, { user_id: ivanId, role: 'member' });
  assert.equal(r.status, 200);

  // Доступ к проекту и назначение
  r = await call(adminToken, 'POST', '/api/projects', { department_id: firstProject.department_id, key: 'DEV', name: 'Разработка', color: '#0d9488' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const projectId = r.data.id;
  r = await call(adminToken, 'GET', '/api/state');
  assert.equal(r.data.projects.length, 2);
  r = await call(ivanToken, 'GET', '/api/state');
  assert.equal(r.data.projects.length, 1, 'обычный пользователь не видит чужие проекты');
  // С 1.6.0 сотрудник создаёт проекты, но только в своём отделе.
  const alien = await call(adminToken, 'POST', '/api/departments', { name: 'Чужой отдел' });
  assert.equal(alien.status, 200, JSON.stringify(alien.data));
  r = await call(ivanToken, 'POST', '/api/projects', { department_id: alien.data.id, key: 'NOPE', name: 'Нельзя' });
  assert.equal(r.status, 403);

  // Участники проекта
  r = await call(adminToken, 'POST', `/api/projects/${projectId}/members`, { user_id: ivanId, role: 'member' });
  assert.equal(r.status, 200);
  r = await call(adminToken, 'POST', `/api/projects/${projectId}/members`, { user_id: leadId, role: 'manager' });
  assert.equal(r.status, 200);
  r = await call(ivanToken, 'GET', '/api/state');
  const project = r.data.projects.find(p => p.id === projectId);
  const statuses = r.data.statuses.filter(s => s.project_id === projectId);
  assert.equal(statuses.length, 4);
  const todo = statuses.find(s => s.category === 'todo');
  const done = statuses.find(s => s.category === 'done');
  const work = statuses.find(s => s.category === 'in_progress');

  // Гибкие поля
  r = await call(adminToken, 'POST', '/api/fields', { project_id: projectId, label: 'Сложность', type: 'select', options: ['Низкая', 'Средняя', 'Высокая'], is_required: false, show_on_card: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const customKey = r.data.key;
  const customFieldId = r.data.id;
  r = await call(ivanToken, 'POST', '/api/fields', { project_id: projectId, label: 'Нельзя', type: 'text' });
  assert.equal(r.status, 403);
  r = await call(adminToken, 'PATCH', `/api/fields/${customFieldId}`, { label: 'Сложность задачи', options: ['Низкая', 'Средняя', 'Высокая', 'Критическая'] });
  assert.equal(r.status, 200);

  // Создание задачи с кастомным полем
  r = await call(ivanToken, 'POST', '/api/tasks', { project_id: projectId, title: 'Настроить резервное копирование', control_ids: [1, ivanId], status_id: todo.id, priority: 'high', description: 'Проверить восстановление из копии', due_date: '2027-01-15', estimate_minutes: 480, custom: { [customKey]: 'Средняя' }, tags: ['инфраструктура', 'важно'] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const taskId = r.data.id;
  assert.equal(r.data.key, 'DEV-1');
  r = await call(ivanToken, 'POST', '/api/tasks', { project_id: projectId, title: 'Неверное значение поля', custom: { [customKey]: 'Нет такого' } });
  assert.equal(r.status, 400);

  // Назначение и завершение: автоматический расчёт времени
  r = await call(adminToken, 'PATCH', `/api/tasks/${taskId}`, { assignee_id: ivanId });
  assert.equal(r.status, 200);
  r = await call(adminToken, 'GET', '/api/state');
  let task = r.data.tasks.find(t => t.id === taskId);
  assert.equal(task.assignee_id, ivanId);
  assert.ok(task.assigned_at);
  assert.ok(Array.isArray(task.tags), 'теги остаются массивом после PATCH');
  assert.deepEqual(task.tags, ['инфраструктура', 'важно']);
  // Искусственно сдвигаем время назначения на 95 минут назад для проверки автозатрат
  srv.db.run("UPDATE tasks SET assigned_at=? WHERE id=?", new Date(Date.now() - 95 * 60000).toISOString(), taskId);
  r = await call(adminToken, 'PATCH', `/api/tasks/${taskId}`, { status_id: done.id });
  assert.equal(r.status, 200);
  r = await call(adminToken, 'GET', '/api/state');
  task = r.data.tasks.find(t => t.id === taskId);
  assert.ok(task.completed_at);
  assert.ok(task.actual_date);
  assert.ok(task.auto_elapsed_minutes >= 94 && task.auto_elapsed_minutes <= 96, `auto_elapsed=${task.auto_elapsed_minutes}`);
  const history = r.data.history.filter(h => h.task_id === taskId);
  assert.ok(history.some(h => h.field === 'status_id'));
  assert.ok(history.some(h => h.field === 'assignee_id'));

  // Возврат в работу очищает завершение, но сохраняет ручные поля
  r = await call(adminToken, 'PATCH', `/api/tasks/${taskId}`, { status_id: work.id, spent_minutes: 75 });
  r = await call(adminToken, 'GET', '/api/state');
  task = r.data.tasks.find(t => t.id === taskId);
  assert.equal(task.completed_at, null);
  assert.equal(task.auto_elapsed_minutes, null);
  assert.equal(task.spent_minutes, 75);

  // Комментарии
  r = await call(ivanToken, 'POST', `/api/tasks/${taskId}/comments`, { body: 'Резервная копия проверена' });
  assert.equal(r.status, 200);
  r = await call(ivanToken, 'GET', '/api/state');
  assert.equal(r.data.comments.filter(c => c.task_id === taskId).length, 1);

  // WIP-лимит и статусы: удаление используемого статуса запрещено
  r = await call(adminToken, 'PATCH', `/api/statuses/${work.id}`, { wip_limit: 3, name: 'В работе' });
  assert.equal(r.status, 200);
  r = await call(adminToken, 'DELETE', `/api/statuses/${work.id}`);
  assert.equal(r.status, 409);
  r = await call(adminToken, 'POST', `/api/statuses`, { project_id: projectId, name: 'Заблокировано', category: 'todo', color: '#dc2626' });
  const blockedId = r.data.id;
  assert.equal(r.status, 200);
  r = await call(adminToken, 'DELETE', `/api/statuses/${blockedId}`);
  assert.equal(r.status, 200);

  // Доски
  r = await call(adminToken, 'POST', '/api/boards', { project_id: projectId, name: 'Спринтовая доска', swimlane: 'priority', filters: { assignee_id: ivanId }, card_fields: [customKey] });
  assert.equal(r.status, 200);
  const boardId = r.data.id;
  r = await call(adminToken, 'PATCH', `/api/boards/${boardId}`, { name: 'Борд разработки' });
  assert.equal(r.status, 200);
  r = await call(ivanToken, 'POST', '/api/boards', { project_id: projectId, name: 'Нельзя' });
  assert.equal(r.status, 403);

  // Панели и отчёты
  r = await call(ivanToken, 'POST', '/api/dashboards', { name: 'Моя панель', widgets: [{ id: 'w1', type: 'kpi', title: 'KPI', span: 12, config: {} }, { id: 'w2', type: 'my_tasks', title: 'Задачи', span: 6, config: { limit: 5 } }] });
  assert.equal(r.status, 200);
  const dashId = r.data.id;
  r = await call(ivanToken, 'PATCH', `/api/dashboards/${dashId}`, { name: 'Панель разработчика', widgets: [{ id: 'w1', type: 'workload_chart', title: 'Загрузка', span: 12, config: {} }] });
  assert.equal(r.status, 200);
  r = await call(ivanToken, 'PATCH', `/api/dashboards/${dashId}`, { shared: true });
  assert.equal(r.status, 403);
  r = await call(ivanToken, 'POST', '/api/reports', { name: 'По исполнителям', config: { group_by: 'assignee', chart: 'bar', project_id: projectId } });
  assert.equal(r.status, 200);
  const reportId = r.data.id;
  r = await call(ivanToken, 'PATCH', `/api/reports/${reportId}`, { config: { group_by: 'status', chart: 'doughnut', project_id: projectId } });
  assert.equal(r.status, 200);

  // Заметки и события
  r = await call(ivanToken, 'POST', '/api/notes', { title: 'Пароли от стенда', body: 'Хранить в сейфе', color: '#dbeafe', pinned: true, event_at: '2027-01-10' });
  assert.equal(r.status, 200);
  const localNoteId = r.data.id;
  r = await call(ivanToken, 'POST', '/api/events', { title: 'Планёрка', start_at: '2027-01-11T09:00:00.000Z', end_at: '2027-01-11T09:30:00.000Z', location: 'Переговорная', color: '#0d9488' });
  assert.equal(r.status, 200);

  // Админский режим бога: показатели, аудит, имперсонация, резервная копия
  r = await call(adminToken, 'GET', '/api/admin/system');
  assert.equal(r.status, 200);
  assert.ok(r.data.counts.tasks >= 1);
  assert.ok(r.data.interfaces);
  r = await call(ivanToken, 'GET', '/api/admin/system');
  assert.equal(r.status, 403);
  r = await call(adminToken, 'GET', '/api/admin/audit');
  assert.equal(r.status, 200);
  assert.ok(r.data.entries.some(e => e.action === 'task_create'));
  r = await call(adminToken, 'POST', '/api/admin/impersonate', { user_id: ivanId });
  assert.equal(r.status, 200);
  assert.equal(r.data.state.me.id, ivanId);
  assert.equal(r.data.state.me.impersonated_by, 1);
  const godToken = r.data.token;
  r = await call(godToken, 'POST', '/api/users', { username: 'x', display_name: 'X', password: 'password1' });
  assert.equal(r.status, 403, 'в режиме бога права по-прежнему ограничены ролью пользователя');
  r = await call(adminToken, 'GET', '/api/admin/backup');
  assert.equal(r.status, 200);
  assert.ok(r.data.byteLength > 4096);
  assert.ok(Buffer.from(r.data).subarray(0, 15).toString() === 'SQLite format 3');

  // USB: экспорт сервера -> Android-реплика -> пакет изменений -> импорт сервера
  r = await call(ivanToken, 'GET', '/api/usb/export?device=pixel-test');
  assert.equal(r.status, 200);
  const snap = r.data;
  assert.equal(snap.format, 'orbita-usb-sync');
  assert.equal(snap.kind, 'snapshot');
  assert.equal(snap.userId, ivanId);
  const androidTask = snap.data.tasks.find(t => t.id === taskId);
  const androidNote = snap.data.notes.find(n => n.id === localNoteId);
  assert.ok(androidTask && androidNote);
  assert.ok(!('password_hash' in snap.data.users[0]));
  const changesPackage = {
    format: 'orbita-usb-sync', version: 1, kind: 'changes', userId: ivanId, username: 'ivan', deviceId: 'pixel-test', generatedAt: new Date().toISOString(),
    changes: {
      tasks: [
        { id: taskId, base: { title: androidTask.title, spent_minutes: androidTask.spent_minutes, due_date: androidTask.due_date }, values: { title: 'Настроить резервное копирование (Android)', spent_minutes: 120, due_date: '2027-01-20' } },
        { client_id: 'android-local-1', values: { project_id: projectId, title: 'Задача, созданная на Android', status_id: work.id, priority: 'normal', assignee_id: ivanId } },
      ],
      notes: [
        { id: localNoteId, base: { title: androidNote.title, body: androidNote.body, pinned: androidNote.pinned }, values: { title: androidNote.title, body: 'Обновлено с телефона', pinned: true } },
        { client_id: 'android-note-1', values: { title: 'Заметка с телефона', body: 'Текст заметки', color: '#dcfce7', pinned: false } },
      ],
      events: [
        { client_id: 'android-event-1', values: { title: 'Встреча с телефона', start_at: '2027-01-12T10:00:00.000Z', end_at: '2027-01-12T11:00:00.000Z', all_day: false, color: '#ea580c', location: 'Онлайн' } },
      ],
    },
  };
  r = await call(ivanToken, 'POST', '/api/usb/sync', changesPackage);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.kind, 'snapshot');
  assert.equal(r.data.result.conflicts.length, 0, JSON.stringify(r.data.result.conflicts));
  assert.equal(r.data.result.errors.length, 0, JSON.stringify(r.data.result.errors));
  assert.ok(r.data.result.mappings['android-local-1']);
  assert.ok(r.data.result.mappings['android-note-1']);
  assert.ok(r.data.result.mappings['android-event-1']);
  const updatedTask = r.data.data.tasks.find(t => t.id === taskId);
  assert.equal(updatedTask.title, 'Настроить резервное копирование (Android)');
  assert.equal(updatedTask.spent_minutes, 120);
  assert.equal(updatedTask.due_date, '2027-01-20');
  assert.ok(r.data.data.tasks.some(t => t.title === 'Задача, созданная на Android'));
  assert.ok(r.data.data.notes.some(n => n.title === 'Заметка с телефона'));
  assert.ok(r.data.data.events.some(e => e.title === 'Встреча с телефона'));
  // Повторная отправка того же нового объекта не создаёт дубль
  r = await call(ivanToken, 'POST', '/api/usb/sync', changesPackage);
  assert.equal(r.status, 200);
  assert.equal(r.data.data.tasks.filter(t => t.title === 'Задача, созданная на Android').length, 1);
  assert.equal(r.data.result.conflicts.length, 0);

  // Конфликт: сервер изменил поле, Android — другое поле той же задачи
  r = await call(adminToken, 'PATCH', `/api/tasks/${taskId}`, { priority: 'critical' });
  r = await call(ivanToken, 'GET', '/api/usb/export?device=pixel-test');
  const snap2 = r.data;
  const t2 = snap2.data.tasks.find(t => t.id === taskId);
  const conflictPackage = {
    format: 'orbita-usb-sync', version: 1, kind: 'changes', userId: ivanId, deviceId: 'pixel-test', generatedAt: new Date().toISOString(),
    changes: { tasks: [{ id: taskId, base: { title: t2.title, priority: 'high', spent_minutes: t2.spent_minutes }, values: { title: 'Заголовок с Android', priority: 'low', spent_minutes: 130 } }] },
  };
  r = await call(ivanToken, 'POST', '/api/usb/sync', conflictPackage);
  assert.equal(r.status, 200);
  assert.equal(r.data.result.conflicts.length, 1);
  assert.equal(r.data.result.conflicts[0].field, 'priority');
  const merged = r.data.data.tasks.find(t => t.id === taskId);
  assert.equal(merged.priority, 'critical', 'конфликтное поле сохраняет серверное значение');
  assert.equal(merged.title, 'Заголовок с Android', 'неконфликтное изменение применяется');
  assert.equal(merged.spent_minutes, 130);

  // Чужой пользователь не может импортировать пакет Ивана
  r = await call(null, 'POST', '/api/auth/login', { username: 'lead', password: 'lead12345' });
  const leadToken = r.data.token;
  r = await call(leadToken, 'POST', '/api/usb/sync', conflictPackage);
  assert.equal(r.status, 403);

  // Смена пароля и отзыв сессий
  r = await call(ivanToken, 'POST', '/api/auth/change-password', { current_password: 'ivan12345', new_password: 'newpass12345' });
  assert.equal(r.status, 200);
  r = await call(ivanToken, 'GET', '/api/state');
  assert.equal(r.status, 401);
  r = await call(null, 'POST', '/api/auth/login', { username: 'ivan', password: 'newpass12345' });
  assert.equal(r.status, 200);
  ivanToken = r.data.token;

  // Отключение пользователя
  r = await call(adminToken, 'PATCH', `/api/users/${ivanId}`, { active: false });
  assert.equal(r.status, 200);
  r = await call(ivanToken, 'GET', '/api/state');
  assert.equal(r.status, 401);
  r = await call(null, 'POST', '/api/auth/login', { username: 'ivan', password: 'newpass12345' });
  assert.equal(r.status, 401);

  // Нельзя удалить/понизить последнего администратора
  r = await call(adminToken, 'PATCH', '/api/users/1', { role: 'member' });
  assert.equal(r.status, 409);
  r = await call(adminToken, 'DELETE', '/api/users/1');
  assert.equal(r.status, 409);

  r = await call(null, 'GET', '/api/state');
  assert.equal(r.status, 401);
});
