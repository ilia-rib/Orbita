import { nowISO, cleanString, parseJson, HttpError } from './util.mjs';
import { buildState, loadTask, MAX_SYNC_BODY } from './api.mjs';
import { canAccessTask, canManageProject, projectRole } from './auth.mjs';
import { canControl } from './workflow.mjs';
import { audit, getMeta } from './db.mjs';

export const SYNC_FORMAT = 'orbita-usb-sync';
export const SYNC_VERSION = 1;

const TASK_KEYS = ['title', 'description', 'status_id', 'priority', 'assignee_id', 'assignee_ids', 'control_ids', 'start_date', 'due_date', 'planned_date', 'actual_date', 'estimate_minutes', 'spent_minutes', 'tags', 'type', 'custom', 'archived', 'show_gantt'];
const PROJECT_KEYS = ['name', 'description', 'color', 'avatar', 'lead_id', 'start_date', 'end_date', 'archived'];
const NOTE_KEYS = ['title', 'body', 'color', 'pinned', 'event_at', 'task_id'];
const EVENT_KEYS = ['title', 'description', 'location', 'start_at', 'end_at', 'all_day', 'color'];

function norm(value) {
  if (value === undefined || value === null) return null;
  if (Array.isArray(value) || typeof value === 'object') return JSON.stringify(value);
  return typeof value === 'boolean' ? (value ? '1' : '0') : String(value);
}

function same(a, b) { return norm(a) === norm(b); }

export function serverPackage(db, user, deviceId = 'android') {
  const state = buildState(db, user, { fullHistory: true });
  const notes = db.all('SELECT * FROM notes WHERE user_id=? ORDER BY updated_at DESC', user.id).map(n => ({ ...n, pinned: !!n.pinned }));
  const events = db.all('SELECT * FROM events WHERE user_id=? ORDER BY start_at', user.id).map(e => ({ ...e, all_day: !!e.all_day }));
  const cursorRow = db.get('SELECT COALESCE(MAX(seq),0) AS c FROM change_log');
  const ts = nowISO();
  const pkg = {
    format: SYNC_FORMAT,
    version: SYNC_VERSION,
    kind: 'snapshot',
    userId: user.id,
    username: user.username,
    deviceId: cleanString(deviceId, 80).replace(/[^a-zA-Z0-9_.-]/g, '_') || 'android',
    serverId: getMeta(db, 'instance_id'),
    generatedAt: ts,
    serverCursor: cursorRow?.c || 0,
    data: {
      users: state.users,
      departments: state.departments,
      department_members: state.department_members,
      projects: state.projects,
      project_members: state.project_members,
      statuses: state.statuses,
      fields: state.fields,
      tasks: state.tasks,
      notes,
      events,
      boards: state.boards,
      sprints: state.sprints,
      comments: state.comments,
      history: state.history,
      // Появилось в 1.3.0. Прежние версии этих разделов не читают, поэтому чужие заметки лежат отдельно от своих.
      shared_notes: state.notes.filter(n => n.shared_with_me),
      attachments: state.attachments,
      user_groups: state.user_groups,
      group_members: state.group_members,
      project_groups: state.project_groups,
      feedback: state.feedback,
      feedback_comments: state.feedback_comments,
      // Появилось в 1.4.0.
      task_links: state.task_links,
      // Появилось в 1.5.0.
      notifications: state.notifications.filter(n => n.task_id && n.kind !== 'mention'),
      // Появилось в 1.6.0. Версия 1.5.0 знает только уведомления о задачах, поэтому остальные передаются отдельно.
      notices: state.notifications.filter(n => !n.task_id || n.kind === 'mention'),
      topics: state.topics,
      topic_posts: state.topic_posts,
      // Появилось в 1.7.0: адрес вики и личные настройки отображения.
      settings: { wiki_url: state.wiki_url, prefs: state.me.prefs },
    },
  };
  // Какие записи этого устройства уже есть на сервере: телефон узнаёт их даже по обычному снимку.
  pkg.mappings = Object.fromEntries(db.all('SELECT client_id, server_id FROM usb_external_ids WHERE user_id=? AND device_id=?', user.id, pkg.deviceId).map(r => [r.client_id, r.server_id]));
  return pkg;
}

export function registerSync(api, { db }) {
  const invoke = (method, pattern, body, params, user, deviceId) => {
    const route = api.routes.find(r => r.method === method && r.pattern === pattern);
    if (!route) throw new Error(`Sync route not found: ${method} ${pattern}`);
    return route.handler({ req: null, res: null, url: null, db, body, params, user, deviceId, token: null });
  };

  api.add('GET', '/api/usb/export', (ctx) => {
    const deviceId = cleanString(ctx.url.searchParams.get('device') || ctx.deviceId || 'android', 80).replace(/[^a-zA-Z0-9_.-]/g, '_') || 'android';
    const pkg = serverPackage(db, ctx.user, deviceId);
    const ts = nowISO();
    db.run(`INSERT INTO usb_cursors (user_id,device_id,cursor,last_sync_at) VALUES (?,?,?,?)
            ON CONFLICT(user_id,device_id) DO UPDATE SET cursor=excluded.cursor,last_sync_at=excluded.last_sync_at`,
      ctx.user.id, deviceId, pkg.serverCursor, ts);
    audit(db, ctx.user.id, 'usb_export', 'sync', deviceId, `Курсор: ${pkg.serverCursor}`);
    return pkg;
  });

  api.add('POST', '/api/usb/sync', (ctx) => {
    const pkg = ctx.body;
    if (!pkg || pkg.format !== SYNC_FORMAT) throw new HttpError(400, 'Это не файл синхронизации «Орбиты»');
    if (pkg.version !== SYNC_VERSION) throw new HttpError(400, 'Версия формата синхронизации не поддерживается');
    if (pkg.kind !== 'changes') throw new HttpError(400, 'Ожидался пакет изменений с Android-устройства');
    if (Number(pkg.userId) !== Number(ctx.user.id)) throw new HttpError(403, 'Пакет создан для другого пользователя. Войдите под тем же логином, что и на Android.');
    if (pkg.serverId && pkg.serverId !== getMeta(db, 'instance_id')) throw new HttpError(409, 'Пакет создан для другой базы «Орбиты». Импортируйте его на том компьютере, с которого загружали данные на телефон.');
    const deviceId = cleanString(pkg.deviceId || 'android', 80).replace(/[^a-zA-Z0-9_.-]/g, '_') || 'android';
    const changes = pkg.changes && typeof pkg.changes === 'object' ? pkg.changes : {};
    const result = { applied: 0, created: 0, deleted: 0, skipped: 0, conflicts: [], errors: [], mappings: {}, exportId: cleanString(pkg.exportId, 100) || null, processedAt: nowISO() };
    const mappings = result.mappings;

    const saveMapping = (clientId, entity, serverId) => {
      if (!clientId) return;
      db.run(`INSERT INTO usb_external_ids (user_id,device_id,client_id,entity,server_id,created_at) VALUES (?,?,?,?,?,?)
              ON CONFLICT(user_id,device_id,client_id,entity) DO UPDATE SET server_id=excluded.server_id`,
        ctx.user.id, deviceId, String(clientId), entity, serverId, nowISO());
      mappings[String(clientId)] = serverId;
    };
    const getMapping = (clientId, entity) => {
      if (!clientId) return null;
      return db.get('SELECT server_id FROM usb_external_ids WHERE user_id=? AND device_id=? AND client_id=? AND entity=?', ctx.user.id, deviceId, String(clientId), entity)?.server_id || null;
    };

    // Отказ по правилам виден в отчёте об обмене, а сбой программы нужен ещё и в журнале.
    const unexpected = (e, item) => { if (!(e instanceof HttpError)) api.log.error('usb', 'Сбой при обработке записи', { user: ctx.user.id, id: item?.id ?? item?.client_id }, e); };

    // Запись может ссылаться на задачу, созданную на телефоне в этом же пакете.
    const resolveTaskId = (item, taskId) => {
      if (!item.task_client_id) return taskId;
      const id = getMapping(item.task_client_id, 'task');
      if (!id) throw new HttpError(400, 'Связанная задача с телефона не принята сервером');
      return id;
    };

    // ---------- projects ----------
    for (const item of Array.isArray(changes.projects) ? changes.projects : []) {
      const id = Number(item?.id);
      try {
        const project = db.get('SELECT * FROM projects WHERE id=?', id);
        if (!project || !canManageProject(db, ctx.user, id)) { result.errors.push({ entity: 'project', id, message: 'Проект не найден или нет прав на его изменение' }); continue; }
        const base = item.base || {}, values = item.values || {}, patch = {};
        for (const key of PROJECT_KEYS) {
          if (!(key in values) || same(base[key], values[key])) continue;
          if (same(project[key], base[key]) || same(project[key], values[key])) patch[key] = values[key];
          else result.conflicts.push({ entity: 'project', id, key: project.key, field: key, base: base[key] ?? null, server: project[key] ?? null, client: values[key] ?? null, message: 'Настройка проекта изменена и на сервере, и на Android — сохранена версия сервера' });
        }
        if (Object.keys(patch).length) { invoke('PATCH', '/api/projects/:id', patch, { id: String(id) }, ctx.user, deviceId); result.applied++; }
        else result.skipped++;
      } catch (e) { unexpected(e, item); result.errors.push({ entity: 'project', id, message: e?.message || String(e) }); }
    }

    // ---------- tasks ----------
    for (const item of Array.isArray(changes.tasks) ? changes.tasks : []) {
      try {
        if (!item || typeof item !== 'object') continue;
        const clientId = item.client_id || item.local_id || null;
        const isNew = !item.id || typeof item.id !== 'number';
        if (isNew) {
          if (!clientId) { result.errors.push({ entity: 'task', message: 'Новая задача без client_id пропущена' }); continue; }
          const mapped = getMapping(clientId, 'task');
          if (mapped) {
            saveMapping(clientId, 'task', mapped);
            result.skipped++;
            continue;
          }
          const values = { ...(item.values || {}) };
          for (const k of ['id', 'number', 'key', 'auto_elapsed_minutes', 'created_at', 'updated_at', 'reporter_id', 'assigned_at', 'completed_at']) delete values[k];
          const created = invoke('POST', '/api/tasks', values, {}, ctx.user, deviceId);
          saveMapping(clientId, 'task', created.id);
          result.created++; result.applied++;
          continue;
        }
        const id = Number(item.id);
        const task = db.get('SELECT * FROM tasks WHERE id=?', id);
        if (!task) { result.errors.push({ entity: 'task', id, message: 'Задача не найдена на сервере' }); continue; }
        if (item.operation === 'delete') {
          const current = db.get('SELECT updated_at FROM tasks WHERE id=?', id);
          if (item.base_updated_at && current && !same(current.updated_at, item.base_updated_at)) {
            result.conflicts.push({ entity: 'task', id, key: task.key, field: '_deleted', message: 'Задача изменена на сервере — удаление пропущено', serverUpdatedAt: current.updated_at });
            continue;
          }
          invoke('DELETE', '/api/tasks/:id', {}, { id: String(id) }, ctx.user, deviceId);
          result.deleted++; result.applied++;
          continue;
        }
        const current = canAccessTask(db, ctx.user, task) ? loadTask(db, task) : null;
        if (!current) { result.errors.push({ entity: 'task', id, message: 'Нет доступа к задаче' }); continue; }
        const base = item.base && typeof item.base === 'object' ? item.base : {};
        const values = item.values && typeof item.values === 'object' ? item.values : {};
        const patch = {};
        for (const key of TASK_KEYS) {
          if (!(key in values)) continue;
          // Новые телефоны присылают полный список исполнителей, прежние — только первого.
          if (key === 'assignee_id' && 'assignee_ids' in values) continue;
          if (key === 'custom') {
            // Собственные поля сравниваются по отдельности, а не всем набором сразу.
            const b = base.custom || {}, v = values.custom || {}, c = current.custom || {};
            for (const k of Object.keys(v)) {
              if (same(b[k], v[k])) continue;
              if (same(c[k], b[k]) || same(c[k], v[k])) (patch.custom ||= {})[k] = v[k];
              else result.conflicts.push({ entity: 'task', id, key: task.key, field: `custom.${k}`, base: b[k] ?? null, server: c[k] ?? null, client: v[k] ?? null, message: 'Поле изменено и на сервере, и на Android — сохранена версия сервера' });
            }
            continue;
          }
          if (same(base[key], values[key])) continue;
          if (same(current[key], base[key]) || same(current[key], values[key])) patch[key] = values[key];
          else result.conflicts.push({ entity: 'task', id, key: task.key, field: key, base: base[key] ?? null, server: current[key] ?? null, client: values[key] ?? null, message: 'Поле изменено и на сервере, и на Android — сохранена версия сервера' });
        }
        // Прежние телефоны не знают о поле «Контроль»: принимаем смену статуса, остальное возвращаем к версии сервера.
        if (projectRole(db, ctx.user, task.project_id) !== 'reader' && !canControl(db, ctx.user, task)) {
          for (const key of Object.keys(patch)) {
            if (key === 'status_id') continue;
            // Фактическую дату телефон ставит сам при завершении — это не ручная правка.
            if (!(key === 'actual_date' && 'status_id' in patch)) result.conflicts.push({ entity: 'task', id, key: task.key, field: key, base: base[key] ?? null, server: current[key] ?? null, client: values[key] ?? null, message: 'Поле может изменить только пользователь из поля «Контроль» — сохранена версия сервера' });
            delete patch[key];
          }
        }
        if (Object.keys(patch).length) {
          invoke('PATCH', '/api/tasks/:id', patch, { id: String(id) }, ctx.user, deviceId);
          result.applied++;
        } else result.skipped++;
      } catch (e) {
        unexpected(e, item);
        result.errors.push({ entity: 'task', id: item?.id ?? item?.client_id ?? null, message: e?.message || String(e) });
      }
    }

    // ---------- notes ----------
    for (const item of Array.isArray(changes.notes) ? changes.notes : []) {
      try {
        if (!item || typeof item !== 'object') continue;
        const clientId = item.client_id || item.local_id || null;
        const isNew = !item.id || typeof item.id !== 'number';
        if (isNew) {
          if (!clientId) continue;
          const mapped = getMapping(clientId, 'note');
          if (mapped) { saveMapping(clientId, 'note', mapped); result.skipped++; continue; }
          const values = { ...(item.values || {}) };
          for (const k of ['id', 'user_id', 'created_at', 'updated_at']) delete values[k];
          values.task_id = resolveTaskId(item, values.task_id);
          const created = invoke('POST', '/api/notes', values, {}, ctx.user, deviceId);
          saveMapping(clientId, 'note', created.id);
          result.created++; result.applied++;
          continue;
        }
        const id = Number(item.id);
        const note = db.get('SELECT * FROM notes WHERE id=?', id);
        if (!note) { result.errors.push({ entity: 'note', id, message: 'Заметка не найдена на сервере' }); continue; }
        if (note.user_id !== ctx.user.id && ctx.user.role !== 'admin') { result.errors.push({ entity: 'note', id, message: 'Нет доступа к заметке' }); continue; }
        if (item.operation === 'delete') {
          if (item.base_updated_at && !same(note.updated_at, item.base_updated_at)) {
            result.conflicts.push({ entity: 'note', id, field: '_deleted', message: 'Заметка изменена на сервере — удаление пропущено' });
            continue;
          }
          invoke('DELETE', '/api/notes/:id', {}, { id: String(id) }, ctx.user, deviceId);
          result.deleted++; result.applied++;
          continue;
        }
        const base = item.base && typeof item.base === 'object' ? item.base : {};
        const values = item.values && typeof item.values === 'object' ? { ...item.values } : {};
        if (item.task_client_id) values.task_id = resolveTaskId(item, values.task_id);
        const current = { ...note, pinned: !!note.pinned };
        const patch = {};
        for (const key of NOTE_KEYS) {
          if (!(key in values)) continue;
          if (same(base[key], values[key])) continue;
          if (same(current[key], base[key]) || same(current[key], values[key])) patch[key] = values[key];
          else result.conflicts.push({ entity: 'note', id, field: key, base: base[key] ?? null, server: current[key] ?? null, client: values[key] ?? null, message: 'Конфликт заметки — сохранена версия сервера' });
        }
        if (Object.keys(patch).length) { invoke('PATCH', '/api/notes/:id', patch, { id: String(id) }, ctx.user, deviceId); result.applied++; }
        else result.skipped++;
      } catch (e) { unexpected(e, item); result.errors.push({ entity: 'note', id: item?.id ?? item?.client_id ?? null, message: e?.message || String(e) }); }
    }

    // ---------- events ----------
    for (const item of Array.isArray(changes.events) ? changes.events : []) {
      try {
        if (!item || typeof item !== 'object') continue;
        const clientId = item.client_id || item.local_id || null;
        const isNew = !item.id || typeof item.id !== 'number';
        if (isNew) {
          if (!clientId) continue;
          const mapped = getMapping(clientId, 'event');
          if (mapped) { saveMapping(clientId, 'event', mapped); result.skipped++; continue; }
          const values = { ...(item.values || {}) };
          for (const k of ['id', 'user_id', 'created_at', 'updated_at']) delete values[k];
          const created = invoke('POST', '/api/events', values, {}, ctx.user, deviceId);
          saveMapping(clientId, 'event', created.id);
          result.created++; result.applied++;
          continue;
        }
        const id = Number(item.id);
        const event = db.get('SELECT * FROM events WHERE id=?', id);
        if (!event) { result.errors.push({ entity: 'event', id, message: 'Событие не найдено на сервере' }); continue; }
        if (event.user_id !== ctx.user.id && ctx.user.role !== 'admin') { result.errors.push({ entity: 'event', id, message: 'Нет доступа к событию' }); continue; }
        if (item.operation === 'delete') {
          if (item.base_updated_at && !same(event.updated_at, item.base_updated_at)) {
            result.conflicts.push({ entity: 'event', id, field: '_deleted', message: 'Событие изменено на сервере — удаление пропущено' });
            continue;
          }
          invoke('DELETE', '/api/events/:id', {}, { id: String(id) }, ctx.user, deviceId);
          result.deleted++; result.applied++;
          continue;
        }
        const base = item.base && typeof item.base === 'object' ? item.base : {};
        const values = item.values && typeof item.values === 'object' ? item.values : {};
        const current = { ...event, all_day: !!event.all_day };
        const patch = {};
        for (const key of EVENT_KEYS) {
          if (!(key in values)) continue;
          if (same(base[key], values[key])) continue;
          if (same(current[key], base[key]) || same(current[key], values[key])) patch[key] = values[key];
          else result.conflicts.push({ entity: 'event', id, field: key, base: base[key] ?? null, server: current[key] ?? null, client: values[key] ?? null, message: 'Конфликт события — сохранена версия сервера' });
        }
        if (Object.keys(patch).length) { invoke('PATCH', '/api/events/:id', patch, { id: String(id) }, ctx.user, deviceId); result.applied++; }
        else result.skipped++;
      } catch (e) { unexpected(e, item); result.errors.push({ entity: 'event', id: item?.id ?? item?.client_id ?? null, message: e?.message || String(e) }); }
    }

    // ---------- comments ----------
    for (const item of Array.isArray(changes.comments) ? changes.comments : []) {
      try {
        if (!item || typeof item !== 'object') continue;
        if (item.operation === 'delete') {
          // Комментарий могли уже удалить на компьютере — это не ошибка.
          if (!db.get('SELECT id FROM comments WHERE id=?', Number(item.id))) { result.skipped++; continue; }
          invoke('DELETE', '/api/comments/:id', {}, { id: String(item.id) }, ctx.user, deviceId);
          result.deleted++; result.applied++;
          continue;
        }
        const clientId = item.client_id;
        if (!clientId) continue;
        const mapped = getMapping(clientId, 'comment');
        if (mapped) { saveMapping(clientId, 'comment', mapped); result.skipped++; continue; }
        const created = invoke('POST', '/api/tasks/:id/comments', { body: item.values?.body }, { id: String(resolveTaskId(item, item.task_id)) }, ctx.user, deviceId);
        saveMapping(clientId, 'comment', created.id);
        result.created++; result.applied++;
      } catch (e) { unexpected(e, item); result.errors.push({ entity: 'comment', id: item?.id ?? item?.client_id ?? null, message: e?.message || String(e) }); }
    }

    // ---------- feedback ----------
    for (const [list, entity] of [['feedback', 'feedback'], ['feedback_comments', 'feedback_comment']]) {
      for (const item of Array.isArray(changes[list]) ? changes[list] : []) {
        const clientId = item?.client_id;
        if (!clientId) continue;
        try {
          const mapped = getMapping(clientId, entity);
          if (mapped) { saveMapping(clientId, entity, mapped); result.skipped++; continue; }
          const parent = item.feedback_client_id ? getMapping(item.feedback_client_id, 'feedback') : item.feedback_id;
          const created = entity === 'feedback' ? invoke('POST', '/api/feedback', item.values || {}, {}, ctx.user, deviceId)
            : invoke('POST', '/api/feedback/:id/comments', item.values || {}, { id: String(parent) }, ctx.user, deviceId);
          saveMapping(clientId, entity, created.id);
          result.created++; result.applied++;
        } catch (e) { unexpected(e, item); result.errors.push({ entity, id: clientId, message: e?.message || String(e) }); }
      }
    }

    // ---------- комментарии в обсуждениях ----------
    for (const item of Array.isArray(changes.topic_posts) ? changes.topic_posts : []) {
      const clientId = item?.client_id;
      if (!clientId) continue;
      try {
        const mapped = getMapping(clientId, 'topic_post');
        if (mapped) { saveMapping(clientId, 'topic_post', mapped); result.skipped++; continue; }
        const created = invoke('POST', '/api/topics/:id/posts', { body: item.values?.body }, { id: String(item.topic_id) }, ctx.user, deviceId);
        saveMapping(clientId, 'topic_post', created.id);
        result.created++; result.applied++;
      } catch (e) { unexpected(e, item); result.errors.push({ entity: 'topic_post', id: clientId, message: e?.message || String(e) }); }
    }

    const response = serverPackage(db, ctx.user, deviceId);
    response.result = result;
    db.run(`INSERT INTO usb_cursors (user_id,device_id,cursor,last_sync_at) VALUES (?,?,?,?)
            ON CONFLICT(user_id,device_id) DO UPDATE SET cursor=excluded.cursor,last_sync_at=excluded.last_sync_at`,
      ctx.user.id, deviceId, response.serverCursor, nowISO());
    audit(db, ctx.user.id, 'usb_import', 'sync', deviceId, JSON.stringify({ applied: result.applied, created: result.created, conflicts: result.conflicts.length, errors: result.errors.length }));
    return response;
  }, { maxBytes: MAX_SYNC_BODY });
}
