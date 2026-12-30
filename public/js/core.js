(function () {
  'use strict';
  const OB = window.Orbita = window.Orbita || {};
  OB.VERSION = '1.7.0';
  OB.views = OB.views || {};
  OB.icon = OB.icon || function () { return ''; };
  OB.state = null;
  OB.publicInfo = null;
  OB.mode = 'server';
  OB.token = null;
  OB.deviceId = (function () {
    try { return localStorage.getItem('orbita_device') || (crypto.randomUUID ? crypto.randomUUID() : 'dev-' + Math.random().toString(36).slice(2)); } catch { return 'dev-' + Math.random().toString(36).slice(2); }
  })();
  try { localStorage.setItem('orbita_device', OB.deviceId); } catch { /* ignore */ }

  OB.esc = function (value) {
    if (value === null || value === undefined) return '';
    return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  };
  OB.hexToRgba = function (hex, alpha) {
    if (!/^#[0-9a-f]{6}$/i.test(hex || '')) return `rgba(99,102,241,${alpha})`;
    return `rgba(${parseInt(hex.slice(1, 3), 16)},${parseInt(hex.slice(3, 5), 16)},${parseInt(hex.slice(5, 7), 16)},${alpha})`;
  };
  OB.uid = function (prefix = 'id') { return prefix + '-' + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-3); };
  OB.debounce = function (fn, ms = 250) { let t; return function (...args) { clearTimeout(t); t = setTimeout(() => fn.apply(this, args), ms); }; };
  OB.sleep = (ms) => new Promise(r => setTimeout(r, ms));

  // Dates are stored as YYYY-MM-DD; treat them as local calendar dates, not UTC instants.
  OB.parseDate = function (s) {
    if (!s) return null;
    if (s instanceof Date) return s;
    const str = String(s);
    if (/^\d{4}-\d{2}-\d{2}$/.test(str)) { const [y, m, d] = str.split('-').map(Number); return new Date(y, m - 1, d); }
    const d = new Date(str); return Number.isNaN(d.getTime()) ? null : d;
  };
  OB.toDateStr = function (d) {
    if (!d) return '';
    const x = OB.parseDate(d); if (!x) return '';
    return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
  };
  OB.today = function () { return OB.toDateStr(new Date()); };
  OB.addDays = function (d, n) { const x = OB.parseDate(d) || new Date(); const y = new Date(x.getFullYear(), x.getMonth(), x.getDate() + n); return y; };
  OB.diffDays = function (a, b) { const x = OB.parseDate(a), y = OB.parseDate(b); if (!x || !y) return null; return Math.round((Date.UTC(y.getFullYear(), y.getMonth(), y.getDate()) - Date.UTC(x.getFullYear(), x.getMonth(), x.getDate())) / 86400000); };
  const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  const MONTHS_NOM = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
  const MONTHS_SHORT = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  OB.MONTHS = MONTHS_NOM; OB.MONTHS_SHORT = MONTHS_SHORT;
  OB.fmtDate = function (s, { year = false, short = false } = {}) {
    const d = OB.parseDate(s); if (!d) return '—';
    if (short) return `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}`;
    return `${d.getDate()} ${MONTHS[d.getMonth()]}${year ? ' ' + d.getFullYear() : ''}`;
  };
  OB.fmtDateShort = function (s) { const d = OB.parseDate(s); if (!d) return '—'; return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}${d.getFullYear() !== new Date().getFullYear() ? '.' + d.getFullYear() : ''}`; };
  OB.fmtDateTime = function (s) { if (!s) return '—'; const d = new Date(s); if (Number.isNaN(d.getTime())) return '—'; return `${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() !== new Date().getFullYear() ? ' ' + d.getFullYear() : ''}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  OB.timeAgo = function (s) {
    if (!s) return '';
    const d = new Date(s); const diff = Math.max(0, Date.now() - d.getTime());
    const min = Math.floor(diff / 60000);
    if (min < 1) return 'только что';
    if (min < 60) return `${min} мин назад`;
    const h = Math.floor(min / 60); if (h < 24) return `${h} ч назад`;
    const days = Math.floor(h / 24); if (days === 1) return 'вчера'; if (days < 7) return `${days} дн. назад`;
    return OB.fmtDate(s, { year: d.getFullYear() !== new Date().getFullYear() });
  };
  OB.fmtMinutes = function (m) {
    m = Math.round(Number(m) || 0); if (!m) return '0 ч';
    const sign = m < 0 ? '−' : ''; m = Math.abs(m); const h = Math.floor(m / 60), mm = m % 60;
    if (h && mm) return `${sign}${h} ч ${mm} мин`; if (h) return `${sign}${h} ч`; return `${sign}${mm} мин`;
  };
  OB.minsToHours = function (m) { const n = Number(m) || 0; return Math.round((n / 60) * 100) / 100; };
  OB.hoursToMins = function (h) { const n = Number(h); return Number.isFinite(n) ? Math.round(Math.max(0, n) * 60) : 0; };
  OB.plural = function (n, one, few, many) { const a = Math.abs(n) % 100, b = a % 10; if (a > 10 && a < 20) return many; if (b > 1 && b < 5) return few; if (b === 1) return one; return many; };
  OB.PRIORITIES = {
    low: { label: 'Низкий', color: '#64748b' }, normal: { label: 'Средний', color: '#2563eb' },
    high: { label: 'Высокий', color: '#d97706' }, critical: { label: 'Критический', color: '#dc2626' },
  };
  OB.CATEGORIES = { todo: { label: 'К выполнению', color: '#64748b' }, in_progress: { label: 'В работе', color: '#2563eb' }, done: { label: 'Готово', color: '#16a34a' } };
  OB.FIELD_TYPES = {
    text: 'Строка', textarea: 'Текст', number: 'Число', date: 'Дата', select: 'Выбор из списка', multiselect: 'Множественный выбор',
    user: 'Пользователь', checkbox: 'Флажок', url: 'Ссылка', tags: 'Теги', priority: 'Приоритет', status: 'Статус', computed: 'Вычисляемое',
  };
  OB.USER_COLORS = ['#6366f1', '#2563eb', '#0891b2', '#0d9488', '#16a34a', '#d97706', '#ea580c', '#dc2626', '#db2777', '#9333ea', '#475569', '#78716c', '#0f766e', '#1e3a8a', '#7f1d1d', '#111827'];
  OB.NOTE_COLORS = ['#fff7d6', '#ffedd5', '#fee2e2', '#fce7f3', '#ede9fe', '#dbeafe', '#ccfbf1', '#dcfce7', '#f1f5f9', '#ffffff'];
  OB.deptColors = OB.USER_COLORS;

  // ---------- API ----------
  OB.ApiError = class ApiError extends Error { constructor(message, status, details) { super(message); this.status = status; this.details = details; } };
  OB.api = async function (method, path, body, opts = {}) {
    if (OB.mode === 'offline' && OB.offline) return OB.offline.request(method, path, body, opts);
    const headers = { 'X-Device-Id': OB.deviceId };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (OB.token) headers.Authorization = 'Bearer ' + OB.token;
    let res;
    try { res = await fetch(path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined }); }
    catch (e) { throw new OB.ApiError('Нет связи с локальным сервером. Проверьте, что компьютер с базой включён и находится в той же сети.', 0); }
    let data = null;
    try { data = await res.json(); } catch { data = null; }
    if (!res.ok) {
      if (res.status === 403 && data?.details?.setup) OB.emit && OB.emit('setup');
      if (res.status === 401 && path !== '/api/auth/login' && path !== '/api/auth/change-password') OB.emit && OB.emit('unauthorized');
      throw new OB.ApiError((data && data.error) || `Ошибка запроса (${res.status})`, res.status, data && data.details);
    }
    return data;
  };
  let refreshSeq = 0;
  OB.refresh = async function () {
    if (OB.mode === 'offline') { OB.state = OB.offline.getState(); return OB.state; }
    // Ответы могут прийти не по порядку: применяем только ответ на самый поздний запрос.
    const seq = ++refreshSeq; const since = OB.state && OB.state.version;
    const next = await OB.api('GET', '/api/state' + (since ? '?since=' + encodeURIComponent(since) : ''));
    if (seq === refreshSeq && !next.unchanged) OB.state = next;
    return OB.state;
  };
  OB.setToken = function (token, remember = true) { OB.token = token || null; try { if (token) localStorage.setItem('orbita_token', token); else localStorage.removeItem('orbita_token'); } catch { /* ignore */ } };
  OB.loadToken = function () { try { return localStorage.getItem('orbita_token'); } catch { return null; } };

  // ---------- State accessors ----------
  OB.me = () => (OB.state && OB.state.me) || null;
  OB.user = (id) => (OB.state && OB.state.users.find(u => u.id === Number(id))) || null;
  OB.project = (id) => (OB.state && OB.state.projects.find(p => p.id === Number(id))) || null;
  OB.status = (id) => (OB.state && OB.state.statuses.find(s => s.id === Number(id))) || null;
  OB.dept = (id) => (OB.state && OB.state.departments.find(d => d.id === Number(id))) || null;
  OB.task = (id) => (OB.state && OB.state.tasks.find(t => t.id === Number(id))) || null;
  OB.projectFields = (pid) => (OB.state ? OB.state.fields.filter(f => f.project_id === Number(pid)).sort((a, b) => a.position - b.position || a.id - b.id) : []);
  OB.projectStatuses = (pid) => (OB.state ? OB.state.statuses.filter(s => s.project_id === Number(pid)).sort((a, b) => a.position - b.position || a.id - b.id) : []);
  /** Один и тот же статус в разных проектах — это записи с одинаковым названием. */
  OB.statusKey = (s) => (s ? s.name.trim().toLowerCase().replace(/\s+/g, ' ') : '');
  /** Объединяет одноимённые статусы: [{ key, name, color, ids }]. */
  OB.mergeStatuses = function (list) {
    const map = new Map();
    for (const s of list) { const key = OB.statusKey(s); if (!map.has(key)) map.set(key, { key, name: s.name, color: s.color, ids: new Set() }); map.get(key).ids.add(s.id); }
    return [...map.values()];
  };
  OB.projectBoards = (pid) => (OB.state ? OB.state.boards.filter(b => b.project_id === Number(pid)) : []);
  /** Личные участники проекта. */
  OB.directMembers = (pid) => (OB.state ? OB.state.project_members.filter(m => m.project_id === Number(pid)).map(m => ({ ...m, user: OB.user(m.user_id) })).filter(m => m.user) : []);
  OB.group = (id) => ((OB.state && OB.state.user_groups) || []).find(g => g.id === Number(id)) || null;
  OB.groupUserIds = (id) => ((OB.state && OB.state.group_members) || []).filter(m => m.group_id === Number(id)).map(m => m.user_id);
  OB.projectGroups = (pid) => ((OB.state && OB.state.project_groups) || []).filter(g => g.project_id === Number(pid)).map(g => ({ ...g, group: OB.group(g.group_id) })).filter(g => g.group);
  /** Все, у кого есть доступ к проекту: лично или через группу. Роль — самая сильная из имеющихся. */
  OB.projectMembers = function (pid) {
    const rank = { reader: 1, member: 2, manager: 3 }, map = new Map();
    const put = (m) => { const old = map.get(m.user_id); if (!old || rank[m.role] > rank[old.role]) map.set(m.user_id, m); };
    OB.directMembers(pid).forEach(put);
    for (const g of OB.projectGroups(pid)) for (const uid of OB.groupUserIds(g.group_id)) { const user = OB.user(uid); if (user) put({ project_id: Number(pid), user_id: uid, role: g.role || g.group.role, user }); }
    return [...map.values()];
  };
  /** Моя роль в проекте. Её считает сервер; для снимков прежних версий определяем по участникам. */
  OB.projectRole = function (pid) {
    const p = OB.project(pid), me = OB.me(); if (!p || !me) return null;
    if (p.my_role) return p.my_role;
    if (me.role === 'admin' || p.lead_id === me.id) return 'manager';
    const m = OB.directMembers(pid).find(x => x.user_id === me.id); return m ? m.role : null;
  };
  OB.canEdit = (pid) => ['member', 'manager'].includes(OB.projectRole(pid));
  /** Право менять сам проект; на телефоне оно есть, а настройка полей, статусов и участников — только на компьютере. */
  OB.canEditProject = (pid) => OB.projectRole(pid) === 'manager';
  /** Право менять все поля задачи; остальным участникам доступен только статус. В снимках до 1.5.0 признака нет. */
  OB.canEditTask = (t) => OB.canEdit(t.project_id) && t.can_edit !== false;
  OB.controlNames = (t) => (t.control_ids || []).map(OB.user).filter(Boolean).map(u => u.display_name).join(', ') || 'руководители проекта';
  /** Руководитель проекта, если его можно указать в поле «Контроль». */
  OB.defaultControl = (pid) => { const p = OB.project(pid), u = p && OB.user(p.lead_id); return u && u.active && u.role !== 'reader' ? [u.id] : []; };
  OB.editableProjects = () => (OB.state ? OB.state.projects.filter(p => !p.archived && OB.canEdit(p.id)) : []);
  OB.assigneeIds = (t) => t.assignee_ids || (t.assignee_id ? [t.assignee_id] : []);
  OB.assignees = (t) => OB.assigneeIds(t).map(OB.user).filter(Boolean);
  OB.isAssignee = (t, uid) => OB.assigneeIds(t).includes(Number(uid));
  OB.assigneeNames = (t) => OB.assignees(t).map(u => u.display_name).join(', ');
  OB.LINK_TYPES = [{ value: 'relates', label: 'Связана с' }, { value: 'depends_on', label: 'Зависит от' }, { value: 'required_for', label: 'Обязательна для' }, { value: 'parent_of', label: 'Родитель для' }, { value: 'subtask_of', label: 'Подзадача для' }];
  /** Связи задачи с её точки зрения: [{ type, task }]. Недоступные и удалённые задачи пропускаются. */
  OB.taskLinks = function (t) {
    const out = [], put = (type, id) => { const task = OB.task(id); if (task) out.push({ type, task }); };
    for (const l of OB.state.task_links || []) {
      if (l.from_id === t.id) put(l.kind === 'relates' ? 'relates' : 'depends_on', l.to_id);
      else if (l.to_id === t.id) put(l.kind === 'relates' ? 'relates' : 'required_for', l.from_id);
    }
    for (const x of OB.state.tasks) if (x.parent_id === t.id) put('parent_of', x.id);
    if (t.parent_id) put('subtask_of', t.parent_id);
    return out;
  };
  /** Значки исполнителей; при withName единственный исполнитель подписан именем. */
  OB.assigneesHTML = function (t, { withName = false, max = 3 } = {}) {
    const list = OB.assignees(t); if (!list.length) return '';
    if (list.length === 1) return withName ? `<span class="row gap-6">${OB.avatar(list[0], 'sm')}<span class="nowrap">${OB.esc(list[0].display_name)}</span></span>` : OB.avatar(list[0], 'sm');
    return `<span class="row gap-6" title="${OB.esc(OB.assigneeNames(t))}"><span class="avatar-stack">${list.slice(0, max).map(u => OB.avatar(u, 'sm')).join('')}</span>${list.length > max ? `<span class="muted small">+${list.length - max}</span>` : ''}</span>`;
  };
  OB.isAdmin = () => { const me = OB.me(); return !!me && me.role === 'admin' && OB.mode !== 'offline'; };
  OB.canManage = function (pid) {
    if (OB.mode === 'offline') return false;
    return OB.canEditProject(pid);
  };
  OB.can = { manageProject: OB.canManage, admin: OB.isAdmin };
  OB.activeUsers = () => (OB.state ? OB.state.users.filter(u => u.active) : []);
  OB.isOverdue = function (t) { if (!t || !t.due_date) return false; const s = OB.status(t.status_id); return s && s.category !== 'done' && t.due_date < OB.today(); };
  OB.isDone = (t) => { const s = OB.status(t && t.status_id); return !!s && s.category === 'done'; };
  OB.initial = function (name) {
    const parts = String(name || '?').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '?'; if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[1][0]).toUpperCase();
  };
  OB.avatar = function (user, size = '') {
    if (!user) return `<span class="avatar ${size}" style="background:#cbd5e1" title="Не назначен">—</span>`;
    if (user.avatar) return `<span class="avatar ${size}" title="${OB.esc(user.display_name)}"><img src="${OB.esc(user.avatar)}" alt=""></span>`;
    return `<span class="avatar ${size}" style="background:${OB.esc(user.color || '#6366f1')}" title="${OB.esc(user.display_name)}">${OB.esc(OB.initial(user.display_name))}</span>`;
  };
  OB.projectIcon = function (p, style = '') {
    if (p.avatar) return `<span class="project-icon" style="${style}"><img src="${OB.esc(p.avatar)}" alt=""></span>`;
    return `<span class="project-icon" style="background:${OB.esc(p.color || '#5b5bd6')};${style}">${OB.esc(Array.from(p.key).slice(0, 4).join(''))}</span>`;
  };
  OB.priorityHTML = function (p) { const m = OB.PRIORITIES[p] || OB.PRIORITIES.normal; return `<span class="priority ${p || 'normal'}"><span class="bars"><i></i><i></i><i></i></span>${m.label}</span>`; };
  OB.statusChip = function (status, extra = '') {
    if (!status) return '';
    const c = status.color || '#64748b';
    return `<span class="status-chip ${extra}" style="background:${OB.hexToRgba(c, .115)};--c:${c};border-color:${OB.hexToRgba(c, .18)}"><span class="dot" style="width:6px;height:6px;border-radius:50%;background:${OB.esc(c)}"></span>${OB.esc(status.name)}</span>`;
  };
  OB.fieldValue = function (task, field) {
    if (field.builtin) {
      switch (field.key) {
        case 'title': return task.title; case 'description': return task.description; case 'status': return task.status_id;
        case 'assignee': return OB.assigneeIds(task); case 'priority': return task.priority; case 'type': return task.type;
        case 'start_date': return task.start_date; case 'due_date': return task.due_date; case 'planned_date': return task.planned_date;
        case 'actual_date': return task.actual_date; case 'estimate_minutes': return task.estimate_minutes;
        case 'spent_minutes': return task.spent_minutes; case 'auto_elapsed': return task.auto_elapsed_minutes;
        case 'tags': return task.tags || []; default: return task[field.key];
      }
    }
    return (task.custom || {})[field.key];
  };
  /** Значение поля по умолчанию для новой задачи; undefined — не задано или больше не подходит. */
  OB.fieldDefault = function (field) {
    const raw = field.default_value;
    if (raw === null || raw === undefined || raw === '') return undefined;
    const known = (v) => (field.options || []).some(o => String(o.value) === String(v));
    if (field.type === 'number') { const n = Number(raw); return Number.isFinite(n) ? n : undefined; }
    if (field.type === 'checkbox') return ['true', '1', 'on'].includes(String(raw));
    if (field.type === 'user') return Number(raw) || undefined;
    if (field.type === 'select') return known(raw) ? raw : undefined;
    if (field.type === 'multiselect' || field.type === 'tags') {
      let arr = null; try { arr = JSON.parse(raw); } catch { /* список через запятую */ }
      if (!Array.isArray(arr)) arr = String(raw).split(',').map(x => x.trim()).filter(Boolean);
      return field.type === 'tags' || arr.every(known) ? arr : undefined;
    }
    return raw;
  };
  OB.displayFieldValue = function (task, field) {
    const v = OB.fieldValue(task, field);
    if (field.type === 'status') { const s = OB.status(v); return s ? OB.statusChip(s) : '—'; }
    if (field.type === 'priority') return OB.priorityHTML(v || task.priority);
    if (field.key === 'assignee' && field.builtin) return OB.assigneesHTML(task, { withName: true }) || '—';
    if (field.type === 'user') { const u = OB.user(v); return u ? `<span class="row gap-6">${OB.avatar(u, 'sm')}<span>${OB.esc(u.display_name)}</span></span>` : '—'; }
    if (field.type === 'date') return v ? OB.fmtDate(v, { year: true }) : '—';
    if (field.type === 'checkbox') return v ? 'Да' : 'Нет';
    if (field.type === 'number') {
      if (field.unit === 'hours') return OB.fmtMinutes(v);
      return (v === null || v === undefined || v === '') ? '—' : `${v}${field.unit ? ' ' + OB.esc(field.unit) : ''}`;
    }
    if (field.type === 'select') { const o = (field.options || []).find(o => String(o.value) === String(v)); return o ? `<span class="badge badge-outline">${o.color && o.color !== '#64748b' ? `<span class="dot" style="background:${OB.esc(o.color)}"></span>` : ''}${OB.esc(o.label)}</span>` : '—'; }
    if (field.type === 'multiselect') { const arr = Array.isArray(v) ? v : []; return arr.length ? arr.map(x => { const o = (field.options || []).find(o => String(o.value) === String(x)); return `<span class="badge badge-outline">${OB.esc(o ? o.label : x)}</span>`; }).join(' ') : '—'; }
    if (field.type === 'tags') { const arr = Array.isArray(v) ? v : []; return arr.length ? arr.map(x => `<span class="tag">${OB.esc(x)}</span>`).join(' ') : '—'; }
    if (field.type === 'url') return v ? `<a href="${OB.esc(v)}" target="_blank" rel="noopener noreferrer">${OB.esc(v)}</a>` : '—';
    if (field.type === 'computed') return v == null ? '—' : OB.fmtMinutes(v);
    if (field.type === 'textarea') return v ? `<span style="white-space:pre-wrap">${OB.esc(v)}</span>` : '—';
    return v === null || v === undefined || v === '' ? '—' : OB.esc(v);
  };
  OB.taskSearchText = function (t, extra = '') {
    const p = OB.project(t.project_id);
    return `${t.key} ${t.title} ${t.description || ''} ${p ? p.name + ' ' + p.key : ''} ${OB.assigneeNames(t)} ${(t.tags || []).join(' ')} ${extra}`.toLowerCase();
  };

  // ---------- UI helpers ----------
  OB.toast = function (message, type = 'info', ms = 3400) {
    const root = document.getElementById('toasts'); if (!root) return;
    const el = document.createElement('div'); el.className = 'toast ' + (type === 'error' ? 'error' : type === 'success' ? 'success' : '');
    const ic = type === 'error' ? 'alert' : type === 'success' ? 'check' : 'info';
    el.innerHTML = `${OB.icon(ic, 16)}<span>${OB.esc(message)}</span>`;
    root.appendChild(el);
    setTimeout(() => { el.classList.add('leaving'); setTimeout(() => el.remove(), 220); }, ms);
  };
  OB.error = function (e) { console.error(e); if (OB.log) OB.log.error(e); OB.toast(e && e.message ? e.message : String(e), 'error', 4800); };
  OB.success = (m) => OB.toast(m, 'success');

  OB.modalStack = [];
  OB.openModal = function (opts) {
    const root = document.getElementById('modal-root');
    const backdrop = document.createElement('div');
    backdrop.className = opts.drawer ? 'drawer-backdrop' : 'modal-backdrop';
    const dialogClass = opts.drawer ? 'drawer' : ('modal ' + (opts.size ? 'modal-' + opts.size : ''));
    backdrop.innerHTML = `<div class="${dialogClass}" role="dialog" aria-modal="true" aria-label="${OB.esc(opts.title || 'Диалог')}">
      ${opts.raw ? '' : `<div class="modal-head"><div><h2>${OB.esc(opts.title || '')}</h2>${opts.sub ? `<div class="sub">${OB.esc(opts.sub)}</div>` : ''}</div><button class="icon-btn close" data-close-modal aria-label="Закрыть">${OB.icon('x', 19)}</button></div>
      <div class="modal-body">${opts.body || ''}</div>
      ${opts.footer !== undefined ? `<div class="modal-foot">${opts.footer || ''}</div>` : ''}`}
    </div>`;
    const dialog = backdrop.querySelector('.drawer, .modal');
    const entry = { el: backdrop, dialog, close: null, onClose: opts.onClose };
    const close = (result) => {
      if (!document.body.contains(backdrop)) return;
      backdrop.remove();
      const idx = OB.modalStack.findIndex(x => x.el === backdrop); if (idx >= 0) OB.modalStack.splice(idx, 1);
      if (!OB.modalStack.length) document.body.classList.remove('modal-open');
      if (opts.onClose) try { opts.onClose(result); } catch (e) { console.error(e); }
    };
    entry.close = close;
    OB.modalStack.push(entry);
    root.appendChild(backdrop);
    document.body.classList.add('modal-open');
    if (!opts.drawer) {
      backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) close(); });
      backdrop.querySelectorAll('[data-close-modal]').forEach(b => b.addEventListener('click', () => close()));
    }
    if (opts.onMount) opts.onMount(backdrop, close);
    return { el: backdrop, dialog, close };
  };
  OB.closeModal = function (el) {
    if (el) { const entry = OB.modalStack.find(x => x.el === el); if (entry) entry.close(); return; }
    const top = OB.modalStack[OB.modalStack.length - 1]; if (top) top.close();
  };
  OB.closeAllModals = function () { while (OB.modalStack.length) OB.modalStack[OB.modalStack.length - 1].close(); };
  OB.confirm = function ({ title = 'Подтвердите действие', text = '', confirmText = 'Подтвердить', danger = true, html = null } = {}) {
    return new Promise((resolve) => {
      let settled = false;
      const ref = OB.openModal({
        title, size: 'sm', body: `<div class="confirm-text">${html || OB.esc(text)}</div>`,
        footer: `<button class="btn" data-no>Отмена</button><button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-yes>${OB.esc(confirmText)}</button>`,
        onMount(el, close) {
          el.querySelector('[data-no]').onclick = () => close();
          el.querySelector('[data-yes]').onclick = () => { settled = true; close(); resolve(true); };
          setTimeout(() => el.querySelector('[data-yes]')?.focus(), 30);
        },
        onClose() { if (!settled) resolve(false); },
      });
      void ref;
    });
  };
  OB.emptyState = function (icon, title, text, action = '') {
    return `<div class="empty-state"><div class="empty-icon">${OB.icon(icon, 25)}</div><h3>${OB.esc(title)}</h3><p>${text}</p>${action}</div>`;
  };
  OB.download = function (filename, content, mime = 'application/octet-stream') {
    // Код проекта может содержать любые символы, а имя файла — нет.
    filename = String(filename).replace(/[\u0000-\u001f\\/:*?"<>|]/g, '_');
    const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
    // In the native Android WebView, blob downloads do not work through <a download>, so save via MediaStore bridge.
    if (OB.native && OB.native.available) { OB.native.saveBlob(filename, blob).catch(e => OB.error(e)); return; }
    const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };
  OB.downloadJson = function (filename, obj) { OB.download(filename, JSON.stringify(obj, null, 2), 'application/json'); };
  OB.readFile = function (file, as = 'text') {
    return new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = () => reject(new Error('Не удалось прочитать файл')); if (as === 'dataurl') r.readAsDataURL(file); else r.readAsText(file); });
  };
  /** Возвращает выбранный файл или null; при multiple — массив файлов. */
  OB.pickFile = function (accept = '.json', multiple = false) {
    return new Promise((resolve) => {
      const inp = document.createElement('input'); inp.type = 'file'; inp.accept = accept; inp.multiple = multiple; inp.style.display = 'none';
      inp.onchange = () => { resolve(multiple ? Array.from(inp.files || []) : (inp.files && inp.files[0]) || null); inp.remove(); };
      document.body.appendChild(inp); inp.click();
    });
  };
  OB.copy = async function (text) {
    try { await navigator.clipboard.writeText(text); OB.success('Скопировано в буфер обмена'); }
    catch { const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); OB.success('Скопировано'); } catch { OB.toast('Не удалось скопировать', 'error'); } ta.remove(); }
  };
  OB.optionsHTML = function (options, selected, placeholder = null) {
    return (placeholder !== null ? `<option value="">${OB.esc(placeholder)}</option>` : '') + options.map(o => `<option value="${OB.esc(o.value)}"${String(o.value) === String(selected ?? '') ? ' selected' : ''}>${OB.esc(o.label)}</option>`).join('');
  };
  OB.userOptions = function (selected, placeholder = 'Не назначен', includeInactive = false) {
    return OB.optionsHTML(OB.state.users.filter(u => includeInactive || u.active).map(u => ({ value: u.id, label: u.display_name })), selected, placeholder);
  };
  OB.projectOptions = function (selected, placeholder = null, includeArchived = true) {
    return OB.optionsHTML(OB.state.projects.filter(p => includeArchived || !p.archived).map(p => ({ value: p.id, label: `${p.key} · ${p.name}` })), selected, placeholder);
  };
  OB.statusOptions = function (pid, selected, placeholder = null) {
    return OB.optionsHTML(OB.projectStatuses(pid).map(s => ({ value: s.id, label: s.name })), selected, placeholder);
  };
  OB.donut = function (segments, { total, label = 'всего', size = 144 } = {}) {
    const sum = segments.reduce((s, x) => s + (Number(x.value) || 0), 0);
    const totalVal = total !== undefined ? total : sum;
    const r = 54, c = 2 * Math.PI * r; let offset = 0;
    const circles = sum > 0 ? segments.filter(s => s.value > 0).map(s => {
      const len = (s.value / sum) * c;
      const el = `<circle cx="72" cy="72" r="${r}" fill="none" stroke="${OB.esc(s.color || '#6366f1')}" stroke-width="15" stroke-dasharray="${Math.max(0, len - 2.2)} ${c - Math.max(0, len - 2.2)}" stroke-dashoffset="${-offset}" stroke-linecap="round"/>`;
      offset += len; return el;
    }).join('') : `<circle cx="72" cy="72" r="${r}" fill="none" stroke="var(--line-soft)" stroke-width="15"/>`;
    return `<div class="donut" style="width:${size}px;height:${size}px"><svg viewBox="0 0 144 144">${circles}</svg><div class="donut-center"><span class="donut-total">${totalVal}</span><span class="donut-label">${OB.esc(label)}</span></div></div>`;
  };
  OB.donutLegend = function (segments, total = null) {
    const sum = segments.reduce((s, x) => s + (Number(x.value) || 0), 0) || 1;
    return `<div class="legend">${segments.map(s => `<div class="legend-item"><span class="dot" style="background:${OB.esc(s.color || '#6366f1')}"></span><span>${OB.esc(s.label)}</span><span class="n">${s.value}${total === 'percent' ? ` · ${Math.round(s.value / sum * 100)}%` : ''}</span></div>`).join('')}</div>`;
  };
  OB.getInitialsColor = function (id) { return OB.USER_COLORS[(Number(id) || 0) % OB.USER_COLORS.length]; };
  OB.roleLabel = (role) => ({ admin: 'Администратор', manager: 'Руководитель', member: 'Сотрудник', reader: 'Читатель' }[role] || role);
  OB.PROJECT_ROLES = [{ value: 'member', label: 'Участник' }, { value: 'manager', label: 'Руководитель проекта' }, { value: 'reader', label: 'Читатель — только просмотр' }];
  OB.projectRoleLabel = (role) => ({ member: 'Участник', manager: 'Руководитель', reader: 'Читатель' }[role] || role);
  /** Автор действия. Если администратор работал от чужого имени, показываем обоих. */
  OB.actorHTML = function (name, adminName) {
    return adminName ? `<b>${OB.esc(adminName)}</b> <span class="muted">(администратор) от имени</span> <b>${OB.esc(name || 'удалённого пользователя')}</b>` : `<b>${OB.esc(name || 'Система')}</b>`;
  };
  OB.labelsForHistory = function (field, task, projectId) {
    if (field === 'title') return 'Название';
    if (field === 'description') return 'Описание';
    if (field === 'status_id') return 'Статус';
    if (field === 'priority') return 'Приоритет';
    if (field === 'assignee_id') return 'Исполнитель';
    if (field === 'assignee_ids') return 'Исполнители';
    if (field === 'control_ids') return 'Контроль';
    if (field === 'moved') return 'Проект';
    if (field && field.startsWith('lost.')) return `Поле «${field.slice(5)}» (нет в новом проекте)`;
    if (field === 'visibility') return 'Видимость';
    if (field === 'show_gantt') return 'Показывать на диаграмме Ганта';
    if (field === 'attachment') return 'Добавлен файл';
    if (field === 'attachment_deleted') return 'Удалён файл';
    if (field === 'type') return 'Тип задачи';
    if (field === 'start_date') return 'Планируемое начало';
    if (field === 'due_date') return 'Срок выполнения';
    if (field === 'planned_date') return 'Планируемая дата завершения';
    if (field === 'actual_date') return 'Фактическая дата';
    if (field === 'estimate_minutes') return 'Оценка';
    if (field === 'spent_minutes') return 'Затрачено';
    if (field === 'assigned_at') return 'Время назначения';
    if (field === 'completed_at') return 'Время завершения';
    if (field === 'tags') return 'Теги';
    if (field === 'position') return 'Позиция на доске';
    if (field === 'parent_id') return 'Родительская задача';
    if (field === 'link') return 'Связь';
    if (field === 'archived') return 'Архив';
    if (field === 'created') return 'Создание';
    if (field === 'comment') return 'Комментарий';
    if (field === 'status_category') return 'Категория статуса';
    if (field === 'comment_deleted') return 'Комментарий удалён';
    if (field && field.startsWith('custom.')) {
      const f = OB.state.fields.find(f => f.project_id === Number(projectId) && f.key === field.slice(7));
      return f ? f.label : field.slice(7);
    }
    return field;
  };
  OB.formatHistoryValue = function (field, val, projectId) {
    if (val === null || val === undefined || val === '') return '—';
    if (field === 'status_id') { const s = OB.status(val); return s ? s.name : val; }
    if (field === 'priority') return (OB.PRIORITIES[val] || {}).label || val;
    if (field === 'assignee_ids' || field === 'control_ids') { try { return JSON.parse(val).map(id => { const u = OB.user(id); return u ? u.display_name : id; }).join(', ') || '—'; } catch { return val; } }
    if (field === 'show_gantt') return Number(val) ? 'да' : 'нет';
    if (field === 'visibility') return val === 'restricted' ? 'только выбранные' : 'все участники проекта';
    if (field === 'parent_id') { const t = OB.task(val); return t ? t.key : `#${val}`; }
    if (field === 'link') { let l; try { l = JSON.parse(val); } catch { return val; } const t = OB.task(l.task_id), type = OB.LINK_TYPES.find(x => x.value === l.type); return `${type ? type.label.toLowerCase() : l.type} ${t ? `${t.key} · ${t.title}` : '(задача удалена или недоступна)'}`; }
    if (field === 'assignee_id') { const u = OB.user(val); return u ? u.display_name : val; }
    if (['start_date', 'due_date', 'planned_date', 'actual_date'].includes(field)) return OB.fmtDate(val, { year: true });
    if (field === 'estimate_minutes' || field === 'spent_minutes') return OB.fmtMinutes(val);
    if (field === 'assigned_at' || field === 'completed_at') return OB.fmtDateTime(val);
    if (field === 'tags') { try { const a = JSON.parse(val); return Array.isArray(a) ? a.join(', ') : val; } catch { return val; } }
    const s = String(val); return s.length > 100 ? s.slice(0, 100) + '…' : s;
  };

  // ---------- iCalendar export (works offline, imported by any Android calendar app) ----------
  OB.icsEscape = function (s) { return String(s || '').replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/;/g, '\\;').replace(/,/g, '\\,'); };
  OB.icsDate = function (input) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(input))) return String(input).replace(/-/g, '');
    const d = new Date(input); if (Number.isNaN(d.getTime())) return null;
    return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  };
  OB.makeICS = function (items, { calName = 'Орбита' } = {}) {
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Orbita//Offline Task Manager//RU', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${OB.icsEscape(calName)}`];
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
    for (const it of items) {
      lines.push('BEGIN:VEVENT');
      lines.push(`UID:${it.uid || (OB.uid('event') + '@orbita.local')}`);
      lines.push(`DTSTAMP:${stamp}`);
      let startRaw = it.date;
      if (it.allDay) {
        const d = String(startRaw).slice(0, 10), endRaw = it.end || OB.toDateStr(OB.addDays(d, 1));
        const endD = it.end ? OB.toDateStr(OB.addDays(String(it.end).slice(0, 10), 1)) : endRaw;
        lines.push(`DTSTART;VALUE=DATE:${OB.icsDate(d)}`);
        lines.push(`DTEND;VALUE=DATE:${OB.icsDate(endD)}`);
      } else {
        let start = new Date(startRaw); if (Number.isNaN(start.getTime())) continue;
        let end = it.end ? new Date(it.end) : new Date(start.getTime() + 3600000); if (Number.isNaN(end.getTime()) || end <= start) end = new Date(start.getTime() + 3600000);
        lines.push(`DTSTART:${OB.icsDate(start.toISOString())}`);
        lines.push(`DTEND:${OB.icsDate(end.toISOString())}`);
      }
      lines.push(`SUMMARY:${OB.icsEscape(it.title || 'Без названия')}`);
      if (it.description) lines.push(`DESCRIPTION:${OB.icsEscape(it.description)}`);
      if (it.location) lines.push(`LOCATION:${OB.icsEscape(it.location)}`);
      lines.push('STATUS:CONFIRMED', 'TRANSP:OPAQUE');
      if (it.alarm) {
        lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${OB.icsEscape(it.title || 'Напоминание')}`, it.allDay ? 'TRIGGER:-P1D' : 'TRIGGER:-PT15M', 'END:VALARM');
      }
      lines.push('END:VEVENT');
    }
    lines.push('END:VCALENDAR');
    return lines.join('\r\n') + '\r\n';
  };

  // Global ESC closes top modal and handles custom handlers in views
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && OB.modalStack.length) { e.preventDefault(); const top = OB.modalStack[OB.modalStack.length - 1]; if (top.requestClose) top.requestClose(); else OB.closeModal(); }
  });
})();
