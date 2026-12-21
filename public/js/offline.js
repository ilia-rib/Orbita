(function () {
  'use strict';
  const OB = window.Orbita;
  const KEY = 'orbita_offline_v1';
  const FORMAT = 'orbita-usb-sync', VERSION = 1;
  const TASK_KEYS = ['title', 'description', 'status_id', 'priority', 'assignee_id', 'start_date', 'due_date', 'planned_date', 'actual_date', 'estimate_minutes', 'spent_minutes', 'tags', 'type', 'custom', 'archived'];
  const NOTE_KEYS = ['title', 'body', 'color', 'pinned', 'event_at', 'task_id'];
  const EVENT_KEYS = ['title', 'description', 'location', 'start_at', 'end_at', 'all_day', 'color'];
  let db = null;
  let state = null;

  function now() { return new Date().toISOString(); }
  function today() { return OB.today(); }
  function clone(x) { return JSON.parse(JSON.stringify(x)); }
  function pick(obj, keys) { const out = {}; for (const k of keys) out[k] = obj[k] === undefined ? null : clone(obj[k]); return out; }
  function norm(v) { if (v === undefined || v === null) return null; if (Array.isArray(v) || typeof v === 'object') return JSON.stringify(v); return typeof v === 'boolean' ? (v ? '1' : '0') : String(v); }
  function same(a, b) { return norm(a) === norm(b); }
  function err(msg, status = 400) { return new OB.ApiError(msg, status); }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(db)); }
    catch (e) { throw new OB.ApiError('Не удалось сохранить данные на устройстве: недостаточно места в локальном хранилище браузера.', 507); }
  }
  function load() {
    try { const raw = localStorage.getItem(KEY); if (!raw) return false; db = JSON.parse(raw); if (!db || !db.state || !db.identity) return false; state = db.state; return true; } catch { return false; }
  }
  function nextLocalId() { db.nextLocalId = (db.nextLocalId || 0) - 1; return db.nextLocalId; }
  function newPickTask(t) { const shallow = { ...t, custom: t.custom || {} }; return pick(shallow, TASK_KEYS); }
  function newPickNote(n) { return pick(n, NOTE_KEYS); }
  function newPickEvent(e) { return pick(e, EVENT_KEYS); }
  function rebuildBase() {
    db.base = { tasks: {}, notes: {}, events: {}, taskUpdatedAt: {}, noteUpdatedAt: {}, eventUpdatedAt: {} };
    for (const t of state.tasks) { db.base.tasks[t.id] = newPickTask(t); db.base.taskUpdatedAt[t.id] = t.updated_at; }
    for (const n of state.notes) { db.base.notes[n.id] = newPickNote(n); db.base.noteUpdatedAt[n.id] = n.updated_at; }
    for (const e of state.events) { db.base.events[e.id] = newPickEvent(e); db.base.eventUpdatedAt[e.id] = e.updated_at; }
    db.deleted = { tasks: [], notes: [], events: [] };
  }

  const offline = OB.offline = {
    init() { if (load()) { OB.state = state; return true; } return false; },
    getState() { return state; },
    getInfo() {
      if (!db) return { loaded: false };
      let cnt = 0;
      try { const pkg = offline.exportChanges(); cnt = pkg.changes.tasks.length + pkg.changes.notes.length + pkg.changes.events.length; } catch { /* ignore */ }
      return { loaded: true, identity: db.identity, pending: cnt, lastImportAt: db.identity.importedAt, lastExportAt: db.lastExportAt, lastResult: db.lastResult || null, baseUpdatedAt: db.base?.taskUpdatedAt || {} };
    },
    pendingCount() { try { const p = offline.exportChanges(); return p.changes.tasks.length + p.changes.notes.length + p.changes.events.length; } catch { return 0; } },
    reset() { try { localStorage.removeItem(KEY); } catch { /* ignore */ } db = null; state = null; },
    importSnapshot(pkg) {
      if (!pkg || pkg.format !== FORMAT) throw err('Это не файл синхронизации «Орбиты». Выберите файл .orbitasync, созданный в Windows-версии.');
      if (pkg.version !== VERSION) throw err('Версия файла синхронизации не поддерживается этой версией приложения.');
      if (pkg.kind !== 'snapshot') throw err('Нужен файл-снимок с компьютера (snapshot), а не пакет изменений.');
      const d = pkg.data || {};
      if (!Array.isArray(d.tasks) || !Array.isArray(d.users) || !Array.isArray(d.projects)) throw err('Файл синхронизации повреждён: отсутствуют обязательные данные.');
      const me = d.users.find(u => u.id === Number(pkg.userId));
      if (!me) throw err('В файле не найден пользователь, для которого он создан.');
      const prevLocal = db && db.state ? { dashboards: db.state.dashboards || [], reports: db.state.reports || [] } : { dashboards: [], reports: [] };
      const newState = {
        server: { name: 'Орбита', version: '1.0.0', now: now(), offline: true },
        me: { ...me, impersonated_by: null },
        users: d.users || [], departments: d.departments || [], department_members: d.department_members || [],
        projects: d.projects || [], project_members: d.project_members || [], statuses: d.statuses || [], fields: d.fields || [],
        tasks: d.tasks || [], comments: d.comments || [], history: d.history || [], boards: d.boards || [], sprints: d.sprints || [],
        dashboards: prevLocal.dashboards || [], reports: prevLocal.reports || [], notes: d.notes || [], events: d.events || [],
      };
      const oldNext = db ? (db.nextLocalId || 0) : 0;
      db = { format: FORMAT, version: VERSION, identity: { userId: Number(pkg.userId), username: pkg.username || me.username, deviceId: pkg.deviceId || 'android', serverCursor: Number(pkg.serverCursor) || 0, importedAt: now() }, state: newState, lastExportAt: null, lastResult: pkg.result || null, nextLocalId: oldNext };
      state = newState; rebuildBase(); save(); OB.state = state;
      return { state, result: pkg.result || null };
    },
    exportChanges() {
      if (!db || !state) throw err('Нет загруженных данных для экспорта.');
      const pkg = {
        format: FORMAT, version: VERSION, kind: 'changes', userId: db.identity.userId, username: db.identity.username,
        deviceId: db.identity.deviceId, generatedAt: now(), serverCursor: db.identity.serverCursor, changes: { tasks: [], notes: [], events: [] },
      };
      const base = db.base || { tasks: {}, notes: {}, events: {} };
      for (const t of state.tasks) {
        if (t.id < 0) {
          const values = newPickTask(t); values.project_id = t.project_id;
          pkg.changes.tasks.push({ client_id: t._clientId || ('local-task-' + Math.abs(t.id)), values });
        } else {
          const b = base.tasks[t.id]; if (!b) continue; const cur = newPickTask(t);
          let changed = false; for (const k of TASK_KEYS) if (!same(b[k], cur[k])) { changed = true; break; }
          if (changed) pkg.changes.tasks.push({ id: t.id, base: b, values: cur, base_updated_at: base.taskUpdatedAt?.[t.id] || null });
        }
      }
      for (const d of (db.deleted?.tasks || [])) pkg.changes.tasks.push({ id: d.id, operation: 'delete', base_updated_at: d.base_updated_at || null });
      for (const n of state.notes) {
        if (n.id < 0) pkg.changes.notes.push({ client_id: n._clientId || ('local-note-' + Math.abs(n.id)), values: newPickNote(n) });
        else { const b = base.notes[n.id]; if (!b) continue; const cur = newPickNote(n); let changed = false; for (const k of NOTE_KEYS) if (!same(b[k], cur[k])) { changed = true; break; } if (changed) pkg.changes.notes.push({ id: n.id, base: b, values: cur, base_updated_at: base.noteUpdatedAt?.[n.id] || null }); }
      }
      for (const d of (db.deleted?.notes || [])) pkg.changes.notes.push({ id: d.id, operation: 'delete', base_updated_at: d.base_updated_at || null });
      for (const e of state.events) {
        if (e.id < 0) pkg.changes.events.push({ client_id: e._clientId || ('local-event-' + Math.abs(e.id)), values: newPickEvent(e) });
        else { const b = base.events[e.id]; if (!b) continue; const cur = newPickEvent(e); let changed = false; for (const k of EVENT_KEYS) if (!same(b[k], cur[k])) { changed = true; break; } if (changed) pkg.changes.events.push({ id: e.id, base: b, values: cur, base_updated_at: base.eventUpdatedAt?.[e.id] || null }); }
      }
      for (const d of (db.deleted?.events || [])) pkg.changes.events.push({ id: d.id, operation: 'delete', base_updated_at: d.base_updated_at || null });
      return pkg;
    },
    markExported() { if (db) { db.lastExportAt = now(); save(); } },
  };

  // ---------- offline HTTP-like request layer ----------
  function findIndex(arr, id) { return arr.findIndex(x => x.id === Number(id)); }
  function num(v) { return v === '' || v === null || v === undefined ? null : Number(v); }
  function requireTask(id) { const t = state.tasks.find(x => x.id === Number(id)); if (!t) throw err('Задача не найдена', 404); return t; }
  function historyPush(taskId, field, oldValue, newValue) { state.history.unshift({ id: nextLocalId(), task_id: taskId, user_id: state.me.id, field, old_value: oldValue == null ? null : (typeof oldValue === 'string' ? oldValue : JSON.stringify(oldValue)), new_value: newValue == null ? null : (typeof newValue === 'string' ? newValue : JSON.stringify(newValue)), created_at: now() }); }
  function refreshTaskAuto(t) { t.auto_elapsed_minutes = t.assigned_at && t.completed_at ? Math.max(0, Math.round((new Date(t.completed_at) - new Date(t.assigned_at)) / 60000)) : null; }
  function cleanCustomForTask(pid, incoming) {
    const fields = OB.projectFields(pid).filter(f => !f.builtin); const out = {}; if (!incoming || typeof incoming !== 'object') return out;
    for (const [k, v] of Object.entries(incoming)) { const f = fields.find(x => x.key === k); if (!f) continue; out[k] = v; }
    return out;
  }

  function createTask(body) {
    const pid = Number(body.project_id); const p = state.projects.find(x => x.id === pid); if (!p) throw err('Проект не найден');
    const title = String(body.title || '').trim(); if (!title) throw err('Поле «Название задачи» обязательно');
    const statuses = state.statuses.filter(s => s.project_id === pid).sort((a, b) => a.position - b.position || a.id - b.id);
    if (!statuses.length) throw err('В проекте нет статусов');
    const s = body.status_id ? statuses.find(x => x.id === Number(body.status_id)) : statuses[0]; if (!s) throw err('Статус не принадлежит проекту');
    const ts = now(); const numNext = (p.next_task_number || (Math.max(0, ...state.tasks.filter(t => t.project_id === pid).map(t => t.number || 0)) + 1)); p.next_task_number = numNext + 1; p.updated_at = ts;
    const id = nextLocalId(); const assignee = num(body.assignee_id); const done = s.category === 'done';
    const task = {
      id, _clientId: 'local-task-' + Math.abs(id), project_id: pid, number: numNext, key: `${p.key}-${numNext}`, title, description: String(body.description || ''),
      status_id: s.id, priority: ['low', 'normal', 'high', 'critical'].includes(body.priority) ? body.priority : 'normal', assignee_id: assignee, reporter_id: state.me.id,
      start_date: body.start_date || null, due_date: body.due_date || null, planned_date: body.planned_date || null, actual_date: body.actual_date || (done ? ts.slice(0, 10) : null),
      assigned_at: assignee ? ts : null, completed_at: done ? ts : null, estimate_minutes: Number(body.estimate_minutes) || 0, spent_minutes: Number(body.spent_minutes) || 0,
      tags: Array.isArray(body.tags) ? body.tags : String(body.tags || '').split(',').map(x => x.trim()).filter(Boolean), type: body.type || 'task', custom: cleanCustomForTask(pid, body.custom),
      position: Math.max(0, ...state.tasks.filter(t => t.project_id === pid && t.status_id === s.id).map(t => Number(t.position) || 0)) + 1024, parent_id: null, archived: 0, created_at: ts, updated_at: ts,
      auto_elapsed_minutes: null,
    };
    refreshTaskAuto(task);
    if (assignee && !state.project_members.some(m => m.project_id === pid && m.user_id === assignee)) { state.project_members.push({ project_id: pid, user_id: assignee, role: 'member' }); if (!state.department_members.some(m => m.department_id === p.department_id && m.user_id === assignee)) state.department_members.push({ department_id: p.department_id, user_id: assignee }); }
    state.tasks.push(task); historyPush(id, 'created', null, task.key); save();
    return task;
  }
  function patchTask(id, b) {
    const t = requireTask(id); const ts = now();
    const set = (field, value) => { if (norm(t[field]) === norm(value)) return false; historyPush(id, field, t[field], value); t[field] = value; return true; };
    if (b.title !== undefined) { const v = String(b.title).trim(); if (!v) throw err('Название задачи не может быть пустым'); set('title', v); }
    if (b.description !== undefined) set('description', String(b.description || ''));
    if (b.status_id !== undefined) {
      const ns = state.statuses.find(s => s.id === Number(b.status_id) && s.project_id === t.project_id); if (!ns) throw err('Статус не принадлежит проекту');
      const os = state.statuses.find(s => s.id === t.status_id); set('status_id', ns.id);
      if (ns.category === 'done' && os?.category !== 'done') { t.completed_at = ts; historyPush(id, 'completed_at', null, ts); if (!t.actual_date) { t.actual_date = ts.slice(0, 10); historyPush(id, 'actual_date', null, t.actual_date); } }
      if (ns.category !== 'done' && os?.category === 'done') { historyPush(id, 'completed_at', t.completed_at, null); t.completed_at = null; }
    }
    if (b.priority !== undefined) { if (!OB.PRIORITIES[b.priority]) throw err('Некорректный приоритет'); set('priority', b.priority); }
    if (b.type !== undefined) set('type', b.type);
    if (b.assignee_id !== undefined) { const a = num(b.assignee_id); if (t.assignee_id !== a) { set('assignee_id', a); t.assigned_at = a ? ts : null; historyPush(id, 'assigned_at', null, t.assigned_at); } }
    for (const k of ['start_date', 'due_date', 'planned_date', 'actual_date']) if (b[k] !== undefined) set(k, b[k] || null);
    if (b.estimate_minutes !== undefined) set('estimate_minutes', Number(b.estimate_minutes) || 0);
    if (b.spent_minutes !== undefined) set('spent_minutes', Number(b.spent_minutes) || 0);
    if (b.position !== undefined && Number.isFinite(Number(b.position))) set('position', Number(b.position));
    if (b.archived !== undefined) set('archived', b.archived ? 1 : 0);
    if (b.tags !== undefined) set('tags', Array.isArray(b.tags) ? b.tags : String(b.tags).split(',').map(x => x.trim()).filter(Boolean));
    if (b.custom !== undefined) { const current = { ...(t.custom || {}) }; const changes = cleanCustomForTask(t.project_id, b.custom); for (const [k, v] of Object.entries(changes)) { if (norm(current[k]) !== norm(v)) { historyPush(id, 'custom.' + k, current[k], v); current[k] = v; } } t.custom = current; }
    refreshTaskAuto(t); t.updated_at = ts; save(); return { ok: true };
  }
  function deleteTask(id) {
    const t = requireTask(id); if (t.reporter_id !== state.me.id) throw err('Удалить задачу может её автор, руководитель проекта или администратор', 403);
    const idx = findIndex(state.tasks, id); const removed = state.tasks[idx];
    state.tasks.splice(idx, 1); state.comments = state.comments.filter(c => c.task_id !== t.id); state.history = state.history.filter(h => h.task_id !== t.id);
    if (removed.id > 0) { db.deleted.tasks.push({ id: removed.id, base_updated_at: db.base.taskUpdatedAt?.[removed.id] || null }); }
    save(); return { ok: true };
  }
  function createNote(b) {
    const title = String(b.title || '').trim(); if (!title) throw err('Поле «Заголовок заметки» обязательно'); const ts = now(); const id = nextLocalId();
    const n = { id, _clientId: 'local-note-' + Math.abs(id), user_id: state.me.id, task_id: num(b.task_id), title, body: String(b.body || ''), color: b.color || '#fff7d6', pinned: !!b.pinned, event_at: b.event_at || null, created_at: ts, updated_at: ts };
    state.notes.unshift(n); save(); return { id };
  }
  function patchNote(id, b) {
    const n = state.notes.find(x => x.id === Number(id)); if (!n) throw err('Заметка не найдена', 404); const ts = now();
    if (b.title !== undefined) { const v = String(b.title).trim(); if (!v) throw err('Заголовок заметки обязателен'); n.title = v; }
    for (const k of ['body', 'color', 'event_at']) if (b[k] !== undefined) n[k] = b[k];
    if (b.pinned !== undefined) n.pinned = !!b.pinned; if (b.task_id !== undefined) n.task_id = num(b.task_id);
    n.updated_at = ts; save(); return { ok: true };
  }
  function deleteNote(id) {
    const idx = state.notes.findIndex(x => x.id === Number(id)); if (idx < 0) throw err('Заметка не найдена', 404); const n = state.notes[idx]; state.notes.splice(idx, 1);
    if (n.id > 0) db.deleted.notes.push({ id: n.id, base_updated_at: db.base.noteUpdatedAt?.[n.id] || null }); save(); return { ok: true };
  }
  function createEvent(b) {
    const title = String(b.title || '').trim(); if (!title) throw err('Укажите название события'); if (!b.start_at) throw err('Укажите дату и время события'); const ts = now(); const id = nextLocalId();
    const e = { id, _clientId: 'local-event-' + Math.abs(id), user_id: state.me.id, title, description: String(b.description || ''), location: String(b.location || ''), start_at: b.start_at, end_at: b.end_at || null, all_day: !!b.all_day, color: b.color || '#0d9488', created_at: ts, updated_at: ts };
    state.events.push(e); save(); return { id };
  }
  function patchEvent(id, b) {
    const e = state.events.find(x => x.id === Number(id)); if (!e) throw err('Событие не найдено', 404); const ts = now();
    if (b.title !== undefined) { const v = String(b.title).trim(); if (!v) throw err('Название события обязательно'); e.title = v; }
    for (const k of ['description', 'location', 'start_at', 'end_at', 'color']) if (b[k] !== undefined) e[k] = b[k];
    if (b.all_day !== undefined) e.all_day = !!b.all_day; e.updated_at = ts; save(); return { ok: true };
  }
  function deleteEvent(id) {
    const idx = state.events.findIndex(x => x.id === Number(id)); if (idx < 0) throw err('Событие не найдено', 404); const e = state.events[idx]; state.events.splice(idx, 1);
    if (e.id > 0) db.deleted.events.push({ id: e.id, base_updated_at: db.base.eventUpdatedAt?.[e.id] || null }); save(); return { ok: true };
  }

  offline.request = async function (method, path, body) {
    if (!state) throw err('Автономные данные не загружены. Импортируйте файл синхронизации с компьютера.', 401);
    const m = method.toUpperCase(); const ts = now();
    const route = (re, fn) => { const match = path.match(re); if (!match) return undefined; return fn(...match.slice(1)); };
    let result;
    if (m === 'GET' && path === '/api/state') result = state;
    else if (m === 'POST' && path === '/api/auth/logout') result = { ok: true };
    else if (m === 'POST') {
      if (path === '/api/tasks') result = createTask(body || {});
      else if (path === '/api/notes') result = createNote(body || {});
      else if (path === '/api/events') result = createEvent(body || {});
      else if (path === '/api/dashboards') { const id = nextLocalId(); state.dashboards.push({ id, owner_id: state.me.id, name: String(body.name || 'Моя панель'), shared: false, widgets: clone(body.widgets || []), created_at: ts, updated_at: ts }); save(); result = { id }; }
      else if (path === '/api/reports') { const id = nextLocalId(); state.reports.push({ id, owner_id: state.me.id, name: String(body.name || 'Отчёт'), shared: false, config: clone(body.config || {}), created_at: ts, updated_at: ts }); save(); result = { id }; }
      else result = route(/^\/api\/tasks\/(-?\d+)\/comments$/, id => { const t = requireTask(Number(id)); const txt = String((body || {}).body || '').trim(); if (!txt) throw err('Комментарий пуст'); const cid = nextLocalId(); state.comments.push({ id: cid, task_id: t.id, user_id: state.me.id, body: txt, created_at: ts, updated_at: ts }); historyPush(t.id, 'comment', null, txt.slice(0, 200)); t.updated_at = ts; save(); return { id: cid }; });
      if (result === undefined) throw err('Это действие недоступно в автономном режиме Android. Управляйте пользователями, проектами, полями и статусами на компьютере с основной базой.', 403);
    } else if (m === 'PATCH') {
      result = route(/^\/api\/tasks\/(-?\d+)$/, id => patchTask(Number(id), body || {}));
      if (result === undefined) result = route(/^\/api\/notes\/(-?\d+)$/, id => patchNote(Number(id), body || {}));
      if (result === undefined) result = route(/^\/api\/events\/(-?\d+)$/, id => patchEvent(Number(id), body || {}));
      if (result === undefined) result = route(/^\/api\/dashboards\/(-?\d+)$/, id => { const d = state.dashboards.find(x => x.id === Number(id)); if (!d) throw err('Панель не найдена', 404); if (body.name !== undefined) d.name = String(body.name); if (body.widgets !== undefined) d.widgets = clone(body.widgets); if (body.shared) throw err('Общие панели может публиковать только администратор', 403); d.updated_at = ts; save(); return { ok: true }; });
      if (result === undefined) result = route(/^\/api\/reports\/(-?\d+)$/, id => { const r = state.reports.find(x => x.id === Number(id)); if (!r) throw err('Отчёт не найден', 404); if (body.name !== undefined) r.name = String(body.name); if (body.config !== undefined) r.config = clone(body.config); if (body.shared) throw err('Общие отчёты может публиковать только администратор', 403); r.updated_at = ts; save(); return { ok: true }; });
      if (result === undefined) throw err('Это действие недоступно в автономном режиме Android. Управляйте пользователями, проектами, полями и статусами на компьютере с основной базой.', 403);
    } else if (m === 'DELETE') {
      result = route(/^\/api\/tasks\/(-?\d+)$/, id => deleteTask(Number(id)));
      if (result === undefined) result = route(/^\/api\/comments\/(-?\d+)$/, id => { const idx = state.comments.findIndex(c => c.id === Number(id)); if (idx < 0) throw err('Комментарий не найден', 404); if (state.comments[idx].user_id !== state.me.id) throw err('Можно удалить только свой комментарий', 403); state.comments.splice(idx, 1); save(); return { ok: true }; });
      if (result === undefined) result = route(/^\/api\/notes\/(-?\d+)$/, id => deleteNote(Number(id)));
      if (result === undefined) result = route(/^\/api\/events\/(-?\d+)$/, id => deleteEvent(Number(id)));
      if (result === undefined) result = route(/^\/api\/dashboards\/(-?\d+)$/, id => { const i = state.dashboards.findIndex(x => x.id === Number(id)); if (i < 0) throw err('Панель не найдена', 404); state.dashboards.splice(i, 1); save(); return { ok: true }; });
      if (result === undefined) result = route(/^\/api\/reports\/(-?\d+)$/, id => { const i = state.reports.findIndex(x => x.id === Number(id)); if (i < 0) throw err('Отчёт не найден', 404); state.reports.splice(i, 1); save(); return { ok: true }; });
      if (result === undefined) throw err('Это действие недоступно в автономном режиме Android. Управляйте пользователями, проектами, полями и статусами на компьютере с основной базой.', 403);
    }
    else throw err('Это действие недоступно в автономном режиме Android. Управляйте пользователями, проектами, полями и статусами на компьютере с основной базой.', 403);
    if (result === undefined) throw err('Операция не поддерживается в автономном режиме', 404);
    state.server.now = ts;
    return result;
  };
})();
