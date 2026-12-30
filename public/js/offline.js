(function () {
  'use strict';
  const OB = window.Orbita;
  const KEY = 'orbita_offline_v1';
  const FORMAT = 'orbita-usb-sync', VERSION = 1;
  const TASK_KEYS = ['title', 'description', 'status_id', 'priority', 'assignee_ids', 'control_ids', 'start_date', 'due_date', 'planned_date', 'actual_date', 'estimate_minutes', 'spent_minutes', 'tags', 'type', 'custom', 'archived', 'show_gantt'];
  const NOTE_KEYS = ['title', 'body', 'color', 'pinned', 'event_at', 'task_id'];
  const EVENT_KEYS = ['title', 'description', 'location', 'start_at', 'end_at', 'all_day', 'color'];
  const PROJECT_KEYS = ['name', 'description', 'color', 'avatar', 'lead_id', 'start_date', 'end_date', 'archived'];
  // Разделы, которых не было до 1.3.0, 1.4.0, 1.5.0 и 1.6.0: в старых данных и снимках их нет.
  const NEW_LISTS = ['attachments', 'user_groups', 'group_members', 'project_groups', 'feedback', 'feedback_comments', 'task_links', 'notifications', 'notices', 'topics', 'topic_posts'];
  const COLLECTIONS = [
    { name: 'projects', entity: 'project', keys: PROJECT_KEYS },
    { name: 'tasks', entity: 'task', keys: TASK_KEYS },
    { name: 'notes', entity: 'note', keys: NOTE_KEYS },
    { name: 'events', entity: 'event', keys: EVENT_KEYS },
  ];
  const MAX_EXPORTS = 5;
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
    try { const raw = localStorage.getItem(KEY); if (!raw) return false; db = JSON.parse(raw); if (!db || !db.state || !db.identity) return false; state = db.state; upgradeData(db); upgradeClientIds(); return true; } catch { return false; }
  }
  /** Дополняет данные прежних версий: раньше у задачи был один исполнитель, а проекты на телефоне не менялись. */
  function withAssignees(t) { if (t && !t.assignee_ids && 'assignee_id' in t) t.assignee_ids = t.assignee_id ? [t.assignee_id] : []; }
  function upgradeState(st) {
    for (const k of NEW_LISTS) if (!Array.isArray(st[k])) st[k] = [];
    if (st.notices.length) { st.notifications = st.notifications.concat(st.notices).sort((a, b) => b.id - a.id); st.notices = []; }
    for (const t of st.tasks) { withAssignees(t); if (t.show_gantt === undefined) t.show_gantt = 1; }
    if (st.wiki_url === undefined) st.wiki_url = '';
    for (const p of st.projects) if (p.avatar === undefined) p.avatar = '';
  }
  function upgradeData(data) {
    upgradeState(data.state);
    if (!data.base) return;
    for (const t of Object.values(data.base.tasks || {})) { withAssignees(t); if (t.show_gantt == null) t.show_gantt = 1; }
    if (!data.base.projects) data.base.projects = Object.fromEntries(data.state.projects.map(p => [p.id, pick(p, PROJECT_KEYS)]));
    for (const e of data.exports || []) for (const x of e.changes.tasks || []) for (const v of [x.values, x.base]) { withAssignees(v); if (v && v.show_gantt == null) v.show_gantt = 1; }
  }
  // crypto.randomUUID недоступен на страницах content://, поэтому есть запасной вариант.
  function uuid() {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
    const b = crypto.getRandomValues(new Uint8Array(16)); b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
    const h = Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }
  function clientIdOf(entity, item) { return item._clientId || (item._clientId = `local-${entity}-${Math.abs(item.id)}`); }
  // Прежние версии нумеровали записи (local-task-1), и номера повторялись на разных телефонах.
  // Менять ID безопасно, только если запись ещё не выгружалась: иначе сервер создаст дубль.
  function upgradeClientIds() {
    if (db.lastExportAt || db.clientIdsUpgraded) return;
    for (const { name, entity } of COLLECTIONS) for (const x of state[name]) if (x.id < 0) x._clientId = `local-${entity}-${uuid()}`;
    db.clientIdsUpgraded = true;
  }
  function nextLocalId() { db.nextLocalId = (db.nextLocalId || 0) - 1; return db.nextLocalId; }
  function newPickTask(t) { const shallow = { ...t, custom: t.custom || {} }; return pick(shallow, TASK_KEYS); }
  function newPickNote(n) { return pick(n, NOTE_KEYS); }
  function newPickEvent(e) { return pick(e, EVENT_KEYS); }
  function makeBase(st) {
    const base = { projects: {}, tasks: {}, notes: {}, events: {}, taskUpdatedAt: {}, noteUpdatedAt: {}, eventUpdatedAt: {} };
    for (const p of st.projects) base.projects[p.id] = pick(p, PROJECT_KEYS);
    for (const t of st.tasks) { base.tasks[t.id] = newPickTask(t); base.taskUpdatedAt[t.id] = t.updated_at; }
    // Чужие заметки доступны только для чтения и обратно не отправляются.
    for (const n of st.notes) if (!n.shared_with_me) { base.notes[n.id] = newPickNote(n); base.noteUpdatedAt[n.id] = n.updated_at; }
    for (const e of st.events) { base.events[e.id] = newPickEvent(e); base.eventUpdatedAt[e.id] = e.updated_at; }
    return base;
  }
  function emptyDeleted() { return { tasks: [], notes: [], events: [], comments: [] }; }
  /** Запоминает удаление. Для новой записи — только если она уже попала в выгруженный пакет. */
  function trackDeletion(name, item, updatedAt) {
    const list = db.deleted[name] || (db.deleted[name] = []);
    if (item.id > 0) list.push({ id: item.id, base_updated_at: updatedAt || null });
    else if (item._clientId && (db.exports || []).some(e => (e.changes[name] || []).some(x => x.client_id === item._clientId))) list.push({ client_id: item._clientId });
  }
  function countChanges(pkg) { return Object.values(pkg.changes).reduce((n, list) => n + list.length, 0); }

  /**
   * Переносит на новый снимок всё, что сервер ещё не обработал.
   * Правки из пакета, на который пришёл ответ, считаются решёнными сервером; остальные остаются неотправленными.
   */
  function carryOver(prev, next, pkg) {
    const report = { kept: 0, dropped: [] };
    const from = prev.state, to = next.state, prevBase = prev.base || {}, exportsList = prev.exports || [];
    const result = pkg.result || null;
    const acked = result ? (result.exportId ? exportsList.find(e => e.id === result.exportId) : exportsList[exportsList.length - 1]) || null : null;
    const errored = new Set(((result && result.errors) || []).map(e => `${e.entity}:${e.id}`));
    const mappings = { ...(pkg.mappings || {}), ...((result && result.mappings) || {}) };
    const taskIds = new Map(); // временный ID задачи → серверный
    const keptTasks = new Set();
    const exportedCreate = (name, cid) => { for (const e of acked ? [acked] : exportsList) { const x = (e.changes[name] || []).find(i => i.client_id === cid); if (x) return x; } return null; };
    const removeTask = (id) => { to.comments = to.comments.filter(c => c.task_id !== id); to.history = to.history.filter(h => h.task_id !== id); };
    const copySideFields = (target, item, key) => {
      if (key === 'status_id') target.completed_at = item.completed_at;
      if (key === 'assignee_ids') { target.assigned_at = item.assigned_at; target.assignee_id = target.assignee_ids[0] || null; }
      if (key === 'status_id' || key === 'assignee_ids') refreshTaskAuto(target);
    };
    const remapTask = (id) => (id < 0 ? (taskIds.get(id) ?? (keptTasks.has(id) ? id : null)) : id);

    for (const { name, entity, keys } of COLLECTIONS) {
      const base = next.base[name], ackedItems = (acked && acked.changes[name]) || [];
      for (const item of from[name]) {
        const cur = pick({ ...item, custom: item.custom || {} }, keys);
        if (name === 'notes' && cur.task_id < 0) cur.task_id = remapTask(cur.task_id);
        const label = item.title || item.key || '';
        if (item.id < 0) {
          const cid = clientIdOf(entity, item), serverId = mappings[cid];
          if (serverId) {
            if (name === 'tasks') taskIds.set(item.id, serverId);
            const target = to[name].find(x => x.id === serverId); if (!target) continue;
            // Запись уже на сервере; переносим только то, что изменили после выгрузки.
            const sent = exportedCreate(name, cid); if (!sent) continue;
            let changed = false;
            for (const k of keys) {
              if (k === 'task_id' && sent.values[k] < 0) continue;
              if (same(cur[k], sent.values[k]) || same(cur[k], target[k])) continue;
              target[k] = clone(cur[k]); if (name === 'tasks') copySideFields(target, item, k); changed = true;
            }
            if (changed) report.kept++;
            continue;
          }
          const copy = { ...clone(item), ...(name === 'notes' ? { task_id: cur.task_id } : {}) };
          if (name === 'tasks') {
            const project = to.projects.find(p => p.id === item.project_id), statuses = to.statuses.filter(s => s.project_id === item.project_id);
            if (!project || !statuses.length) { report.dropped.push(label); continue; }
            if (!statuses.some(s => s.id === item.status_id)) copy.status_id = statuses.sort((a, b) => a.position - b.position || a.id - b.id)[0].id;
            // Номер, занятый на телефоне, мог достаться другой задаче на сервере.
            copy.number = project.next_task_number; copy.key = `${project.key}-${copy.number}`; project.next_task_number++;
            keptTasks.add(item.id);
          }
          to[name].push(copy); report.kept++;
          continue;
        }
        const old = (prevBase[name] || {})[item.id]; if (!old) continue;
        const sent = ackedItems.find(x => x.id === item.id && x.operation !== 'delete' && !errored.has(`${entity}:${item.id}`));
        const target = to[name].find(x => x.id === item.id);
        // Опорное значение: то, о котором сервер уже знает от этого телефона.
        const ref = (o, s, b) => (s !== undefined && !same(s, b) ? s : o);
        let changed = false;
        for (const k of keys) {
          if (k === 'custom') {
            const oc = old.custom || {}, cc = cur.custom || {}, sc = (sent && sent.values.custom) || {}, bc = (sent && sent.base.custom) || {};
            for (const ck of Object.keys(cc)) {
              const r = ref(oc[ck], sc[ck], bc[ck]);
              if (same(cc[ck], r)) continue;
              if (!target) { changed = true; continue; }
              if (same(target.custom[ck], cc[ck])) continue;
              target.custom[ck] = clone(cc[ck]); base[item.id].custom[ck] = r === undefined ? null : clone(r); changed = true;
            }
            continue;
          }
          const r = ref(old[k], sent ? sent.values[k] : undefined, sent ? sent.base[k] : undefined);
          if (same(cur[k], r)) continue;
          if (!target) { changed = true; continue; }
          if (same(target[k], cur[k])) continue;
          target[k] = clone(cur[k]); base[item.id][k] = r === undefined ? null : clone(r); changed = true;
          if (name === 'tasks') copySideFields(target, item, k);
        }
        if (changed && target) report.kept++;
        else if (changed) report.dropped.push(label);
      }
      for (const d of (prev.deleted && prev.deleted[name]) || []) {
        if (d.client_id && !mappings[d.client_id]) { next.deleted[name].push(d); continue; }
        if (d.id && ackedItems.some(x => x.id === d.id && x.operation === 'delete')) continue; // решение уже принял сервер
        const id = d.id || mappings[d.client_id]; const idx = to[name].findIndex(x => x.id === id); if (idx < 0) continue;
        next.deleted[name].push({ id, base_updated_at: d.id ? d.base_updated_at : to[name][idx].updated_at });
        to[name].splice(idx, 1); if (name === 'tasks') removeTask(id);
        report.kept++;
      }
    }

    for (const c of from.comments) {
      if (c.id > 0 || mappings[clientIdOf('comment', c)]) continue;
      const taskId = remapTask(c.task_id);
      if (!taskId || !to.tasks.some(t => t.id === taskId)) { report.dropped.push('комментарий: ' + c.body.slice(0, 60)); continue; }
      to.comments.push({ ...clone(c), task_id: taskId }); report.kept++;
    }
    // Обращения и комментарии к ним с телефона только добавляются.
    const feedbackIds = new Map();
    for (const f of from.feedback) {
      if (f.id > 0) continue;
      const serverId = mappings[clientIdOf('feedback', f)];
      feedbackIds.set(f.id, serverId || f.id);
      if (!serverId) { to.feedback.unshift(clone(f)); report.kept++; }
    }
    for (const c of from.feedback_comments) {
      if (c.id > 0 || mappings[clientIdOf('feedback_comment', c)]) continue;
      const parent = c.feedback_id < 0 ? feedbackIds.get(c.feedback_id) : c.feedback_id;
      if (!to.feedback.some(f => f.id === parent)) { report.dropped.push('комментарий: ' + c.body.slice(0, 60)); continue; }
      to.feedback_comments.push({ ...clone(c), feedback_id: parent }); report.kept++;
    }
    for (const p of from.topic_posts) {
      if (p.id > 0 || mappings[clientIdOf('topic_post', p)]) continue;
      if (!to.topics.some(t => t.id === p.topic_id && !t.closed_at)) { report.dropped.push('комментарий: ' + p.body.slice(0, 60)); continue; }
      to.topic_posts.push(clone(p)); report.kept++;
    }
    const ackedComments = (acked && acked.changes.comments) || [];
    for (const d of (prev.deleted && prev.deleted.comments) || []) {
      if (d.client_id && !mappings[d.client_id]) { next.deleted.comments.push(d); continue; }
      if (d.id && ackedComments.some(x => x.id === d.id)) continue;
      const id = d.id || mappings[d.client_id]; const idx = to.comments.findIndex(x => x.id === id); if (idx < 0) continue;
      to.comments.splice(idx, 1); next.deleted.comments.push({ id, base_updated_at: null }); report.kept++;
    }
    to.history = from.history.filter(h => keptTasks.has(h.task_id)).concat(to.history);
    // Ответ мог прийти на более ранний пакет: более поздние выгрузки ещё могут быть обработаны.
    next.exports = acked ? exportsList.slice(exportsList.indexOf(acked) + 1) : exportsList;
    return report;
  }

  const offline = OB.offline = {
    init() { if (load()) { OB.state = state; return true; } return false; },
    getState() { return state; },
    getInfo() {
      if (!db) return { loaded: false };
      let cnt = 0;
      try { const pkg = offline.exportChanges(); cnt = countChanges(pkg); } catch { /* ignore */ }
      return { loaded: true, identity: db.identity, pending: cnt, lastImportAt: db.identity.importedAt, lastExportAt: db.lastExportAt, lastResult: db.lastResult || null, baseUpdatedAt: db.base?.taskUpdatedAt || {} };
    },
    pendingCount() { try { return countChanges(offline.exportChanges()); } catch { return 0; } },
    reset() { try { localStorage.removeItem(KEY); } catch { /* ignore */ } db = null; state = null; },
    importSnapshot(pkg, { discard = false } = {}) {
      if (!pkg || pkg.format !== FORMAT) throw err('Это не файл синхронизации «Орбиты». Выберите файл .orbitasync, созданный в Windows-версии.');
      if (pkg.version !== VERSION) throw err('Версия файла синхронизации не поддерживается этой версией приложения.');
      if (pkg.kind !== 'snapshot') throw err('Нужен файл-снимок с компьютера (snapshot), а не пакет изменений.');
      const d = pkg.data || {};
      if (!Array.isArray(d.tasks) || !Array.isArray(d.users) || !Array.isArray(d.projects)) throw err('Файл синхронизации повреждён: отсутствуют обязательные данные.');
      const me = d.users.find(u => u.id === Number(pkg.userId));
      if (!me) throw err('В файле не найден пользователь, для которого он создан.');
      // Правки можно перенести только на снимок той же базы и того же пользователя.
      const prev = db;
      const sameOwner = !!prev && prev.identity.userId === Number(pkg.userId) && (!prev.identity.serverId || !pkg.serverId || prev.identity.serverId === pkg.serverId);
      if (prev && !sameOwner && !discard && offline.pendingCount()) throw err('Файл относится к другому пользователю или другой базе, а на телефоне есть неотправленные изменения.', 409);
      const prevLocal = db && db.state ? { dashboards: db.state.dashboards || [], reports: db.state.reports || [] } : { dashboards: [], reports: [] };
      const newState = clone({
        server: { name: 'Орбита', version: OB.VERSION, now: now(), offline: true },
        me: { ...me, impersonated_by: null, prefs: { ...d.settings?.prefs, ...(sameOwner ? prev.prefs : {}) } }, wiki_url: d.settings?.wiki_url || '',
        users: d.users || [], departments: d.departments || [], department_members: d.department_members || [],
        projects: d.projects || [], project_members: d.project_members || [], statuses: d.statuses || [], fields: d.fields || [],
        tasks: d.tasks || [], comments: d.comments || [], history: d.history || [], boards: d.boards || [], sprints: d.sprints || [],
        dashboards: prevLocal.dashboards || [], reports: prevLocal.reports || [], notes: (d.notes || []).concat(d.shared_notes || []), events: d.events || [],
        ...Object.fromEntries(NEW_LISTS.map(k => [k, d[k] || []])),
      });
      upgradeState(newState);
      const oldNext = db ? (db.nextLocalId || 0) : 0;
      const next = { format: FORMAT, version: VERSION, identity: { userId: Number(pkg.userId), username: pkg.username || me.username, deviceId: pkg.deviceId || 'android', serverId: pkg.serverId || null, serverCursor: Number(pkg.serverCursor) || 0, importedAt: now() }, state: newState, lastExportAt: null, lastResult: pkg.result || null, nextLocalId: oldNext, deleted: emptyDeleted(), exports: [], clientIdsUpgraded: true };
      if (sameOwner) next.prefs = prev.prefs;
      next.base = makeBase(newState);
      const report = sameOwner && !discard ? carryOver(prev, next, pkg) : { kept: 0, dropped: [] };
      db = next; state = newState;
      // Если снимок не поместился в память телефона, продолжаем работать с прежними данными.
      try { save(); } catch (e) { db = prev; state = prev ? prev.state : null; throw e; }
      OB.state = state;
      if (OB.log) OB.log.info(`Импорт: задач ${state.tasks.length}, сохранено правок ${report.kept}, не перенесено ${report.dropped.length}`);
      return { state, result: pkg.result || null, kept: report.kept, dropped: report.dropped };
    },
    exportChanges() {
      if (!db || !state) throw err('Нет загруженных данных для экспорта.');
      const pkg = {
        format: FORMAT, version: VERSION, kind: 'changes', userId: db.identity.userId, username: db.identity.username,
        deviceId: db.identity.deviceId, serverId: db.identity.serverId || undefined, exportId: uuid(), generatedAt: now(), serverCursor: db.identity.serverCursor, changes: { projects: [], tasks: [], notes: [], events: [], comments: [], feedback: [], feedback_comments: [], topic_posts: [] },
      };
      const taskRef = (id) => { const t = id < 0 ? state.tasks.find(x => x.id === id) : null; return t ? { task_client_id: clientIdOf('task', t) } : {}; };
      const base = db.base || { tasks: {}, notes: {}, events: {} };
      // Первого исполнителя передаём и в прежнем поле: его понимает сервер до 1.3.0.
      const legacy = (x) => ({ ...x, assignee_id: (x.assignee_ids || [])[0] || null });
      for (const p of state.projects) {
        const b = (base.projects || {})[p.id], cur = pick(p, PROJECT_KEYS);
        if (b && PROJECT_KEYS.some(k => !same(b[k], cur[k]))) pkg.changes.projects.push({ id: p.id, base: b, values: cur });
      }
      for (const t of state.tasks) {
        if (t.id < 0) {
          const values = legacy(newPickTask(t)); values.project_id = t.project_id;
          pkg.changes.tasks.push({ client_id: clientIdOf('task', t), values });
        } else {
          const b = base.tasks[t.id]; if (!b) continue; const cur = newPickTask(t);
          let changed = false; for (const k of TASK_KEYS) if (!same(b[k], cur[k])) { changed = true; break; }
          if (changed) pkg.changes.tasks.push({ id: t.id, base: legacy(b), values: legacy(cur), base_updated_at: base.taskUpdatedAt?.[t.id] || null });
        }
      }
      for (const d of (db.deleted?.tasks || [])) if (d.id) pkg.changes.tasks.push({ id: d.id, operation: 'delete', base_updated_at: d.base_updated_at || null });
      for (const n of state.notes) {
        if (n.id < 0) pkg.changes.notes.push({ client_id: clientIdOf('note', n), values: newPickNote(n), ...taskRef(n.task_id) });
        else { const b = base.notes[n.id]; if (!b) continue; const cur = newPickNote(n); let changed = false; for (const k of NOTE_KEYS) if (!same(b[k], cur[k])) { changed = true; break; } if (changed) pkg.changes.notes.push({ id: n.id, base: b, values: cur, base_updated_at: base.noteUpdatedAt?.[n.id] || null, ...taskRef(n.task_id) }); }
      }
      for (const d of (db.deleted?.notes || [])) if (d.id) pkg.changes.notes.push({ id: d.id, operation: 'delete', base_updated_at: d.base_updated_at || null });
      for (const e of state.events) {
        if (e.id < 0) pkg.changes.events.push({ client_id: clientIdOf('event', e), values: newPickEvent(e) });
        else { const b = base.events[e.id]; if (!b) continue; const cur = newPickEvent(e); let changed = false; for (const k of EVENT_KEYS) if (!same(b[k], cur[k])) { changed = true; break; } if (changed) pkg.changes.events.push({ id: e.id, base: b, values: cur, base_updated_at: base.eventUpdatedAt?.[e.id] || null }); }
      }
      for (const d of (db.deleted?.events || [])) if (d.id) pkg.changes.events.push({ id: d.id, operation: 'delete', base_updated_at: d.base_updated_at || null });
      for (const c of state.comments) if (c.id < 0) pkg.changes.comments.push({ client_id: clientIdOf('comment', c), task_id: c.task_id, ...taskRef(c.task_id), values: { body: c.body } });
      for (const d of (db.deleted?.comments || [])) if (d.id) pkg.changes.comments.push({ id: d.id, operation: 'delete' });
      for (const f of state.feedback) if (f.id < 0) pkg.changes.feedback.push({ client_id: clientIdOf('feedback', f), values: { kind: f.kind, priority: f.priority, title: f.title, body: f.body } });
      for (const c of state.feedback_comments) if (c.id < 0) {
        const parent = c.feedback_id < 0 ? state.feedback.find(f => f.id === c.feedback_id) : null;
        pkg.changes.feedback_comments.push({ client_id: clientIdOf('feedback_comment', c), feedback_id: c.feedback_id, ...(parent ? { feedback_client_id: clientIdOf('feedback', parent) } : {}), values: { body: c.body } });
      }
      for (const p of state.topic_posts) if (p.id < 0) pkg.changes.topic_posts.push({ client_id: clientIdOf('topic_post', p), topic_id: p.topic_id, values: { body: p.body } });
      return clone(pkg);
    },
    /** Запоминает выгруженный пакет, чтобы отличить в ответе уже обработанные правки от более поздних. */
    markExported(pkg) {
      if (!db) return;
      db.lastExportAt = now();
      if (pkg && OB.log) OB.log.info(`Выгрузка: изменений ${countChanges(pkg)}`);
      if (pkg) db.exports = [...(db.exports || []), { id: pkg.exportId, changes: pkg.changes }].slice(-MAX_EXPORTS);
      save();
    },
  };

  // ---------- offline HTTP-like request layer ----------
  function findIndex(arr, id) { return arr.findIndex(x => x.id === Number(id)); }
  function num(v) { return v === '' || v === null || v === undefined ? null : Number(v); }
  // Сервер всё равно проверит права, но отказ лучше показать сразу, а не после обмена.
  function requireWrite(pid) { if (!OB.canEdit(pid)) throw err('У вас роль «Читатель»: можно только просматривать', 403); }
  function assigneesFrom(b, current = []) {
    if (b.assignee_ids !== undefined) return [...new Set((b.assignee_ids || []).map(Number).filter(Boolean))];
    if (b.assignee_id === undefined) return undefined;
    const id = num(b.assignee_id), rest = current.slice(1).filter(x => x !== id); return id ? [id, ...rest] : rest;
  }
  function patchProject(id, b) {
    const p = state.projects.find(x => x.id === id); if (!p) throw err('Проект не найден', 404);
    if (!OB.canEditProject(id)) throw err('Недостаточно прав для управления проектом', 403);
    if (b.name !== undefined && !String(b.name).trim()) throw err('Поле «Название проекта» обязательно');
    for (const k of PROJECT_KEYS) if (b[k] !== undefined) p[k] = k === 'archived' ? (b[k] ? 1 : 0) : k === 'name' ? String(b[k]).trim() : b[k];
    p.updated_at = now(); save(); return { ok: true };
  }
  function createFeedback(b) {
    const title = String(b.title || '').trim(); if (!title) throw err('Поле «Суть обращения» обязательно');
    const ts = now(), id = nextLocalId();
    state.feedback.unshift({ id, _clientId: 'local-feedback-' + uuid(), user_id: state.me.id, user_name: state.me.display_name, kind: b.kind, priority: b.priority, title, body: String(b.body || '').trim(), status: 'open', created_at: ts, updated_at: ts, completed_at: null });
    save(); return { id };
  }
  function commentFeedback(id, b) {
    if (!state.feedback.some(f => f.id === id)) throw err('Обращение не найдено', 404);
    const body = String(b.body || '').trim(); if (!body) throw err('Комментарий пуст');
    const cid = nextLocalId();
    state.feedback_comments.push({ id: cid, _clientId: 'local-feedback_comment-' + uuid(), feedback_id: id, user_id: state.me.id, user_name: state.me.display_name, body, created_at: now() });
    save(); return { id: cid };
  }
  function commentTopic(id, b) {
    const t = state.topics.find(x => x.id === id); if (!t) throw err('Тема не найдена', 404);
    if (t.closed_at) throw err('Тема в архиве: она доступна только для чтения');
    const body = String(b.body || '').trim(); if (!body || b.poll) throw err(b.poll ? 'Опросы создаются на компьютере' : 'Комментарий пуст');
    const pid = nextLocalId();
    state.topic_posts.push({ id: pid, _clientId: 'local-topic_post-' + uuid(), topic_id: id, user_id: state.me.id, user_name: state.me.display_name, body, poll: null, images: [], reactions: [], created_at: now() });
    save(); return { id: pid };
  }
  /** Менять с телефона можно только то, что ещё не ушло на компьютер. */
  function localIndex(list, id) {
    const i = list.findIndex(x => x.id === id); if (i < 0) throw err('Запись не найдена', 404);
    if (id > 0) throw err('Эта запись уже есть на компьютере — изменить или удалить её можно там.', 403);
    return i;
  }
  function requireTask(id) { const t = state.tasks.find(x => x.id === Number(id)); if (!t) throw err('Задача не найдена', 404); return t; }
  function historyPush(taskId, field, oldValue, newValue) { state.history.unshift({ id: nextLocalId(), task_id: taskId, user_id: state.me.id, field, old_value: oldValue == null ? null : (typeof oldValue === 'string' ? oldValue : JSON.stringify(oldValue)), new_value: newValue == null ? null : (typeof newValue === 'string' ? newValue : JSON.stringify(newValue)), created_at: now() }); }
  function refreshTaskAuto(t) { t.auto_elapsed_minutes = t.assigned_at && t.completed_at ? Math.max(0, Math.round((new Date(t.completed_at) - new Date(t.assigned_at)) / 60000)) : null; }
  function cleanCustomForTask(pid, incoming) {
    const fields = OB.projectFields(pid).filter(f => !f.builtin); const out = {}; if (!incoming || typeof incoming !== 'object') return out;
    for (const [k, v] of Object.entries(incoming)) { const f = fields.find(x => x.key === k); if (!f) continue; out[k] = v; }
    return out;
  }

  function withDefaults(pid, custom) {
    for (const f of OB.projectFields(pid)) if (!f.builtin && !(f.key in custom)) { const v = OB.fieldDefault(f); if (v !== undefined) custom[f.key] = v; }
    return custom;
  }

  function createTask(body) {
    const pid = Number(body.project_id); const p = state.projects.find(x => x.id === pid); if (!p) throw err('Проект не найден'); requireWrite(pid);
    const title = String(body.title || '').trim(); if (!title) throw err('Поле «Название задачи» обязательно');
    const statuses = state.statuses.filter(s => s.project_id === pid).sort((a, b) => a.position - b.position || a.id - b.id);
    if (!statuses.length) throw err('В проекте нет статусов');
    const s = body.status_id ? statuses.find(x => x.id === Number(body.status_id)) : statuses[0]; if (!s) throw err('Статус не принадлежит проекту');
    const ts = now(); const numNext = (p.next_task_number || (Math.max(0, ...state.tasks.filter(t => t.project_id === pid).map(t => t.number || 0)) + 1)); p.next_task_number = numNext + 1; p.updated_at = ts;
    const chosen = (body.control_ids || []).map(Number).filter(Boolean), control = chosen.length ? chosen : OB.defaultControl(pid), full = control.length ? control.includes(state.me.id) || p.owner_id === state.me.id : OB.canEditProject(pid);
    const review = s.category === 'done' && !full ? reviewStatus(pid) : null, target = review || s;
    const id = nextLocalId(); const assignees = assigneesFrom(body) || []; const done = target.category === 'done';
    const task = {
      id, _clientId: 'local-task-' + uuid(), project_id: pid, number: numNext, key: `${p.key}-${numNext}`, title, description: String(body.description || ''),
      status_id: target.id, control_ids: control, can_edit: full, priority: ['low', 'normal', 'high', 'critical'].includes(body.priority) ? body.priority : 'normal', assignee_id: assignees[0] || null, assignee_ids: assignees, reporter_id: state.me.id, visibility: 'project', viewer_user_ids: [], viewer_group_ids: [],
      start_date: body.start_date || null, due_date: body.due_date || null, planned_date: body.planned_date || null, actual_date: (full && body.actual_date) || (done ? today() : null),
      assigned_at: assignees.length ? ts : null, completed_at: done ? ts : null, estimate_minutes: Number(body.estimate_minutes) || 0, spent_minutes: Number(body.spent_minutes) || 0,
      tags: Array.isArray(body.tags) ? body.tags : String(body.tags || '').split(',').map(x => x.trim()).filter(Boolean), type: body.type || 'task', custom: withDefaults(pid, cleanCustomForTask(pid, body.custom)),
      position: Math.max(0, ...state.tasks.filter(t => t.project_id === pid && t.status_id === target.id).map(t => Number(t.position) || 0)) + 1024, parent_id: null, archived: 0, show_gantt: body.show_gantt === undefined || body.show_gantt ? 1 : 0, created_at: ts, updated_at: ts,
      auto_elapsed_minutes: null,
    };
    refreshTaskAuto(task);
    for (const assignee of assignees) if (!OB.projectMembers(pid).some(m => m.user_id === assignee) && !state.project_members.some(m => m.project_id === pid && m.user_id === assignee)) { state.project_members.push({ project_id: pid, user_id: assignee, role: 'member' }); if (!state.department_members.some(m => m.department_id === p.department_id && m.user_id === assignee)) state.department_members.push({ department_id: p.department_id, user_id: assignee }); }
    state.tasks.push(task); historyPush(id, 'created', null, task.key); save();
    return task;
  }
  /** Статус проверки. Если его в проекте нет, задачу переведёт сервер: он создаст статус при обмене. */
  function reviewStatus(pid) { return state.statuses.filter(s => s.project_id === pid && s.review && s.category !== 'done').sort((a, b) => a.position - b.position)[0] || null; }
  function patchTask(id, b) {
    const t = requireTask(id); requireWrite(t.project_id); const ts = now(); let review = false;
    if (t.can_edit === false && Object.keys(b).some(k => !['status_id', 'position', 'base'].includes(k))) throw err('Вы можете менять только статус задачи: остальные поля меняет пользователь из поля «Контроль»', 403);
    if (b.control_ids !== undefined && !b.control_ids.length) throw err('В поле «Контроль» должен остаться хотя бы один пользователь');
    const set = (field, value) => { if (norm(t[field]) === norm(value)) return false; historyPush(id, field, t[field], value); t[field] = value; return true; };
    if (b.title !== undefined) { const v = String(b.title).trim(); if (!v) throw err('Название задачи не может быть пустым'); set('title', v); }
    if (b.description !== undefined) set('description', String(b.description || ''));
    if (b.status_id !== undefined) {
      let ns = state.statuses.find(s => s.id === Number(b.status_id) && s.project_id === t.project_id); if (!ns) throw err('Статус не принадлежит проекту');
      const os = state.statuses.find(s => s.id === t.status_id);
      if (t.can_edit === false && ns.category === 'done' && os?.category !== 'done') { const r = reviewStatus(t.project_id); if (r) { ns = r; review = true; } }
      set('status_id', ns.id);
      if (ns.category === 'done' && os?.category !== 'done') { t.completed_at = ts; historyPush(id, 'completed_at', null, ts); if (!t.actual_date) { t.actual_date = today(); historyPush(id, 'actual_date', null, t.actual_date); } }
      if (ns.category !== 'done' && os?.category === 'done') { historyPush(id, 'completed_at', t.completed_at, null); t.completed_at = null; set('actual_date', null); }
    }
    if (b.priority !== undefined) { if (!OB.PRIORITIES[b.priority]) throw err('Некорректный приоритет'); set('priority', b.priority); }
    if (b.type !== undefined) set('type', b.type);
    const old = t.assignee_ids, ids = assigneesFrom(b, old);
    if (ids && !same(ids, old)) {
      if (old.length <= 1 && ids.length <= 1) historyPush(id, 'assignee_id', t.assignee_id, ids[0]); else historyPush(id, 'assignee_ids', old, ids);
      t.assignee_ids = ids; t.assignee_id = ids[0] || null;
      if (!ids.some(x => old.includes(x))) { t.assigned_at = ids.length ? ts : null; historyPush(id, 'assigned_at', null, t.assigned_at); }
    }
    if (b.control_ids !== undefined && set('control_ids', b.control_ids.map(Number))) t.can_edit = t.control_ids.includes(state.me.id) || OB.project(t.project_id)?.owner_id === state.me.id;
    for (const k of ['start_date', 'due_date', 'planned_date', 'actual_date']) if (b[k] !== undefined) set(k, b[k] || null);
    if (b.estimate_minutes !== undefined) set('estimate_minutes', Number(b.estimate_minutes) || 0);
    if (b.spent_minutes !== undefined) set('spent_minutes', Number(b.spent_minutes) || 0);
    if (b.position !== undefined && Number.isFinite(Number(b.position))) set('position', Number(b.position));
    if (b.archived !== undefined) set('archived', b.archived ? 1 : 0);
    if (b.show_gantt !== undefined) set('show_gantt', b.show_gantt ? 1 : 0);
    if (b.tags !== undefined) set('tags', Array.isArray(b.tags) ? b.tags : String(b.tags).split(',').map(x => x.trim()).filter(Boolean));
    if (b.custom !== undefined) { const current = { ...(t.custom || {}) }; const changes = cleanCustomForTask(t.project_id, b.custom); for (const [k, v] of Object.entries(changes)) { if (norm(current[k]) !== norm(v)) { historyPush(id, 'custom.' + k, current[k], v); current[k] = v; } } t.custom = current; }
    refreshTaskAuto(t); t.updated_at = ts; save(); return { ok: true, review };
  }
  function deleteTask(id) {
    const t = requireTask(id); requireWrite(t.project_id); if (!(t.can_edit === undefined ? t.reporter_id === state.me.id : t.can_edit || OB.canEditProject(t.project_id))) throw err('Удалить задачу может пользователь из поля «Контроль», руководитель проекта или администратор', 403);
    const idx = findIndex(state.tasks, id); const removed = state.tasks[idx];
    state.tasks.splice(idx, 1); state.comments = state.comments.filter(c => c.task_id !== t.id); state.history = state.history.filter(h => h.task_id !== t.id);
    trackDeletion('tasks', removed, db.base.taskUpdatedAt?.[removed.id]);
    if (removed.id < 0) for (const n of state.notes) if (n.task_id === removed.id) n.task_id = null;
    save(); return { ok: true };
  }
  function createNote(b) {
    const title = String(b.title || '').trim(); if (!title) throw err('Поле «Заголовок заметки» обязательно'); const ts = now(); const id = nextLocalId();
    const n = { id, _clientId: 'local-note-' + uuid(), user_id: state.me.id, task_id: num(b.task_id), title, body: String(b.body || ''), color: b.color || '#fff7d6', pinned: !!b.pinned, event_at: b.event_at || null, created_at: ts, updated_at: ts };
    state.notes.unshift(n); save(); return { id };
  }
  function patchNote(id, b) {
    const n = state.notes.find(x => x.id === Number(id)); if (!n) throw err('Заметка не найдена', 404); if (n.shared_with_me) throw err('Это заметка другого пользователя: её можно только читать', 403); const ts = now();
    if (b.title !== undefined) { const v = String(b.title).trim(); if (!v) throw err('Заголовок заметки обязателен'); n.title = v; }
    for (const k of ['body', 'color', 'event_at']) if (b[k] !== undefined) n[k] = b[k];
    if (b.pinned !== undefined) n.pinned = !!b.pinned; if (b.task_id !== undefined) n.task_id = num(b.task_id);
    n.updated_at = ts; save(); return { ok: true };
  }
  function deleteNote(id) {
    const idx = state.notes.findIndex(x => x.id === Number(id)); if (idx < 0) throw err('Заметка не найдена', 404); const n = state.notes[idx]; if (n.shared_with_me) throw err('Это заметка другого пользователя: её можно только читать', 403); state.notes.splice(idx, 1);
    trackDeletion('notes', n, db.base.noteUpdatedAt?.[n.id]); save(); return { ok: true };
  }
  function createEvent(b) {
    const title = String(b.title || '').trim(); if (!title) throw err('Укажите название события'); if (!b.start_at) throw err('Укажите дату и время события'); const ts = now(); const id = nextLocalId();
    const e = { id, _clientId: 'local-event-' + uuid(), user_id: state.me.id, title, description: String(b.description || ''), location: String(b.location || ''), start_at: b.start_at, end_at: b.end_at || null, all_day: !!b.all_day, color: b.color || '#0d9488', created_at: ts, updated_at: ts };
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
    trackDeletion('events', e, db.base.eventUpdatedAt?.[e.id]); save(); return { ok: true };
  }

  offline.request = async function (method, path, body) {
    if (!state) throw err('Автономные данные не загружены. Импортируйте файл синхронизации с компьютера.', 401);
    const m = method.toUpperCase(); const ts = now();
    const route = (re, fn) => { const match = path.match(re); if (!match) return undefined; return fn(...match.slice(1)); };
    let result;
    if (m === 'GET' && path === '/api/state') result = state;
    else if (m === 'GET') result = route(/^\/api\/tasks\/(-?\d+)\/history$/, id => ({ history: state.history.filter(h => h.task_id === Number(id)) }));
    else if (m === 'POST' && path === '/api/auth/logout') result = { ok: true };
    else if (m === 'POST') {
      if (path === '/api/tasks') result = createTask(body || {});
      else if (path === '/api/notifications/read') { for (const n of state.notifications) if (!n.read_at && (!body.ids || body.ids.includes(n.id))) n.read_at = ts; save(); result = { ok: true }; }
      else if (path === '/api/notes') result = createNote(body || {});
      else if (path === '/api/events') result = createEvent(body || {});
      else if (path === '/api/feedback') result = createFeedback(body || {});
      else if (/^\/api\/feedback\/-?\d+\/comments$/.test(path)) result = commentFeedback(Number(path.split('/')[3]), body || {});
      else if (/^\/api\/topics\/\d+\/posts$/.test(path)) result = commentTopic(Number(path.split('/')[3]), body || {});
      else if (path === '/api/dashboards') { const id = nextLocalId(); state.dashboards.push({ id, owner_id: state.me.id, name: String(body.name || 'Моя панель'), shared: false, widgets: clone(body.widgets || []), created_at: ts, updated_at: ts }); save(); result = { id }; }
      else if (path === '/api/reports') { const id = nextLocalId(); state.reports.push({ id, owner_id: state.me.id, name: String(body.name || 'Отчёт'), shared: false, config: clone(body.config || {}), created_at: ts, updated_at: ts }); save(); result = { id }; }
      else result = route(/^\/api\/tasks\/(-?\d+)\/comments$/, id => { const t = requireTask(Number(id)); requireWrite(t.project_id); const txt = String((body || {}).body || '').trim(); if (!txt) throw err('Комментарий пуст'); const cid = nextLocalId(); state.comments.push({ id: cid, _clientId: 'local-comment-' + uuid(), task_id: t.id, user_id: state.me.id, body: txt, created_at: ts, updated_at: ts }); historyPush(t.id, 'comment', null, txt.slice(0, 200)); t.updated_at = ts; save(); return { id: cid }; });
      if (result === undefined) throw err('Это действие недоступно в автономном режиме Android. Управляйте пользователями, проектами, полями и статусами на компьютере с основной базой.', 403);
    } else if (m === 'PATCH') {
      result = route(/^\/api\/tasks\/(-?\d+)$/, id => patchTask(Number(id), body || {}));
      if (path === '/api/me/prefs') { db.prefs = { ...db.prefs, ...body }; state.me.prefs = { ...state.me.prefs, ...body }; save(); result = { ok: true, prefs: state.me.prefs }; }
      if (result === undefined) result = route(/^\/api\/projects\/(\d+)$/, id => patchProject(Number(id), body || {}));
      if (result === undefined) result = route(/^\/api\/feedback\/(-?\d+)$/, id => { const f = state.feedback[localIndex(state.feedback, Number(id))]; for (const k of ['kind', 'priority', 'title', 'body']) if (body[k] !== undefined) f[k] = body[k]; save(); return { ok: true }; });
      if (result === undefined) result = route(/^\/api\/notes\/(-?\d+)$/, id => patchNote(Number(id), body || {}));
      if (result === undefined) result = route(/^\/api\/events\/(-?\d+)$/, id => patchEvent(Number(id), body || {}));
      if (result === undefined) result = route(/^\/api\/dashboards\/(-?\d+)$/, id => { const d = state.dashboards.find(x => x.id === Number(id)); if (!d) throw err('Панель не найдена', 404); if (body.name !== undefined) d.name = String(body.name); if (body.widgets !== undefined) d.widgets = clone(body.widgets); if (body.shared) throw err('Общие панели может публиковать только администратор', 403); d.updated_at = ts; save(); return { ok: true }; });
      if (result === undefined) result = route(/^\/api\/reports\/(-?\d+)$/, id => { const r = state.reports.find(x => x.id === Number(id)); if (!r) throw err('Отчёт не найден', 404); if (body.name !== undefined) r.name = String(body.name); if (body.config !== undefined) r.config = clone(body.config); if (body.shared) throw err('Общие отчёты может публиковать только администратор', 403); r.updated_at = ts; save(); return { ok: true }; });
      if (result === undefined) throw err('Это действие недоступно в автономном режиме Android. Управляйте пользователями, проектами, полями и статусами на компьютере с основной базой.', 403);
    } else if (m === 'DELETE') {
      result = route(/^\/api\/tasks\/(-?\d+)$/, id => deleteTask(Number(id)));
      if (result === undefined) result = route(/^\/api\/feedback\/(-?\d+)$/, id => { const n = Number(id); state.feedback.splice(localIndex(state.feedback, n), 1); state.feedback_comments = state.feedback_comments.filter(c => c.feedback_id !== n); save(); return { ok: true }; });
      if (result === undefined) result = route(/^\/api\/feedback-comments\/(-?\d+)$/, id => { state.feedback_comments.splice(localIndex(state.feedback_comments, Number(id)), 1); save(); return { ok: true }; });
      if (result === undefined) result = route(/^\/api\/topic-posts\/(-?\d+)$/, id => { state.topic_posts.splice(localIndex(state.topic_posts, Number(id)), 1); save(); return { ok: true }; });
      if (result === undefined) result = route(/^\/api\/comments\/(-?\d+)$/, id => { const idx = state.comments.findIndex(c => c.id === Number(id)); if (idx < 0) throw err('Комментарий не найден', 404); if (state.comments[idx].user_id !== state.me.id) throw err('Можно удалить только свой комментарий', 403); const [removed] = state.comments.splice(idx, 1); trackDeletion('comments', removed); save(); return { ok: true }; });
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
