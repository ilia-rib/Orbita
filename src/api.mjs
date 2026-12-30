import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  VERSION, APP_NAME, nowISO, todayISO, parseJson, cleanString, boolInt, slugKey, HttpError,
  requireString, optionalDate, optionalDateTime, optionalInt, optionalAvatar, idList, escapeLike, resolveNames,
} from './util.mjs';
import {
  hashPassword, verifyPassword, validatePassword, publicUser, createSession, revokeSession,
  authenticate, revokeUserSessions, isAdmin, projectRole, canManageProject, canCreateProjects, isManagerial, requireAdmin, requireProjectAccess, requireProjectWrite,
  requireProjectManage, requireTaskAccess, canAccessTask, canViewPersonal,
} from './auth.mjs';
import {
  createProjectScaffold, audit, logChange, getMeta, setMeta, DEFAULT_STATUSES,
  actorContext, recordHistory, archiveTasks, pruneAudit,
} from './db.mjs';
import { nullLogger } from './log.mjs';
import { checkParent } from './links.mjs';
import { mentionedIds, readImages, MAX_IMAGES_BODY } from './mentions.mjs';
import { topicsState } from './topics.mjs';
import { createTwoFactor, totpPending, totpRequired } from './twofactor.mjs';
import { timesheetAccess } from './timesheet.mjs';
import { applyTemplate, canControl, controlRule, controllersOf, defaultControllers, isLeader, notify, notifyOn, notifyStatus, reviewStatus, saveControllers } from './workflow.mjs';

const USER_ROLES = ['admin', 'manager', 'member', 'reader'];
const PROJECT_ROLES = ['manager', 'member', 'reader'];
const PRIORITIES = ['low', 'normal', 'high', 'critical'];
const TASK_TYPES = ['task', 'bug', 'feature', 'epic'];
const FIELD_TYPES = ['text', 'textarea', 'number', 'date', 'select', 'multiselect', 'user', 'checkbox', 'url', 'tags'];
const COLORS = ['#6366f1', '#2563eb', '#0891b2', '#0d9488', '#16a34a', '#d97706', '#ea580c', '#dc2626', '#db2777', '#9333ea', '#475569'];

const LOGIN_WINDOW_MS = 10 * 60 * 1000;
const LOGIN_LIMIT_PAIR = 12; // неудач на «IP + логин»
const LOGIN_LIMIT_IP = 60; // неудач с одного IP по всем логинам
const DUMMY_PASSWORD = hashPassword('orbita-timing-placeholder');
const MAX_BODY = 4 * 1024 * 1024;
const MAX_FILE = 50 * 1024 * 1024;
const MAX_SYNC_BODY = 64 * 1024 * 1024;
const STATE_HISTORY_LIMIT = 500;
const SLOW_REQUEST_MS = 3000;
const CLIENT_LOG_LIMIT = 60; // записей об ошибках клиента от одного пользователя за окно
const AUDIT_RETENTION = [0, 90, 180, 365, 730, 1095]; // дней; 0 — хранить всё

function jsonResponse(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function sanitizeColor(color, fallback = '#6366f1') {
  return typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color) ? color.toLowerCase() : fallback;
}

function normalizeOptions(input) {
  let arr = input;
  if (typeof arr === 'string') arr = parseJson(arr, []);
  if (!Array.isArray(arr)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of arr.slice(0, 100)) {
    if (typeof raw === 'string') {
      const value = cleanString(raw, 80);
      if (!value || seen.has(value)) continue;
      seen.add(value);
      out.push({ value, label: value, color: '#64748b' });
    } else if (raw && typeof raw === 'object') {
      const value = cleanString(raw.value, 80);
      if (!value || seen.has(value)) continue;
      seen.add(value);
      out.push({ value, label: cleanString(raw.label || raw.value, 120) || value, color: sanitizeColor(raw.color, '#64748b') });
    }
  }
  return out;
}

function parseId(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, 'Некорректный идентификатор');
  return n;
}

function getProject(db, id) {
  const p = db.get('SELECT * FROM projects WHERE id=?', parseId(id));
  if (!p) throw new HttpError(404, 'Проект не найден');
  return p;
}
function getTask(db, id) {
  const t = db.get('SELECT * FROM tasks WHERE id=?', parseId(id));
  if (!t) throw new HttpError(404, 'Задача не найдена');
  return t;
}
function getUserRow(db, id) {
  const u = db.get('SELECT * FROM users WHERE id=?', parseId(id));
  if (!u) throw new HttpError(404, 'Пользователь не найден');
  return u;
}
function getStatus(db, id) {
  const s = db.get('SELECT * FROM statuses WHERE id=?', parseId(id));
  if (!s) throw new HttpError(404, 'Статус не найден');
  return s;
}
function getField(db, id) {
  const f = db.get('SELECT * FROM fields WHERE id=?', parseId(id));
  if (!f) throw new HttpError(404, 'Поле не найдено');
  return f;
}
function getDashboard(db, id) {
  const d = db.get('SELECT * FROM dashboards WHERE id=?', parseId(id));
  if (!d) throw new HttpError(404, 'Панель не найдена');
  return d;
}
function getReport(db, id) {
  const r = db.get('SELECT * FROM reports WHERE id=?', parseId(id));
  if (!r) throw new HttpError(404, 'Отчёт не найден');
  return r;
}
function getNote(db, id) {
  const n = db.get('SELECT * FROM notes WHERE id=?', parseId(id));
  if (!n) throw new HttpError(404, 'Заметка не найдена');
  return n;
}
function getEvent(db, id) {
  const e = db.get('SELECT * FROM events WHERE id=?', parseId(id));
  if (!e) throw new HttpError(404, 'Событие не найдено');
  return e;
}
function getBoard(db, id) {
  const b = db.get('SELECT * FROM boards WHERE id=?', parseId(id));
  if (!b) throw new HttpError(404, 'Доска не найдена');
  return b;
}

/** assigneeIds — все исполнители по порядку, viewers — для кого открыта задача с ограниченной видимостью. */
function taskOut(row, assigneeIds, viewers = null) {
  const { custom_json, tags, ...rest } = row;
  let auto = null;
  if (row.assigned_at && row.completed_at) {
    auto = Math.max(0, Math.round((new Date(row.completed_at).getTime() - new Date(row.assigned_at).getTime()) / 60000));
  }
  return {
    ...rest, assignee_ids: assigneeIds, viewer_user_ids: viewers?.users || [], viewer_group_ids: viewers?.groups || [],
    tags: parseJson(tags, []), custom: parseJson(custom_json, {}), auto_elapsed_minutes: auto,
  };
}

function assigneesOf(db, taskId) {
  return db.all('SELECT user_id FROM task_assignees WHERE task_id=? ORDER BY position', taskId).map(r => r.user_id);
}
function loadTask(db, row) { return { ...taskOut(row, assigneesOf(db, row.id)), control_ids: controllersOf(db, row.id) }; }

/** Группирует строки «владелец → пользователь или группа» по владельцу. */
function viewersByOwner(rows) {
  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.owner)) map.set(r.owner, { users: [], groups: [] });
    if (r.user_id) map.get(r.owner).users.push(r.user_id); else map.get(r.owner).groups.push(r.group_id);
  }
  return map;
}

/** Заменяет список тех, кому открыта запись. table: task_viewers или note_viewers. */
function saveViewers(db, table, column, id, body) {
  for (const [key, col, source] of [['viewer_user_ids', 'user_id', 'users'], ['viewer_group_ids', 'group_id', 'user_groups']]) {
    if (body[key] === undefined) continue;
    db.run(`DELETE FROM ${table} WHERE ${column}=? AND ${col} IS NOT NULL`, id);
    for (const ref of idList(body[key])) {
      if (db.get(`SELECT id FROM ${source} WHERE id=?`, ref)) db.run(`INSERT INTO ${table} (${column},${col}) VALUES (?,?)`, id, ref);
    }
  }
}
const hasVisibility = (b) => ['visibility', 'viewer_user_ids', 'viewer_group_ids'].some(k => b[k] !== undefined);

/** Новый список исполнителей или undefined. Прежние клиенты присылают одного: он заменяет первого, остальные сохраняются. */
function requestedAssignees(body, current = []) {
  if (body.assignee_ids !== undefined) return Array.isArray(body.assignee_ids) ? [...new Set(body.assignee_ids.map(parseId))] : [];
  if (body.assignee_id === undefined) return undefined;
  const id = body.assignee_id ? parseId(body.assignee_id) : null;
  const rest = current.slice(1).filter(x => x !== id);
  return id ? [id, ...rest] : rest;
}
function checkAssignees(db, projectId, ids, purpose = 'assignee') {
  const as = purpose === 'control' ? 'указать в поле «Контроль»' : 'назначить исполнителем';
  for (const id of ids) {
    const u = getUserRow(db, id);
    if (!u.active) throw new HttpError(400, `${u.display_name}: учётная запись отключена, пользователя нельзя ${as}`);
    if (u.role === 'reader' || projectRole(db, u, projectId) === 'reader') throw new HttpError(400, `${u.display_name}: у читателя нет прав на изменение задач, поэтому его нельзя ${as}`);
  }
}
/** Записывает исполнителей и добавляет новых в команду проекта. */
function saveAssignees(db, project, taskId, ids) {
  db.run('DELETE FROM task_assignees WHERE task_id=?', taskId);
  ids.forEach((id, i) => db.run('INSERT INTO task_assignees (task_id,user_id,position) VALUES (?,?,?)', taskId, id, i));
  projectWriters(db, project, ids);
}
/** Добавляет в команду проекта тех, кого в ней ещё нет. */
function projectWriters(db, project, ids) {
  ids.forEach((id) => {
    if (db.get('SELECT 1 AS x FROM project_roles WHERE project_id=? AND user_id=?', project.id, id)) return;
    db.run('INSERT OR IGNORE INTO department_members (department_id,user_id) VALUES (?,?)', project.department_id, id);
    db.run("INSERT OR IGNORE INTO project_members (project_id,user_id,role) VALUES (?,?,'member')", project.id, id);
  });
}
/** Проверяет код проекта; exceptId — сам изменяемый проект. */
function projectKey(db, value, exceptId = 0) {
  const key = requireString(String(value ?? '').normalize('NFC'), 'Код проекта', { max: 40 }).toUpperCase();
  if (/[\p{Cc}\p{Zl}\p{Zp}]/u.test(key)) throw new HttpError(400, 'Код проекта не может содержать переносы строк и управляющие символы');
  if ([...key].length > 12) throw new HttpError(400, 'Код проекта — не длиннее 12 символов');
  // COLLATE NOCASE различает регистр кириллицы, поэтому сравниваем через lower_u.
  if (db.get('SELECT id FROM projects WHERE lower_u(key)=? AND id<>?', key.toLowerCase(), exceptId)) throw new HttpError(409, 'Проект с таким кодом уже существует');
  return key;
}
function checkLead(user) {
  if (user.role === 'reader') throw new HttpError(400, 'Пользователь с ролью «Читатель» не может руководить проектом');
  return user.id;
}

function sanitizeCustomValue(field, value) {
  const empty = value === '' || value == null;
  switch (field.type) {
    case 'number': {
      if (empty) return null;
      const n = Number(value);
      if (!Number.isFinite(n)) throw new HttpError(400, `Поле «${field.label}» должно быть числом`);
      return Math.round(n * 100) / 100;
    }
    case 'date':
      return optionalDate(value, field.label);
    case 'checkbox':
      return value === true || value === 1 || value === '1' || value === 'true' || value === 'on';
    case 'select': {
      if (empty) return null;
      const opts = parseJson(field.options, []);
      const s = String(value);
      if (!opts.some(o => String(o.value) === s)) throw new HttpError(400, `Недопустимое значение поля «${field.label}»`);
      return s;
    }
    case 'multiselect': {
      if (empty) return [];
      const vals = Array.isArray(value) ? value : [value];
      const opts = parseJson(field.options, []);
      const out = [...new Set(vals.map(String))];
      if (out.some(v => !opts.some(o => String(o.value) === v))) throw new HttpError(400, `Недопустимое значение поля «${field.label}»`);
      return out;
    }
    case 'user': {
      if (empty) return null;
      const n = Number(value);
      return Number.isInteger(n) && n > 0 ? n : null;
    }
    case 'url': {
      if (empty) return '';
      const s = cleanString(value, 1000);
      if (!/^https?:\/\//i.test(s)) throw new HttpError(400, `Поле «${field.label}» должно быть ссылкой http(s)://`);
      return s;
    }
    case 'tags': {
      if (empty) return [];
      const arr = Array.isArray(value) ? value : String(value).split(',');
      return [...new Set(arr.map(v => cleanString(v, 40)).filter(Boolean))].slice(0, 30);
    }
    default:
      return cleanString(value, field.type === 'textarea' ? 20000 : 2000);
  }
}

function sanitizeCustomPatch(db, projectId, incoming, existing = {}, fields = null) {
  if (incoming == null) return existing;
  if (typeof incoming !== 'object' || Array.isArray(incoming)) throw new HttpError(400, 'Некорректные значения дополнительных полей');
  const defs = fields || db.all('SELECT * FROM fields WHERE project_id=? AND builtin=0', projectId);
  const byKey = new Map(defs.map(f => [f.key, f]));
  const out = { ...existing };
  for (const [key, value] of Object.entries(incoming)) {
    const field = byKey.get(key);
    if (!field) continue;
    out[key] = sanitizeCustomValue(field, value);
  }
  return out;
}

function parseFieldDefault(field) {
  const raw = field.default_value;
  if (raw == null || raw === '') return undefined;
  if (!['multiselect', 'tags'].includes(field.type)) return raw;
  const arr = parseJson(raw, null);
  return Array.isArray(arr) ? arr : String(raw).split(',').map(x => x.trim()).filter(Boolean);
}

function applyCustomDefaults(fields, custom) {
  const out = { ...custom };
  for (const f of fields) {
    if (f.builtin || Object.hasOwn(out, f.key)) continue;
    const value = parseFieldDefault(f);
    if (value === undefined) continue;
    // Значение могло устареть (например, вариант списка удалён) — тогда поле остаётся пустым.
    try { out[f.key] = sanitizeCustomValue(f, value); } catch { /* ignore */ }
  }
  return out;
}

const comparable = (v) => (v == null || v === '' || v === false || (Array.isArray(v) && !v.length) ? '' : normalized(v));

/** Поля, которые изменились в базе после того, как клиент прочитал значения base. */
function findEditConflicts(current, base, patch) {
  const out = [];
  const check = (field, cur, old, next) => { if (comparable(cur) !== comparable(old) && comparable(cur) !== comparable(next)) out.push({ field, current: cur ?? null }); };
  for (const key of Object.keys(base)) {
    if (key === 'custom') {
      for (const k of Object.keys(base.custom || {})) if (patch.custom && Object.hasOwn(patch.custom, k)) check(`custom.${k}`, current.custom[k], base.custom[k], patch.custom[k]);
    } else if (Object.hasOwn(patch, key)) check(key, current[key], base[key], patch[key]);
  }
  return out;
}

function noteTaskId(db, user, value) {
  if (!value) return null;
  const task = getTask(db, value);
  requireTaskAccess(db, user, task);
  return task.id;
}

function checkRequiredCustom(db, projectId, custom, fields) {
  const defs = fields || db.all('SELECT * FROM fields WHERE project_id=? AND builtin=0 AND is_required=1', projectId);
  for (const f of defs) {
    if (!f.is_required) continue;
    const v = custom[f.key];
    if (v == null || v === '' || (Array.isArray(v) && v.length === 0)) throw new HttpError(400, `Заполните обязательное поле «${f.label}»`);
  }
}

/** Защита входа администратора: desk — вход привязан к сеансу Windows, иначе действует выход по бездействию. */
const IDLE_DEFAULT = 30;

function sessionGuard(db, user) {
  if (!isAdmin(user) && !user.impersonated_by) return null;
  const desk = !!user.desk && !!db.desktop?.working;
  return { desk, idle_minutes: desk ? 0 : Number(getMeta(db, 'admin_idle_minutes', IDLE_DEFAULT)) };
}

export function buildState(db, user, { fullHistory = false } = {}) {
  const version = db.dataVersion();
  const admin = isAdmin(user);
  const allUsers = db.all(`SELECT id,username,display_name,first_name,last_name,middle_name,email,role,color,avatar,active,created_at,updated_at${admin ? ',personal_viewer,totp_enabled' : ''} FROM users ORDER BY display_name COLLATE NOCASE`);
  const users = admin ? allUsers : allUsers.filter(u => u.active);
  const departments = admin
    ? db.all('SELECT * FROM departments ORDER BY name COLLATE NOCASE')
    : db.all(`SELECT * FROM departments WHERE id IN (SELECT department_id FROM department_members WHERE user_id=?)
              OR id IN (SELECT p.department_id FROM projects p JOIN project_roles r ON r.project_id=p.id WHERE r.user_id=?) ORDER BY name COLLATE NOCASE`, user.id, user.id);
  // Списки ID передаются одним JSON-параметром: число переменных в запросе SQLite ограничено.
  const deptIds = JSON.stringify(departments.map(d => d.id));
  const departmentMembers = departments.length
    ? db.all(`SELECT dm.department_id, dm.user_id FROM department_members dm WHERE dm.department_id IN (SELECT value FROM json_each(?))`, deptIds)
    : [];
  const projects = (admin
    ? db.all('SELECT * FROM projects ORDER BY archived ASC, name COLLATE NOCASE')
    : db.all(`SELECT p.* FROM projects p LEFT JOIN project_roles r ON r.project_id=p.id AND r.user_id=? WHERE r.rank IS NOT NULL OR p.lead_id=? ORDER BY p.archived ASC, p.name COLLATE NOCASE`, user.id, user.id)
  ).map(p => ({ ...p, my_role: projectRole(db, user, p.id) }));
  const projectIds = projects.map(p => p.id);
  const pids = JSON.stringify(projectIds);
  const projectMembers = projectIds.length
    ? db.all(`SELECT project_id,user_id,role FROM project_members WHERE project_id IN (SELECT value FROM json_each(?))`, pids)
    : [];
  const statuses = projectIds.length
    ? db.all(`SELECT * FROM statuses WHERE project_id IN (SELECT value FROM json_each(?)) ORDER BY project_id, position, id`, pids)
    : [];
  const fields = projectIds.length
    ? db.all(`SELECT * FROM fields WHERE project_id IN (SELECT value FROM json_each(?)) ORDER BY project_id, position, id`, pids).map(f => ({ ...f, options: parseJson(f.options, []), is_required: !!f.is_required, visible: !!f.visible, show_on_card: !!f.show_on_card }))
    : [];
  const taskRows = projectIds.length
    ? db.all(`SELECT * FROM tasks WHERE project_id IN (SELECT value FROM json_each(?)) ORDER BY project_id, position, id`, pids)
    : [];
  const assignees = new Map();
  for (const a of db.all('SELECT task_id,user_id FROM task_assignees ORDER BY task_id, position')) {
    if (assignees.has(a.task_id)) assignees.get(a.task_id).push(a.user_id); else assignees.set(a.task_id, [a.user_id]);
  }
  const taskViewers = viewersByOwner(db.all('SELECT task_id AS owner,user_id,group_id FROM task_viewers'));
  const controllers = new Map();
  for (const c of db.all('SELECT task_id,user_id FROM task_controllers ORDER BY task_id, position')) {
    if (controllers.has(c.task_id)) controllers.get(c.task_id).push(c.user_id); else controllers.set(c.task_id, [c.user_id]);
  }
  const rule = controlRule(db), roles = new Map(projects.map(p => [p.id, p.my_role]));
  const myGroups = new Set(db.all('SELECT group_id FROM group_members WHERE user_id=?', user.id).map(g => g.group_id));
  const opened = (v) => !!v && (v.users.includes(user.id) || v.groups.some(g => myGroups.has(g)));
  const managed = new Set(projects.filter(p => p.my_role === 'manager').map(p => p.id));
  // Условие совпадает с canAccessTask, но проверяется без отдельного запроса на каждую задачу.
  const tasks = taskRows
    .filter(t => t.visibility !== 'restricted' || managed.has(t.project_id) || t.reporter_id === user.id || assignees.get(t.id)?.includes(user.id) || controllers.get(t.id)?.includes(user.id) || opened(taskViewers.get(t.id)))
    .map(t => {
      const control = controllers.get(t.id) || [], role = roles.get(t.project_id);
      // can_edit — право менять все поля задачи, а не только статус.
      return { ...taskOut(t, assignees.get(t.id) || [], taskViewers.get(t.id)), control_ids: control, can_edit: role !== 'reader' && rule.allows(user, role, t, control) };
    });
  const tids = JSON.stringify(tasks.map(t => t.id));
  const ofTasks = 'IN (SELECT value FROM json_each(?))';
  const comments = db.all(`SELECT * FROM comments WHERE task_id ${ofTasks} ORDER BY created_at, id`, tids);
  // Полная история задачи загружается отдельно: GET /api/tasks/:id/history.
  const history = db.all(`SELECT * FROM task_history WHERE task_id ${ofTasks} ORDER BY created_at DESC, id DESC LIMIT ?`, tids, fullHistory ? -1 : STATE_HISTORY_LIMIT);
  const boards = projectIds.length
    ? db.all(`SELECT * FROM boards WHERE project_id IN (SELECT value FROM json_each(?)) ORDER BY project_id, id`, pids).map(b => ({ ...b, filters: parseJson(b.filters, {}), card_fields: parseJson(b.card_fields, []) }))
    : [];
  const sprints = projectIds.length
    ? db.all(`SELECT * FROM sprints WHERE project_id IN (SELECT value FROM json_each(?)) ORDER BY project_id, id`, pids)
    : [];
  const dashboards = (admin
    ? db.all('SELECT * FROM dashboards ORDER BY id')
    : db.all('SELECT * FROM dashboards WHERE owner_id=? OR shared=1 ORDER BY id', user.id)
  ).map(d => ({ ...d, shared: !!d.shared, widgets: parseJson(d.widgets, []) }));
  const reports = (admin
    ? db.all('SELECT * FROM reports ORDER BY id')
    : db.all('SELECT * FROM reports WHERE owner_id=? OR shared=1 ORDER BY id', user.id)
  ).map(r => ({ ...r, shared: !!r.shared, config: parseJson(r.config, {}) }));
  const noteViewers = viewersByOwner(db.all('SELECT note_id AS owner,user_id,group_id FROM note_viewers'));
  const notes = db.all('SELECT * FROM notes ORDER BY updated_at DESC')
    .map(n => ({ ...n, pinned: !!n.pinned, viewer_user_ids: noteViewers.get(n.id)?.users || [], viewer_group_ids: noteViewers.get(n.id)?.groups || [], shared_with_me: n.user_id !== user.id && (n.visibility === 'all' || (n.visibility === 'shared' && opened(noteViewers.get(n.id)))) }))
    .filter(n => admin || n.user_id === user.id || n.shared_with_me);
  const attachments = db.all(`SELECT * FROM attachments WHERE project_id IN (SELECT value FROM json_each(?)) AND (task_id IS NULL OR task_id ${ofTasks}) ORDER BY id`, pids, tids);
  const discussions = topicsState(db, user);
  const events = (admin ? db.all('SELECT * FROM events ORDER BY start_at') : db.all('SELECT * FROM events WHERE user_id=? ORDER BY start_at', user.id)).map(e => ({ ...e, all_day: !!e.all_day }));
  return {
    version,
    server: { name: APP_NAME, version: VERSION, now: nowISO(), offline: true },
    me: { ...publicUser(user), impersonated_by: user.impersonated_by || null, can_create_projects: canCreateProjects(user), is_leader: isLeader(db, user), can_timesheet: !!timesheetAccess(db, user), guard: sessionGuard(db, user), totp: !!user.totp_enabled, totp_required: totpRequired(db, user.role), prefs: parseJson(user.prefs, {}) },
    wiki_url: getMeta(db, 'wiki_url', ''),
    users, departments, department_members: departmentMembers,
    projects, project_members: projectMembers, statuses, fields, tasks, comments, history,
    boards, sprints, dashboards, reports, notes, events, attachments,
    // Связь видна, только если доступны обе задачи.
    task_links: db.all(`SELECT kind,from_id,to_id FROM task_links WHERE from_id ${ofTasks} AND to_id ${ofTasks}`, tids, tids),
    user_groups: db.all('SELECT * FROM user_groups ORDER BY name COLLATE NOCASE'),
    group_members: db.all('SELECT group_id,user_id FROM group_members'),
    project_groups: db.all('SELECT project_id,group_id,role FROM project_groups WHERE project_id IN (SELECT value FROM json_each(?))', pids),
    // Чьи личные данные доступны; сами данные в общее состояние не попадают.
    personal_owner_ids: allUsers.filter(u => canViewPersonal(db, user, u.id)).map(u => u.id),
    personal_access: admin ? db.all('SELECT owner_id,viewer_id FROM personal_access') : [],
    ...discussions,
    notifications: db.all(`SELECT id,kind,task_id,topic_id,feedback_id,actor_name,created_at,read_at FROM notifications WHERE user_id=? AND (task_id IS NULL OR task_id ${ofTasks}) AND (topic_id IS NULL OR topic_id ${ofTasks}) ORDER BY id DESC LIMIT 100`, user.id, tids, JSON.stringify(discussions.topics.map(t => t.id))),
    feedback: db.all('SELECT * FROM feedback ORDER BY created_at DESC, id DESC'),
    feedback_comments: db.all('SELECT * FROM feedback_comments ORDER BY created_at, id'),
  };
}

async function readBody(req, maxBytes = MAX_BODY, raw = false) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size <= maxBytes) { chunks.push(c); return; }
      // Дочитываем лишнее без сохранения, иначе клиент увидит обрыв связи вместо ответа 413.
      chunks = [];
      reject(new HttpError(413, `Слишком большой запрос: допускается не более ${Math.round(maxBytes / 1024 / 1024)} МБ`));
      if (size > maxBytes + MAX_SYNC_BODY) req.destroy();
    });
    req.on('end', () => {
      if (size > maxBytes) return;
      if (raw) return resolve(Buffer.concat(chunks));
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(new HttpError(400, 'Некорректный JSON в запросе')); }
    });
    req.on('error', reject);
  });
}

/** Запрос с того же компьютера, где работает сервер (в том числе по его LAN-адресу). */
export function isLocalAddress(address) {
  const ip = String(address || '').replace(/^::ffff:/, '');
  if (ip === '::1' || ip.startsWith('127.')) return true;
  return Object.values(os.networkInterfaces()).some(list => (list || []).some(i => i.address === ip));
}

function clientIp(req) {
  return req.socket.remoteAddress || 'unknown';
}

function normalized(v) {
  if (v == null) return null;
  if (Array.isArray(v) || typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

function touchTaskTimestamps(db, projectId, statusId, userId, ts) {
  // When a workflow column changes category, keep completion timestamps consistent.
  const status = db.get('SELECT * FROM statuses WHERE id=?', statusId);
  const rows = db.all('SELECT t.*, s.category FROM tasks t JOIN statuses s ON s.id=t.status_id WHERE t.project_id=? AND t.status_id=?', projectId, statusId);
  if (!rows.length) return;
  if (status.category === 'done') {
    for (const t of rows) {
      if (!t.completed_at) {
        const actual = t.actual_date || todayISO(new Date(ts));
        db.run('UPDATE tasks SET completed_at=?, actual_date=?, updated_at=? WHERE id=?', ts, actual, ts, t.id);
        recordHistory(db, t.id, userId, { status_category: { oldValue: 'not_done', newValue: 'done' } }, ts);
      }
    }
  } else {
    for (const t of rows) {
      if (t.completed_at) {
        db.run('UPDATE tasks SET completed_at=NULL, updated_at=? WHERE id=?', ts, t.id);
        recordHistory(db, t.id, userId, { status_category: { oldValue: 'done', newValue: status.category } }, ts);
      }
    }
  }
}

function defaultWidgets() {
  return [
    { id: 'w-kpi', type: 'kpi', title: 'Ключевые показатели', span: 12, config: {} },
    { id: 'w-my', type: 'my_tasks', title: 'Мои задачи', span: 7, config: { limit: 6 } },
    { id: 'w-status', type: 'status_chart', title: 'Задачи по статусам', span: 5, config: {} },
    { id: 'w-workload', type: 'workload_chart', title: 'Загрузка команды', span: 7, config: {} },
    { id: 'w-activity', type: 'activity', title: 'Последние события', span: 5, config: { limit: 8 } },
  ];
}

export function createApi({ db, dataDir, tlsMode = 'off', port = 4380, host = '0.0.0.0', log = nullLogger, desktop = null }) {
  db.desktop = desktop;
  const routes = [];
  const add = (method, pattern, handler, opts = {}) => {
    const keys = [];
    const regex = new RegExp('^' + pattern.replace(/:([a-zA-Z]+)/g, (_, key) => { keys.push(key); return '(\\d+)'; }) + '$');
    routes.push({ method, pattern, regex, keys, handler, public: !!opts.public, setup: !!opts.setup, raw: !!opts.raw, maxBytes: opts.maxBytes || MAX_BODY });
  };

  const twoFactor = createTwoFactor({ db, dataDir, log });
  const loginAttempts = new Map();
  const loginCounter = (key, now) => {
    let c = loginAttempts.get(key);
    if (!c || c.reset <= now) { c = { count: 0, reset: now + LOGIN_WINDOW_MS }; loginAttempts.set(key, c); }
    return c;
  };


  // ---------- public / auth ----------
  add('GET', '/api/public', () => ({
    name: APP_NAME, version: VERSION,
    setupRequired: !db.get('SELECT id FROM users LIMIT 1'),
    serverTime: nowISO(),
  }), { public: true });

  /** Сеанс Windows, из которого открыт браузер, если он на этом же компьютере. */
  const deskOf = async (ctx) => (db.desktop && isLocalAddress(clientIp(ctx.req)) ? db.desktop.identify(ctx.req.socket.remotePort, ctx.req.socket.localPort) : null);

  add('POST', '/api/setup', async (ctx) => {
    if (db.get('SELECT id FROM users LIMIT 1')) throw new HttpError(409, 'Первичная настройка уже выполнена');
    if (!isLocalAddress(clientIp(ctx.req)) && process.env.ORBITA_ALLOW_REMOTE_SETUP !== '1') {
      throw new HttpError(403, 'Первичная настройка доступна только на компьютере с сервером. Откройте на нём http://127.0.0.1:' + ctx.req.socket.localPort);
    }
    const { username, password } = ctx.body;
    const uname = requireString(username || 'admin', 'Логин', { min: 3, max: 40 }).toLowerCase();
    if (!/^[a-z0-9._-]+$/.test(uname)) throw new HttpError(400, 'Логин может содержать только латинские буквы, цифры, точку, дефис и подчёркивание');
    const names = resolveNames(ctx.body, { display_name: 'Администратор' });
    validatePassword(password);
    const ts = nowISO();
    const { salt, hash } = hashPassword(password);
    const result = db.tx(() => {
      const uid = db.run(`INSERT INTO users (username,display_name,first_name,last_name,middle_name,email,role,color,password_hash,password_salt,active,created_at,updated_at)
                        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, uname, names.display_name, names.first_name, names.last_name, names.middle_name, '', 'admin', '#6366f1', hash, salt, 1, ts, ts).id;
      const dept = db.run('INSERT INTO departments (name,description,color,created_at,updated_at) VALUES (?,?,?,?,?)',
        'Общий отдел', 'Рабочее пространство организации', '#6366f1', ts, ts).id;
      db.run('INSERT INTO department_members (department_id,user_id) VALUES (?,?)', dept, uid);
      createProjectScaffold(db, { departmentId: dept, key: 'WORK', name: 'Первый проект', description: 'Базовое пространство для ваших задач', color: '#6366f1', leadId: uid, creatorId: uid }, ts);
      audit(db, uid, 'setup', 'workspace', '', 'Создано рабочее пространство', ts);
      setMeta(db, 'created_at', ts);
      return { uid, dept };
    });
    const desk = await deskOf(ctx);
    const session = createSession(db, result.uid, cleanString(ctx.body.device || 'desktop', 100), null, desk);
    return { token: session.token, expires_at: session.expires_at, state: buildState(db, { ...getUserRow(db, result.uid), desk }) };
  }, { public: true });

  add('POST', '/api/auth/login', async (ctx) => {
    const username = cleanString(ctx.body.username, 80).toLowerCase();
    const password = String(ctx.body.password || '');
    if (!username || !password) throw new HttpError(400, 'Введите логин и пароль');
    const ip = clientIp(ctx.req);
    const pairKey = `${ip}|${username}`;
    const now = Date.now();
    if (loginAttempts.size > 5000) for (const [k, c] of loginAttempts) if (c.reset <= now) loginAttempts.delete(k);
    const byIp = loginCounter(ip, now);
    const byPair = loginCounter(pairKey, now);
    const blocked = byPair.count >= LOGIN_LIMIT_PAIR ? byPair : byIp.count >= LOGIN_LIMIT_IP ? byIp : null;
    if (blocked && !blocked.reported) {
      blocked.reported = true; // одна запись на блокировку, а не на каждую попытку
      audit(db, null, 'login_blocked', 'user', '', `IP: ${ip}, логин: ${username}`);
    }
    if (blocked) throw new HttpError(429, `Слишком много попыток входа. Повторите через ${Math.ceil((blocked.reset - now) / 60000)} мин.`);
    // Попытка учитывается до проверки, чтобы параллельные запросы не обходили лимит.
    byIp.count++; byPair.count++;
    const user = db.get('SELECT * FROM users WHERE username=?', username);
    // Для неизвестного логина тоже считаем хэш: время ответа не выдаёт, существует ли пользователь.
    const matches = await verifyPassword(password, user ? user.password_salt : DUMMY_PASSWORD.salt, user ? user.password_hash : DUMMY_PASSWORD.hash);
    if (!user || !user.active || !matches) {
      audit(db, user ? user.id : null, 'login_failed', 'user', user ? user.id : '', `IP: ${ip}, логин: ${username}`);
      throw new HttpError(401, 'Неверный логин или пароль');
    }
    let factor = null;
    if (user.totp_enabled) {
      // Пароль верный: просьба ввести код — это не попытка подбора.
      if (!String(ctx.body.code || '').trim()) { byIp.count--; byPair.count--; return { need_code: true }; }
      const key = `login|${user.id}`; twoFactor.reserve(key, 20);
      factor = twoFactor.check(user.id, ctx.body.code);
      if (!factor) { audit(db, user.id, 'login_failed', 'user', user.id, `IP: ${ip}, неверный код`); throw new HttpError(401, 'Неверный код'); }
      twoFactor.release(key);
    }
    byIp.count--;
    loginAttempts.delete(pairKey);
    const desk = isAdmin(user) ? await deskOf(ctx) : null;
    const session = createSession(db, user.id, cleanString(ctx.body.device || 'desktop', 100), null, desk);
    audit(db, user.id, 'login', 'user', user.id, `IP: ${ip}`);
    const out = { token: session.token, expires_at: session.expires_at, ...(factor === 'recovery' ? { recovery_left: twoFactor.left(user.id) } : {}) };
    return totpPending(db, user) ? { ...out, setup: 'totp' } : { ...out, state: buildState(db, { ...user, desk }) };
  }, { public: true });

  add('POST', '/api/auth/logout', (ctx) => {
    audit(db, ctx.user.id, ctx.user.impersonated_by ? 'impersonate_end' : 'logout', 'user', ctx.user.id);
    revokeSession(db, ctx.token);
    return { ok: true };
  }, { setup: true });
  add('GET', '/api/auth/me', (ctx) => ({ user: publicUser(ctx.user), impersonated_by: ctx.user.impersonated_by || null }));
  add('GET', '/api/state', (ctx) => {
    const version = db.dataVersion();
    if (ctx.url.searchParams.get('since') === version) return { unchanged: true, version };
    return buildState(db, ctx.user);
  });

  add('POST', '/api/auth/change-password', async (ctx) => {
    const current = String(ctx.body.current_password || '');
    const next = validatePassword(ctx.body.new_password);
    const row = getUserRow(db, ctx.user.id);
    if (!await verifyPassword(current, row.password_salt, row.password_hash)) throw new HttpError(400, 'Текущий пароль указан неверно');
    const { salt, hash } = hashPassword(next);
    db.run('UPDATE users SET password_hash=?, password_salt=?, updated_at=? WHERE id=?', hash, salt, nowISO(), ctx.user.id);
    revokeUserSessions(db, ctx.user.id);
    audit(db, ctx.user.id, 'password_change', 'user', ctx.user.id);
    const session = createSession(db, ctx.user.id, 'desktop', ctx.user.impersonated_by, ctx.user.desk);
    return { ok: true, token: session.token, expires_at: session.expires_at };
  });

  // ---------- users / god mode ----------
  add('POST', '/api/users', (ctx) => {
    requireAdmin(ctx.user);
    const uname = requireString(ctx.body.username, 'Логин', { min: 3, max: 40 }).toLowerCase();
    if (!/^[a-z0-9._-]+$/.test(uname)) throw new HttpError(400, 'Недопустимый логин');
    if (db.get('SELECT id FROM users WHERE username=?', uname)) throw new HttpError(409, 'Пользователь с таким логином уже существует');
    const password = validatePassword(ctx.body.password);
    const role = USER_ROLES.includes(ctx.body.role) ? ctx.body.role : 'member';
    const names = resolveNames(ctx.body);
    const email = cleanString(ctx.body.email, 120);
    const color = sanitizeColor(ctx.body.color, COLORS[Math.floor(Math.random() * COLORS.length)]);
    const ts = nowISO();
    const { salt, hash } = hashPassword(password);
    const r = db.run(`INSERT INTO users (username,display_name,first_name,last_name,middle_name,avatar,personal_viewer,email,role,color,password_hash,password_salt,active,created_at,updated_at)
                      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, uname, names.display_name, names.first_name, names.last_name, names.middle_name, optionalAvatar(ctx.body.avatar), boolInt(ctx.body.personal_viewer), email, role, color, hash, salt, boolInt(ctx.body.active ?? true), ts, ts);
    audit(db, ctx.user.id, 'user_create', 'user', r.id, `Логин: ${uname}, роль: ${role}`);
    return { id: r.id };
  });

  add('PATCH', '/api/users/:id', (ctx) => {
    requireAdmin(ctx.user);
    const target = getUserRow(db, ctx.params.id);
    const b = ctx.body;
    const ts = nowISO();
    const next = { ...target };
    if (b.username !== undefined) {
      const uname = requireString(b.username, 'Логин', { min: 3, max: 40 }).toLowerCase();
      if (!/^[a-z0-9._-]+$/.test(uname)) throw new HttpError(400, 'Недопустимый логин');
      if (db.get('SELECT id FROM users WHERE username=? AND id<>?', uname, target.id)) throw new HttpError(409, 'Логин уже занят');
      next.username = uname;
    }
    Object.assign(next, resolveNames(b, target));
    if (b.email !== undefined) next.email = cleanString(b.email, 120);
    if (b.avatar !== undefined) next.avatar = optionalAvatar(b.avatar);
    if (b.personal_viewer !== undefined) next.personal_viewer = boolInt(b.personal_viewer);
    if (b.color !== undefined) next.color = sanitizeColor(b.color, target.color);
    if (b.role !== undefined) {
      if (!USER_ROLES.includes(b.role)) throw new HttpError(400, 'Некорректная роль');
      next.role = b.role;
    }
    if (b.active !== undefined) next.active = boolInt(b.active);
    const activeAdmins = db.all("SELECT id FROM users WHERE role='admin' AND active=1").map(u => u.id);
    const removingAdmin = target.role === 'admin' && target.active && (next.role !== 'admin' || !next.active);
    if (removingAdmin && activeAdmins.filter(id => id !== target.id).length === 0) throw new HttpError(409, 'Нельзя лишить прав последнего активного администратора');
    if (target.id === ctx.user.id && !next.active) throw new HttpError(409, 'Нельзя отключить собственную учётную запись');
    db.run('UPDATE users SET username=?,display_name=?,first_name=?,last_name=?,middle_name=?,avatar=?,personal_viewer=?,email=?,role=?,color=?,active=?,updated_at=? WHERE id=?',
      next.username, next.display_name, next.first_name, next.last_name, next.middle_name, next.avatar, next.personal_viewer, next.email, next.role, next.color, next.active, ts, target.id);
    if (b.password) {
      const pwd = validatePassword(b.password);
      const { salt, hash } = hashPassword(pwd);
      db.run('UPDATE users SET password_hash=?, password_salt=?, updated_at=? WHERE id=?', hash, salt, ts, target.id);
      revokeUserSessions(db, target.id);
    }
    if (!next.active) revokeUserSessions(db, target.id);
    else if (next.role !== 'admin') db.run('DELETE FROM sessions WHERE impersonated_by=?', target.id);
    const changes = Object.keys(b).filter(k => k !== 'password');
    audit(db, ctx.user.id, 'user_update', 'user', target.id, `Изменено: ${changes.join(', ') || 'пароль'}`);
    return { ok: true };
  });

  add('DELETE', '/api/users/:id', (ctx) => {
    requireAdmin(ctx.user);
    const target = getUserRow(db, ctx.params.id);
    if (target.id === ctx.user.id) throw new HttpError(409, 'Нельзя удалить собственную учётную запись');
    if (target.role === 'admin' && target.active) {
      const others = db.get("SELECT COUNT(*) AS n FROM users WHERE role='admin' AND active=1 AND id<>?", target.id).n;
      if (others === 0) throw new HttpError(409, 'Нельзя удалить последнего администратора');
    }
    audit(db, ctx.user.id, 'user_delete', 'user', target.id, `Логин: ${target.username}`);
    revokeUserSessions(db, target.id);
    db.tx(() => {
      db.run('DELETE FROM users WHERE id=?', target.id);
      // Первым исполнителем становится следующий из оставшихся.
      db.run(`UPDATE tasks SET assignee_id=(SELECT user_id FROM task_assignees a WHERE a.task_id=tasks.id ORDER BY position LIMIT 1)
              WHERE assignee_id IS NULL AND id IN (SELECT task_id FROM task_assignees)`);
    });
    return { ok: true };
  });

  add('POST', '/api/admin/impersonate', (ctx) => {
    requireAdmin(ctx.user);
    const target = getUserRow(db, ctx.body.user_id);
    if (target.id === ctx.user.id) throw new HttpError(400, 'Вы уже действуете от своего имени');
    if (!target.active) throw new HttpError(409, 'Пользователь отключён');
    // Из сеанса «от имени» можно войти дальше: ответственным остаётся исходный администратор.
    const adminId = ctx.user.impersonated_by || ctx.user.id;
    const session = createSession(db, target.id, `impersonation by ${ctx.user.username}`, adminId, ctx.user.desk);
    audit(db, ctx.user.id, 'impersonate_start', 'user', target.id, `Вход в режим бога от имени ${target.username}`);
    return { token: session.token, expires_at: session.expires_at, state: buildState(db, { ...target, impersonated_by: adminId, desk: ctx.user.desk }) };
  });

  add('GET', '/api/admin/session-guard', (ctx) => {
    requireAdmin(ctx.user);
    return { watching: !!db.desktop?.working, supported: !!db.desktop, idle_minutes: Number(getMeta(db, 'admin_idle_minutes', IDLE_DEFAULT)) };
  });
  add('POST', '/api/admin/session-guard', (ctx) => {
    requireAdmin(ctx.user);
    const minutes = optionalInt(ctx.body.idle_minutes, 'Время бездействия', { min: 0, max: 1440 }) ?? IDLE_DEFAULT;
    setMeta(db, 'admin_idle_minutes', minutes);
    audit(db, ctx.user.id, 'session_guard', 'settings', '', minutes ? `Выход администратора через ${minutes} мин. бездействия` : 'Выход по бездействию отключён');
    return { ok: true };
  });

  add('GET', '/api/admin/audit', (ctx) => {
    requireAdmin(ctx.user);
    const q = ctx.url.searchParams;
    const limit = Math.min(1000, Math.max(1, Number(q.get('limit')) || 200));
    const where = [], params = [];
    const cond = (sql, ...values) => { where.push(sql); params.push(...values); };
    if (q.get('before')) cond('id<?', parseId(q.get('before')));
    if (q.get('user')) { const id = parseId(q.get('user')); cond('(user_id=? OR acting_admin_id=?)', id, id); }
    if (q.get('action')) cond('action=?', q.get('action'));
    if (q.get('impersonated')) cond('acting_admin_id IS NOT NULL');
    for (const [name, op] of [['from', '>='], ['to', '<']]) {
      if (!q.get(name)) continue;
      const d = new Date(q.get(name)); if (Number.isNaN(d.getTime())) throw new HttpError(400, 'Некорректная дата в фильтре журнала');
      cond(`created_at${op}?`, d.toISOString());
    }
    if (q.get('q')) {
      const like = `%${escapeLike(q.get('q').slice(0, 200).toLowerCase())}%`;
      cond("(lower_u(details) LIKE ? ESCAPE '\\' OR lower_u(user_name) LIKE ? ESCAPE '\\' OR lower_u(acting_admin_name) LIKE ? ESCAPE '\\')", like, like, like);
    }
    const rows = db.all(`SELECT * FROM audit_log ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT ?`, ...params, limit + 1);
    return { entries: rows.slice(0, limit), hasMore: rows.length > limit, retentionDays: Number(getMeta(db, 'audit_retention_days', '0')) };
  });

  add('PUT', '/api/admin/audit-retention', (ctx) => {
    requireAdmin(ctx.user);
    const days = Number(ctx.body.days);
    if (!AUDIT_RETENTION.includes(days)) throw new HttpError(400, 'Недопустимый срок хранения журнала');
    setMeta(db, 'audit_retention_days', days);
    const deleted = pruneAudit(db);
    audit(db, ctx.user.id, 'audit_retention', 'audit', '', `Срок хранения: ${days ? days + ' дн.' : 'без ограничения'}, удалено записей: ${deleted}`);
    return { ok: true, deleted };
  });

  add('GET', '/api/admin/deleted-tasks', (ctx) => {
    requireAdmin(ctx.user);
    const pid = parseId(ctx.url.searchParams.get('project_id'));
    return { tasks: db.all('SELECT task_id,key,title,deleted_at FROM deleted_tasks WHERE project_id=? ORDER BY task_id DESC LIMIT 1000', pid) };
  });
  add('GET', '/api/admin/deleted-tasks/:id', (ctx) => {
    requireAdmin(ctx.user);
    const t = db.get('SELECT * FROM deleted_tasks WHERE task_id=?', parseId(ctx.params.id));
    if (!t) throw new HttpError(404, 'История этой задачи не сохранилась');
    return { key: t.key, title: t.title, deleted_at: t.deleted_at, history: parseJson(t.data, {}).history || [] };
  });

  add('GET', '/api/admin/server-log', (ctx) => {
    requireAdmin(ctx.user);
    audit(db, ctx.user.id, 'log_download', 'log');
    resDownload(ctx.res, log.readAll(), `orbita-server-${todayISO()}.log`, 'text/plain; charset=utf-8');
    return { __handled: true };
  });

  // Ошибки интерфейса с компьютеров сотрудников попадают в журнал сервера.
  const clientLogCounters = new Map();
  add('POST', '/api/client-log', (ctx) => {
    const now = Date.now();
    let c = clientLogCounters.get(ctx.user.id);
    if (!c || c.reset <= now) clientLogCounters.set(ctx.user.id, c = { count: 0, reset: now + LOGIN_WINDOW_MS });
    for (const e of (Array.isArray(ctx.body.entries) ? ctx.body.entries : []).slice(0, 20)) {
      if (!e || typeof e !== 'object' || c.count++ >= CLIENT_LOG_LIMIT) continue;
      log.error('client', cleanString(e.message, 500), { user: ctx.user.id, page: cleanString(e.page, 100), at: cleanString(e.time, 40), repeat: Number(e.count) > 1 ? Number(e.count) : null }, cleanString(e.stack, 3000) || null);
    }
    return { ok: true };
  });

  add('GET', '/api/admin/system', (ctx) => {
    requireAdmin(ctx.user);
    const counts = {};
    for (const table of ['users', 'user_groups', 'departments', 'projects', 'tasks', 'comments', 'attachments', 'notes', 'events', 'dashboards', 'reports', 'feedback', 'topics', 'timesheet_entries']) {
      counts[table] = db.get(`SELECT COUNT(*) AS n FROM ${table}`).n;
    }
    let dbSize = 0;
    try { dbSize = fs.statSync(db.file).size; } catch { /* ignore */ }
    return {
      logFile: log.file, logSize: log.size(),
      wikiUrl: getMeta(db, 'wiki_url', ''), scheme: ctx.req.socket.encrypted || tlsMode !== 'off' ? 'https' : 'http',
      version: VERSION, dataDir, dbFile: db.file, dbSize, counts, port: ctx.req?.socket?.localPort || port, host,
      uptimeSec: Math.round(process.uptime()), platform: process.platform, node: process.version,
      interfaces: Object.entries(os.networkInterfaces()).flatMap(([name, list]) => (list || []).filter(i => i.family === 'IPv4' && !i.internal).map(i => ({ name, address: i.address }))),
      usbCursors: db.all('SELECT c.user_id,c.device_id,c.cursor,c.last_sync_at,u.username FROM usb_cursors c JOIN users u ON u.id=c.user_id ORDER BY c.last_sync_at DESC'),
    };
  });

  add('PUT', '/api/admin/wiki', (ctx) => {
    requireAdmin(ctx.user);
    const text = cleanString(ctx.body.url, 300); let url = '';
    if (text) {
      let u; try { u = new URL(/^https?:\/\//i.test(text) ? text : 'https://' + text); } catch { throw new HttpError(400, 'Укажите адрес вики, например https://wiki.zavod.local'); }
      if (u.username || u.password) throw new HttpError(400, 'Адрес не должен содержать логин и пароль');
      // Вставляют и адрес конкретной статьи: нужна только общая часть.
      url = u.origin + u.pathname.replace(/\/a\/.*$/, '').replace(/\/+$/, '');
    }
    setMeta(db, 'wiki_url', url); audit(db, ctx.user.id, 'wiki_url', 'settings', '', url || 'не указан');
    return { ok: true, url };
  });

  add('GET', '/api/admin/backup', (ctx) => {
    requireAdmin(ctx.user);
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*$/, '').replace('T', '-');
    const tmp = path.join(dataDir, `orbita-backup-${stamp}.db`);
    try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch { /* ignore */ }
    db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
    // Файл отдаётся потоком: вместе с вложениями база может не поместиться в память.
    const size = fs.statSync(tmp).size;
    audit(db, ctx.user.id, 'backup_download', 'database', '', `Размер: ${size} байт`);
    ctx.res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="orbita-backup-${stamp}.db"`, 'Content-Length': size, 'Cache-Control': 'no-store' });
    const stream = fs.createReadStream(tmp);
    stream.on('error', (e) => { log.error('api', 'Сбой при отправке резервной копии', {}, e); ctx.res.destroy(); });
    ctx.res.on('close', () => { stream.destroy(); fs.unlink(tmp, () => {}); });
    stream.pipe(ctx.res);
    return { __handled: true };
  });

  // ---------- departments ----------
  add('POST', '/api/departments', (ctx) => {
    requireAdmin(ctx.user);
    const name = requireString(ctx.body.name, 'Название отдела', { max: 120 });
    const ts = nowISO();
    const r = db.run('INSERT INTO departments (name,description,color,created_at,updated_at) VALUES (?,?,?,?,?)',
      name, cleanString(ctx.body.description, 1000), sanitizeColor(ctx.body.color), ts, ts);
    db.run('INSERT OR IGNORE INTO department_members (department_id,user_id) VALUES (?,?)', r.id, ctx.user.id);
    if (Array.isArray(ctx.body.member_ids)) {
      for (const uid of ctx.body.member_ids.map(Number).filter(Number.isInteger)) {
        if (db.get('SELECT id FROM users WHERE id=?', uid)) db.run('INSERT OR IGNORE INTO department_members (department_id,user_id) VALUES (?,?)', r.id, uid);
      }
    }
    audit(db, ctx.user.id, 'department_create', 'department', r.id, name);
    return { id: r.id };
  });

  add('PATCH', '/api/departments/:id', (ctx) => {
    requireAdmin(ctx.user);
    const d = db.get('SELECT * FROM departments WHERE id=?', parseId(ctx.params.id));
    if (!d) throw new HttpError(404, 'Отдел не найден');
    db.run('UPDATE departments SET name=?,description=?,color=?,updated_at=? WHERE id=?',
      ctx.body.name !== undefined ? requireString(ctx.body.name, 'Название отдела', { max: 120 }) : d.name,
      ctx.body.description !== undefined ? cleanString(ctx.body.description, 1000) : d.description,
      ctx.body.color !== undefined ? sanitizeColor(ctx.body.color, d.color) : d.color, nowISO(), d.id);
    audit(db, ctx.user.id, 'department_update', 'department', d.id, d.name);
    return { ok: true };
  });

  add('DELETE', '/api/departments/:id', (ctx) => {
    requireAdmin(ctx.user);
    const d = db.get('SELECT * FROM departments WHERE id=?', parseId(ctx.params.id));
    if (!d) throw new HttpError(404, 'Отдел не найден');
    audit(db, ctx.user.id, 'department_delete', 'department', d.id, d.name);
    db.run('DELETE FROM departments WHERE id=?', d.id);
    return { ok: true };
  });

  add('POST', '/api/departments/:id/members', (ctx) => {
    requireAdmin(ctx.user);
    const did = parseId(ctx.params.id);
    if (!db.get('SELECT id FROM departments WHERE id=?', did)) throw new HttpError(404, 'Отдел не найден');
    const uid = getUserRow(db, ctx.body.user_id).id;
    db.run('INSERT OR IGNORE INTO department_members (department_id,user_id) VALUES (?,?)', did, uid);
    audit(db, ctx.user.id, 'department_member_add', 'department', did, `Пользователь ${uid}`);
    return { ok: true };
  });

  add('DELETE', '/api/departments/:id/members/:userId', (ctx) => {
    requireAdmin(ctx.user);
    db.run('DELETE FROM department_members WHERE department_id=? AND user_id=?', parseId(ctx.params.id), parseId(ctx.params.userId));
    audit(db, ctx.user.id, 'department_member_remove', 'department', ctx.params.id, `Пользователь ${ctx.params.userId}`);
    return { ok: true };
  });

  // ---------- projects ----------
  add('POST', '/api/projects', (ctx) => {
    if (!canCreateProjects(ctx.user)) throw new HttpError(403, 'У вас роль «Читатель»: создавать проекты нельзя');
    const dept = db.get('SELECT * FROM departments WHERE id=?', parseId(ctx.body.department_id));
    if (!dept) throw new HttpError(400, 'Выберите отдел');
    if (!isAdmin(ctx.user) && !db.get('SELECT 1 FROM department_members WHERE department_id=? AND user_id=?', dept.id, ctx.user.id)) {
      throw new HttpError(403, 'Вы не состоите в выбранном отделе');
    }
    const key = projectKey(db, ctx.body.key);
    const name = requireString(ctx.body.name, 'Название проекта', { max: 160 });
    const ts = nowISO();
    let leadId = ctx.user.id;
    if (ctx.body.lead_id) leadId = checkLead(getUserRow(db, ctx.body.lead_id));
    const avatar = optionalAvatar(ctx.body.avatar);
    const template = ctx.body.template_id ? getProject(db, ctx.body.template_id) : null;
    if (template) requireProjectAccess(db, ctx.user, template.id);
    const pid = db.tx(() => {
      db.run('INSERT OR IGNORE INTO department_members (department_id,user_id) VALUES (?,?)', dept.id, ctx.user.id);
      const id = createProjectScaffold(db, {
        departmentId: dept.id, key, name, description: cleanString(ctx.body.description, 3000), color: sanitizeColor(ctx.body.color),
        leadId, startDate: optionalDate(ctx.body.start_date, 'Дата начала'), endDate: optionalDate(ctx.body.end_date, 'Дата окончания'), creatorId: ctx.user.id,
      }, ts);
      db.run('INSERT OR IGNORE INTO project_members (project_id,user_id,role) VALUES (?,?,?)', id, leadId, 'manager');
      db.run('INSERT OR IGNORE INTO department_members (department_id,user_id) VALUES (?,?)', dept.id, leadId);
      if (avatar) db.run('UPDATE projects SET avatar=? WHERE id=?', avatar, id);
      // Свой проект сотрудника: создатель получает полные права на все его задачи.
      if (!isManagerial(db, ctx.user)) db.run('UPDATE projects SET owner_id=? WHERE id=?', ctx.user.id, id);
      if (template) applyTemplate(db, template.id, id, { members: boolInt(ctx.body.copy_members) === 1 }, ts);
      audit(db, ctx.user.id, 'project_create', 'project', id, `${key} ${name}${template ? ` (по образцу ${template.key})` : ''}`);
      return id;
    });
    return { id: pid };
  });

  add('PATCH', '/api/projects/:id', (ctx) => {
    const p = getProject(db, ctx.params.id);
    requireProjectManage(db, ctx.user, p.id);
    const b = ctx.body;
    const ts = nowISO();
    let deptId = p.department_id;
    if (b.department_id !== undefined) {
      const dept = db.get('SELECT id FROM departments WHERE id=?', parseId(b.department_id));
      if (!dept) throw new HttpError(400, 'Отдел не найден');
      if (!isAdmin(ctx.user)) throw new HttpError(403, 'Переносить проект между отделами может только администратор');
      deptId = dept.id;
    }
    const name = b.name !== undefined ? requireString(b.name, 'Название проекта', { max: 160 }) : p.name;
    const key = b.key !== undefined && b.key !== p.key ? projectKey(db, b.key, p.id) : p.key;
    if (key !== p.key && !isAdmin(ctx.user)) throw new HttpError(403, 'Менять код проекта может только администратор');
    let leadId = p.lead_id;
    if (b.lead_id !== undefined) leadId = !b.lead_id ? null : Number(b.lead_id) === p.lead_id ? p.lead_id : checkLead(getUserRow(db, b.lead_id));
    db.tx(() => {
      db.run(`UPDATE projects SET department_id=?,name=?,description=?,color=?,avatar=?,lead_id=?,start_date=?,end_date=?,archived=?,updated_at=? WHERE id=?`,
        deptId, name,
        b.description !== undefined ? cleanString(b.description, 3000) : p.description,
        b.color !== undefined ? sanitizeColor(b.color, p.color) : p.color,
        b.avatar !== undefined ? optionalAvatar(b.avatar) : p.avatar,
        leadId,
        b.start_date !== undefined ? optionalDate(b.start_date, 'Дата начала') : p.start_date,
        b.end_date !== undefined ? optionalDate(b.end_date, 'Дата окончания') : p.end_date,
        b.archived !== undefined ? boolInt(b.archived) : p.archived, ts, p.id);
      if (leadId) {
        db.run('INSERT OR IGNORE INTO project_members (project_id,user_id,role) VALUES (?,?,?)', p.id, leadId, 'manager');
        db.run('UPDATE project_members SET role=? WHERE project_id=? AND user_id=?', 'manager', p.id, leadId);
        db.run('INSERT OR IGNORE INTO department_members (department_id,user_id) VALUES (?,?)', deptId, leadId);
      }
      if (key !== p.key) {
        // Код входит в ключи задач. Номера остаются прежними, updated_at задач не меняем: их содержание то же.
        db.run('UPDATE projects SET key=? WHERE id=?', key, p.id);
        db.run("UPDATE tasks SET key=? || '-' || number WHERE project_id=?", key, p.id);
        audit(db, ctx.user.id, 'project_key', 'project', p.id, `${p.key} → ${key}`);
      }
      audit(db, ctx.user.id, 'project_update', 'project', p.id, name);
    });
    return { ok: true };
  });

  add('DELETE', '/api/projects/:id', (ctx) => {
    const p = getProject(db, ctx.params.id);
    requireProjectManage(db, ctx.user, p.id);
    db.tx(() => {
      archiveTasks(db, db.all('SELECT id,project_id,key,title FROM tasks WHERE project_id=?', p.id), nowISO());
      audit(db, ctx.user.id, 'project_delete', 'project', p.id, `${p.key} ${p.name}`);
      db.run('DELETE FROM projects WHERE id=?', p.id);
    });
    return { ok: true };
  });

  add('POST', '/api/projects/:id/members', (ctx) => {
    const p = getProject(db, ctx.params.id);
    requireProjectManage(db, ctx.user, p.id);
    const target = getUserRow(db, ctx.body.user_id);
    if (!target.active) throw new HttpError(409, 'Пользователь отключён');
    const role = PROJECT_ROLES.includes(ctx.body.role) ? ctx.body.role : 'member';
    db.run(`INSERT INTO project_members (project_id,user_id,role) VALUES (?,?,?)
            ON CONFLICT(project_id,user_id) DO UPDATE SET role=excluded.role`, p.id, target.id, role);
    db.run('INSERT OR IGNORE INTO department_members (department_id,user_id) VALUES (?,?)', p.department_id, target.id);
    audit(db, ctx.user.id, 'project_member_add', 'project', p.id, `${target.username} (${role})`);
    return { ok: true };
  });

  add('DELETE', '/api/projects/:id/members/:userId', (ctx) => {
    const p = getProject(db, ctx.params.id);
    requireProjectManage(db, ctx.user, p.id);
    const uid = parseId(ctx.params.userId);
    if (p.lead_id === uid) throw new HttpError(409, 'Сначала назначьте другого руководителя проекта');
    db.run('DELETE FROM project_members WHERE project_id=? AND user_id=?', p.id, uid);
    audit(db, ctx.user.id, 'project_member_remove', 'project', p.id, `Пользователь ${uid}`);
    return { ok: true };
  });

  // Видимость проекта для групп. role = null — роль берётся из самой группы.
  add('POST', '/api/projects/:id/groups', (ctx) => {
    const p = getProject(db, ctx.params.id);
    requireProjectManage(db, ctx.user, p.id);
    const g = db.get('SELECT * FROM user_groups WHERE id=?', parseId(ctx.body.group_id));
    if (!g) throw new HttpError(404, 'Группа не найдена');
    const role = PROJECT_ROLES.includes(ctx.body.role) ? ctx.body.role : null;
    db.run(`INSERT INTO project_groups (project_id,group_id,role) VALUES (?,?,?)
            ON CONFLICT(project_id,group_id) DO UPDATE SET role=excluded.role`, p.id, g.id, role);
    audit(db, ctx.user.id, 'project_group_add', 'project', p.id, `${g.name} (${role || g.role})`);
    return { ok: true };
  });
  add('DELETE', '/api/projects/:id/groups/:groupId', (ctx) => {
    const p = getProject(db, ctx.params.id);
    requireProjectManage(db, ctx.user, p.id);
    db.run('DELETE FROM project_groups WHERE project_id=? AND group_id=?', p.id, parseId(ctx.params.groupId));
    audit(db, ctx.user.id, 'project_group_remove', 'project', p.id, `Группа ${ctx.params.groupId}`);
    return { ok: true };
  });

  // ---------- statuses ----------
  add('POST', '/api/statuses', (ctx) => {
    const pid = parseId(ctx.body.project_id);
    getProject(db, pid);
    requireProjectManage(db, ctx.user, pid);
    const name = requireString(ctx.body.name, 'Название статуса', { max: 80 });
    const category = ['todo', 'in_progress', 'done'].includes(ctx.body.category) ? ctx.body.category : 'todo';
    const maxPos = db.get('SELECT COALESCE(MAX(position),0) AS p FROM statuses WHERE project_id=?', pid).p;
    const ts = nowISO();
    const r = db.run(`INSERT INTO statuses (project_id,name,color,category,position,wip_limit,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)`,
      pid, name, sanitizeColor(ctx.body.color, '#64748b'), category, maxPos + 1, optionalInt(ctx.body.wip_limit, 'WIP-лимит', { min: 1, max: 999 }), ts, ts);
    if (boolInt(ctx.body.review) && category !== 'done') { db.run('UPDATE statuses SET review=0 WHERE project_id=?', pid); db.run('UPDATE statuses SET review=1 WHERE id=?', r.id); }
    audit(db, ctx.user.id, 'status_create', 'status', r.id, name);
    return { id: r.id };
  });

  add('PATCH', '/api/statuses/:id', (ctx) => {
    const s = getStatus(db, ctx.params.id);
    requireProjectManage(db, ctx.user, s.project_id);
    const b = ctx.body;
    const ts = nowISO();
    const name = b.name !== undefined ? requireString(b.name, 'Название статуса', { max: 80 }) : s.name;
    const category = b.category !== undefined ? (['todo', 'in_progress', 'done'].includes(b.category) ? b.category : null) : s.category;
    if (!category) throw new HttpError(400, 'Некорректная категория статуса');
    if (category !== 'done' && s.category === 'done') {
      const others = db.get("SELECT COUNT(*) AS n FROM statuses WHERE project_id=? AND category='done' AND id<>?", s.project_id, s.id).n;
      if (others === 0) throw new HttpError(409, 'В проекте должен остаться хотя бы один завершающий статус');
    }
    if (b.review !== undefined) {
      if (boolInt(b.review) && category === 'done') throw new HttpError(400, 'Завершающий статус нельзя использовать для проверки');
      // Статус проверки в проекте один.
      if (boolInt(b.review)) db.run('UPDATE statuses SET review=0 WHERE project_id=?', s.project_id);
      db.run('UPDATE statuses SET review=? WHERE id=?', boolInt(b.review), s.id);
    }
    db.run(`UPDATE statuses SET name=?,color=?,category=?,position=?,wip_limit=?,updated_at=? WHERE id=?`,
      name,
      b.color !== undefined ? sanitizeColor(b.color, s.color) : s.color,
      category,
      Number.isFinite(Number(b.position ?? NaN)) ? Number(b.position) : s.position,
      b.wip_limit !== undefined ? optionalInt(b.wip_limit, 'WIP-лимит', { min: 1, max: 999 }) : s.wip_limit,
      ts, s.id);
    if (category !== s.category) touchTaskTimestamps(db, s.project_id, s.id, ctx.user.id, ts);
    audit(db, ctx.user.id, 'status_update', 'status', s.id, name);
    return { ok: true };
  });

  add('DELETE', '/api/statuses/:id', (ctx) => {
    const s = getStatus(db, ctx.params.id);
    requireProjectManage(db, ctx.user, s.project_id);
    const count = db.get('SELECT COUNT(*) AS n FROM statuses WHERE project_id=?', s.project_id).n;
    if (count <= 1) throw new HttpError(409, 'Нельзя удалить единственный статус');
    if (db.get('SELECT id FROM tasks WHERE status_id=? LIMIT 1', s.id)) throw new HttpError(409, 'В статусе есть задачи. Сначала перенесите их в другой статус');
    if (s.category === 'done') {
      const doneCount = db.get("SELECT COUNT(*) AS n FROM statuses WHERE project_id=? AND category='done'", s.project_id).n;
      if (doneCount <= 1) throw new HttpError(409, 'Нельзя удалить единственный завершающий статус');
    }
    db.run('DELETE FROM statuses WHERE id=?', s.id);
    audit(db, ctx.user.id, 'status_delete', 'status', s.id, s.name);
    return { ok: true };
  });

  // ---------- fields ----------
  const checkFieldDefault = (field) => {
    const value = parseFieldDefault(field);
    if (value !== undefined) sanitizeCustomValue(field, value);
  };
  add('POST', '/api/fields', (ctx) => {
    const pid = parseId(ctx.body.project_id);
    getProject(db, pid);
    requireProjectManage(db, ctx.user, pid);
    const label = requireString(ctx.body.label, 'Название поля', { max: 80 });
    const type = ctx.body.type;
    if (!FIELD_TYPES.includes(type)) throw new HttpError(400, 'Некорректный тип поля');
    const ts = nowISO();
    let key = 'cf_' + slugKey(label).slice(0, 22);
    if (db.get('SELECT id FROM fields WHERE project_id=? AND key=?', pid, key)) key = key + '_' + Math.random().toString(36).slice(2, 6);
    const options = ['select', 'multiselect'].includes(type) ? normalizeOptions(ctx.body.options) : [];
    if (['select', 'multiselect'].includes(type) && options.length === 0) throw new HttpError(400, 'Добавьте хотя бы один вариант выбора');
    const defaultValue = cleanString(ctx.body.default_value, 1000);
    checkFieldDefault({ label, type, options: JSON.stringify(options), default_value: defaultValue });
    const maxPos = db.get('SELECT COALESCE(MAX(position),0) AS p FROM fields WHERE project_id=?', pid).p;
    const r = db.run(`INSERT INTO fields (project_id,key,label,type,options,builtin,system_key,is_required,visible,show_on_card,width,position,default_value,description,unit,created_at,updated_at)
                      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      pid, key, label, type, JSON.stringify(options), 0, null, boolInt(ctx.body.is_required), ctx.body.visible === false ? 0 : 1,
      boolInt(ctx.body.show_on_card), ctx.body.width === 'full' ? 'full' : 'half', maxPos + 10, defaultValue, cleanString(ctx.body.description, 500), cleanString(ctx.body.unit, 30), ts, ts);
    audit(db, ctx.user.id, 'field_create', 'field', r.id, `${label} (${type})`);
    return { id: r.id, key };
  });

  add('PATCH', '/api/fields/:id', (ctx) => {
    const f = getField(db, ctx.params.id);
    requireProjectManage(db, ctx.user, f.project_id);
    const b = ctx.body;
    const ts = nowISO();
    let label = f.label, type = f.type, options = parseJson(f.options, []), isRequired = f.is_required, visible = f.visible, showOnCard = f.show_on_card, width = f.width, position = f.position, description = f.description, unit = f.unit, defaultValue = f.default_value;
    if (b.label !== undefined) label = requireString(b.label, 'Название поля', { max: 80 });
    if (b.type !== undefined && b.type !== f.type) {
      if (f.builtin || !FIELD_TYPES.includes(b.type)) throw new HttpError(400, 'Тип системного поля изменять нельзя');
      type = b.type;
    }
    if (b.options !== undefined && ['select', 'multiselect', 'priority'].includes(type)) {
      options = normalizeOptions(b.options);
      if (options.length === 0) throw new HttpError(400, 'Добавьте хотя бы один вариант выбора');
    }
    if (b.is_required !== undefined) isRequired = boolInt(b.is_required);
    if (b.visible !== undefined) visible = boolInt(b.visible);
    if (b.show_on_card !== undefined) showOnCard = boolInt(b.show_on_card);
    if (b.width !== undefined) width = b.width === 'full' ? 'full' : 'half';
    if (Number.isFinite(Number(b.position ?? NaN))) position = Number(b.position);
    if (b.description !== undefined) description = cleanString(b.description, 500);
    if (b.unit !== undefined && !f.builtin) unit = cleanString(b.unit, 30);
    if (b.default_value !== undefined && !f.builtin) {
      defaultValue = cleanString(b.default_value, 1000);
      checkFieldDefault({ label, type, options: JSON.stringify(options), default_value: defaultValue });
    }
    if (['title', 'status'].includes(f.key)) { visible = 1; isRequired = 1; }
    if (f.key === 'assignee' && b.is_required === true) throw new HttpError(400, 'Поле «Исполнитель» нельзя сделать обязательным');
    db.run(`UPDATE fields SET label=?,type=?,options=?,is_required=?,visible=?,show_on_card=?,width=?,position=?,description=?,unit=?,default_value=?,updated_at=? WHERE id=?`,
      label, type, JSON.stringify(options), isRequired, visible, showOnCard, width, position, description, unit, defaultValue, ts, f.id);
    audit(db, ctx.user.id, 'field_update', 'field', f.id, label);
    return { ok: true };
  });

  add('DELETE', '/api/fields/:id', (ctx) => {
    const f = getField(db, ctx.params.id);
    requireProjectManage(db, ctx.user, f.project_id);
    if (f.builtin) throw new HttpError(409, 'Системное поле нельзя удалить — его можно скрыть');
    db.run('DELETE FROM fields WHERE id=?', f.id);
    audit(db, ctx.user.id, 'field_delete', 'field', f.id, f.label);
    return { ok: true };
  });

  // ---------- tasks ----------
  add('POST', '/api/tasks', (ctx) => {
    const pid = parseId(ctx.body.project_id);
    const project = getProject(db, pid);
    requireProjectWrite(db, ctx.user, pid);
    const title = requireString(ctx.body.title, 'Название задачи', { max: 300 });
    const statuses = db.all('SELECT * FROM statuses WHERE project_id=? ORDER BY position,id', pid);
    if (!statuses.length) throw new HttpError(409, 'В проекте нет статусов');
    let status;
    if (ctx.body.status_id) {
      status = statuses.find(s => s.id === Number(ctx.body.status_id));
      if (!status) throw new HttpError(400, 'Статус не принадлежит проекту');
    } else status = statuses[0];
    const chosen = idList(ctx.body.control_ids), controlIds = chosen.length ? chosen : defaultControllers(db, project);
    if (chosen.length) checkAssignees(db, pid, chosen, 'control');
    const control = controlIds.length ? controlIds.includes(ctx.user.id) : canManageProject(db, ctx.user, pid);
    // Завершить задачу и указать фактическую дату может только контролирующий.
    const review = status.category === 'done' && !control;
    const priority = PRIORITIES.includes(ctx.body.priority) ? ctx.body.priority : 'normal';
    const typeField = db.get('SELECT * FROM fields WHERE project_id=? AND key=?', pid, 'type');
    const typeOpts = typeField ? parseJson(typeField.options, []) : [];
    const type = ctx.body.type && typeOpts.some(o => o.value === ctx.body.type) ? ctx.body.type : (typeOpts[0]?.value || 'task');
    const fields = db.all('SELECT * FROM fields WHERE project_id=?', pid);
    const custom = applyCustomDefaults(fields, sanitizeCustomPatch(db, pid, ctx.body.custom || {}, {}, fields.filter(f => !f.builtin)));
    checkRequiredCustom(db, pid, custom, fields.filter(f => !f.builtin));
    const assigneeIds = requestedAssignees(ctx.body) || [];
    checkAssignees(db, pid, assigneeIds);
    const assigneeId = assigneeIds[0] ?? null;
    const restricted = ctx.body.visibility === 'restricted';
    const ts = nowISO();
    const dueDate = optionalDate(ctx.body.due_date, 'Срок выполнения');
    const plannedDate = optionalDate(ctx.body.planned_date, 'Планируемая дата завершения');
    const startDate = optionalDate(ctx.body.start_date, 'Планируемое начало');
    const actualDate = control ? optionalDate(ctx.body.actual_date, 'Фактическая дата') : null;
    const estimate = optionalInt(ctx.body.estimate_minutes, 'Оценка', { max: 100_000_000 }) ?? 0;
    const spent = optionalInt(ctx.body.spent_minutes, 'Затраченное время', { max: 100_000_000 }) ?? 0;
    let tags = Array.isArray(ctx.body.tags) ? ctx.body.tags : [];
    tags = [...new Set(tags.map(t => cleanString(t, 40)).filter(Boolean))].slice(0, 30);
    const done = status.category === 'done' && !review;
    const result = db.tx(() => {
      if (review) status = reviewStatus(db, pid, ts);
      const fresh = db.get('SELECT next_task_number FROM projects WHERE id=?', pid);
      const number = fresh.next_task_number;
      db.run('UPDATE projects SET next_task_number=?, updated_at=? WHERE id=?', number + 1, ts, pid);
      const key = `${project.key}-${number}`;
      const pos = db.get('SELECT COALESCE(MAX(position),0) AS p FROM tasks WHERE project_id=? AND status_id=?', pid, status.id).p + 1024;
      const r = db.run(`INSERT INTO tasks (project_id,number,key,title,description,status_id,priority,assignee_id,reporter_id,start_date,due_date,planned_date,actual_date,assigned_at,completed_at,estimate_minutes,spent_minutes,tags,type,custom_json,position,show_gantt,created_at,updated_at)
                        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        pid, number, key, title, cleanString(ctx.body.description, 20000), status.id, priority, assigneeId, ctx.user.id,
        startDate, dueDate, plannedDate, actualDate || (done ? todayISO(new Date(ts)) : null), assigneeId ? ts : null, done ? ts : null,
        estimate, spent, JSON.stringify(tags), type, JSON.stringify(custom), pos, ctx.body.show_gantt == null ? 1 : boolInt(ctx.body.show_gantt), ts, ts);
      saveAssignees(db, project, r.id, assigneeIds);
      saveControllers(db, project, r.id, controlIds);
      const created = getTask(db, r.id);
      notify(db, 'assigned', created, assigneeIds, ctx.user.id, ts);
      if (review) notifyStatus(db, created, statuses[0], status, true, ctx.user.id, ts);
      if (restricted) { db.run("UPDATE tasks SET visibility='restricted' WHERE id=?", r.id); saveViewers(db, 'task_viewers', 'task_id', r.id, ctx.body); }
      recordHistory(db, r.id, ctx.user.id, { created: { oldValue: null, newValue: key } }, ts);
      logChange(db, 'task', r.id, 'upsert', ctx.user.id, ctx.deviceId, ts);
      audit(db, ctx.user.id, 'task_create', 'task', r.id, `${key} ${title}`);
      return { id: r.id, key };
    });
    return result;
  });

  add('PATCH', '/api/tasks/:id', (ctx) => {
    const rawTask = getTask(db, ctx.params.id);
    // Work on normalized values: tags are stored as JSON text in SQLite and must not be double-encoded on update.
    const task = { ...rawTask, tags: parseJson(rawTask.tags, []) };
    requireTaskAccess(db, ctx.user, task, { write: true });
    const b = ctx.body;
    if (b.base && typeof b.base === 'object') {
      const conflicts = findEditConflicts(loadTask(db, rawTask), b.base, b);
      if (conflicts.length) throw new HttpError(409, 'Задачу уже изменил другой пользователь', { conflicts });
    }
    const ts = nowISO();
    const control = canControl(db, ctx.user, task);
    let oldStatus = null, newStatus = null, review = false;
    const changes = {};
    const next = { ...task };
    const setChange = (field, newValue, transform = v => v) => {
      const oldValue = task[field];
      const nv = transform(newValue);
      if (normalized(oldValue) !== normalized(nv)) {
        next[field] = nv;
        changes[field] = { oldValue, newValue: nv };
      }
    };
    if (b.title !== undefined) {
      const v = requireString(b.title, 'Название задачи', { max: 300 });
      setChange('title', v);
    }
    if (b.description !== undefined) setChange('description', cleanString(b.description, 20000));
    if (b.status_id !== undefined) {
      oldStatus = db.get('SELECT * FROM statuses WHERE id=?', task.status_id);
      newStatus = db.get('SELECT * FROM statuses WHERE id=? AND project_id=?', parseId(b.status_id), task.project_id);
      if (!newStatus) throw new HttpError(400, 'Статус не принадлежит проекту');
      if (newStatus.category === 'done' && oldStatus.category !== 'done' && !control) {
        // Завершает задачу только контролирующий, от остальных она уходит на проверку.
        newStatus = reviewStatus(db, task.project_id, ts); review = true;
      }
      setChange('status_id', newStatus.id, Number);
      if (newStatus.category === 'done' && oldStatus.category !== 'done') {
        next.completed_at = ts;
        changes.completed_at = { oldValue: task.completed_at, newValue: ts };
        if (!next.actual_date) { next.actual_date = todayISO(new Date(ts)); changes.actual_date = { oldValue: null, newValue: next.actual_date }; }
      }
      if (newStatus.category !== 'done' && oldStatus.category === 'done') {
        next.completed_at = null;
        changes.completed_at = { oldValue: task.completed_at, newValue: null };
        // Задачу вернули в работу: при новом завершении дата поставится заново.
        if (task.actual_date) { next.actual_date = null; changes.actual_date = { oldValue: task.actual_date, newValue: null }; }
      }
    }
    if (b.priority !== undefined) {
      if (!PRIORITIES.includes(b.priority)) throw new HttpError(400, 'Некорректный приоритет');
      setChange('priority', b.priority);
    }
    if (b.type !== undefined) {
      const typeField = db.get('SELECT * FROM fields WHERE project_id=? AND key=?', task.project_id, 'type');
      const typeOpts = typeField ? parseJson(typeField.options, []) : [];
      if (typeField && !typeOpts.some(o => o.value === b.type)) throw new HttpError(400, 'Некорректный тип задачи');
      if (typeField) setChange('type', b.type);
    }
    const oldAssignees = assigneesOf(db, task.id);
    let newAssignees = requestedAssignees(b, oldAssignees);
    if (newAssignees && normalized(newAssignees) === normalized(oldAssignees)) newAssignees = undefined;
    if (newAssignees) {
      checkAssignees(db, task.project_id, newAssignees.filter(id => !oldAssignees.includes(id)));
      next.assignee_id = newAssignees[0] ?? null;
      // Один исполнитель записывается в историю в прежнем виде: его понимают и старые версии.
      if (oldAssignees.length <= 1 && newAssignees.length <= 1) changes.assignee_id = { oldValue: task.assignee_id, newValue: next.assignee_id };
      else changes.assignee_ids = { oldValue: oldAssignees, newValue: newAssignees };
      if (!newAssignees.some(id => oldAssignees.includes(id))) {
        next.assigned_at = newAssignees.length ? ts : null;
        changes.assigned_at = { oldValue: task.assigned_at, newValue: next.assigned_at };
      }
    }
    let newControllers;
    if (b.control_ids !== undefined) {
      const old = controllersOf(db, task.id), ids = idList(b.control_ids);
      if (normalized(old) !== normalized(ids)) {
        if (!ids.length) throw new HttpError(400, 'В поле «Контроль» должен остаться хотя бы один пользователь');
        checkAssignees(db, task.project_id, ids.filter(id => !old.includes(id)), 'control');
        newControllers = ids; changes.control_ids = { oldValue: old, newValue: ids };
      }
    }
    if (hasVisibility(b)) {
      if (b.visibility !== undefined) next.visibility = b.visibility === 'restricted' ? 'restricted' : 'project';
      changes.visibility = { oldValue: task.visibility, newValue: next.visibility };
    }
    const dateFields = [['start_date', 'Планируемое начало'], ['due_date', 'Срок выполнения'], ['planned_date', 'Планируемая дата завершения'], ['actual_date', 'Фактическая дата']];
    for (const [field, label] of dateFields) {
      if (b[field] !== undefined) setChange(field, optionalDate(b[field], label));
    }
    if (b.estimate_minutes !== undefined) setChange('estimate_minutes', optionalInt(b.estimate_minutes, 'Оценка', { max: 100_000_000 }) ?? 0);
    if (b.spent_minutes !== undefined) setChange('spent_minutes', optionalInt(b.spent_minutes, 'Затраченное время', { max: 100_000_000 }) ?? 0);
    if (b.position !== undefined) {
      const pos = Number(b.position);
      if (Number.isFinite(pos)) setChange('position', pos);
    }
    if (b.archived !== undefined) setChange('archived', boolInt(b.archived));
    if (b.show_gantt != null) setChange('show_gantt', boolInt(b.show_gantt));
    if (b.tags !== undefined) {
      const tags = Array.isArray(b.tags) ? b.tags : String(b.tags).split(',');
      setChange('tags', [...new Set(tags.map(t => cleanString(t, 40)).filter(Boolean))].slice(0, 30));
    }
    if (b.parent_id !== undefined) {
      if (b.parent_id == null || b.parent_id === '') setChange('parent_id', null);
      else {
        const parentId = parseId(b.parent_id);
        requireTaskAccess(db, ctx.user, getTask(db, parentId), { write: true });
        checkParent(db, task.id, parentId);
        setChange('parent_id', parentId);
      }
    }
    if (b.custom !== undefined) {
      const existing = parseJson(task.custom_json, {});
      next.custom_json = JSON.stringify(sanitizeCustomPatch(db, task.project_id, b.custom, existing));
      const fields = db.all('SELECT * FROM fields WHERE project_id=? AND builtin=0', task.project_id);
      for (const f of fields) {
        const oldV = existing[f.key], newV = parseJson(next.custom_json, {})[f.key];
        if (normalized(oldV) !== normalized(newV)) changes[`custom.${f.key}`] = { oldValue: oldV, newValue: newV };
      }
      const currentCustom = parseJson(next.custom_json, {});
      const requiredUpdating = b.custom && Object.keys(b.custom).length ? fields.filter(f => f.is_required && Object.prototype.hasOwnProperty.call(b.custom, f.key)) : [];
      checkRequiredCustom(db, task.project_id, currentCustom, requiredUpdating);
    }
    if (!control) {
      const auto = ['status_id', 'position', 'completed_at', ...(b.actual_date === undefined ? ['actual_date'] : [])];
      if (Object.keys(changes).some(k => !auto.includes(k))) throw new HttpError(403, 'Вы можете менять только статус задачи: остальные поля меняет пользователь из поля «Контроль»');
    }
    if (Object.keys(changes).length === 0) return { ok: true, unchanged: true, review };
    next.updated_at = ts;
    db.tx(() => {
      if (newAssignees) { saveAssignees(db, getProject(db, task.project_id), task.id, newAssignees); notify(db, 'assigned', task, newAssignees.filter(id => !oldAssignees.includes(id)), ctx.user.id, ts); }
      if (newControllers) saveControllers(db, getProject(db, task.project_id), task.id, newControllers);
      if (changes.status_id) notifyStatus(db, task, oldStatus, newStatus, review, ctx.user.id, ts);
      if (changes.visibility) { db.run('UPDATE tasks SET visibility=? WHERE id=?', next.visibility, task.id); saveViewers(db, 'task_viewers', 'task_id', task.id, b); }
      db.run(`UPDATE tasks SET title=?,description=?,status_id=?,priority=?,assignee_id=?,start_date=?,due_date=?,planned_date=?,actual_date=?,assigned_at=?,completed_at=?,estimate_minutes=?,spent_minutes=?,tags=?,type=?,custom_json=?,position=?,parent_id=?,archived=?,show_gantt=?,updated_at=? WHERE id=?`,
        next.title, next.description, next.status_id, next.priority, next.assignee_id, next.start_date, next.due_date, next.planned_date, next.actual_date,
        next.assigned_at, next.completed_at, next.estimate_minutes, next.spent_minutes, JSON.stringify(next.tags), next.type, next.custom_json, next.position, next.parent_id, next.archived, next.show_gantt, ts, task.id);
      recordHistory(db, task.id, ctx.user.id, changes, ts);
      // Значения полей хранит история задачи, в журнале — только что и кем изменено.
      audit(db, ctx.user.id, 'task_update', 'task', task.id, `${task.key}: ${Object.keys(changes).join(', ')}`, ts);
      logChange(db, 'task', task.id, 'upsert', ctx.user.id, ctx.deviceId, ts);
    });
    return { ok: true, review };
  });

  add('DELETE', '/api/tasks/:id', (ctx) => {
    const task = getTask(db, ctx.params.id);
    requireTaskAccess(db, ctx.user, task, { write: true });
    if (!canManageProject(db, ctx.user, task.project_id) && !canControl(db, ctx.user, task)) {
      throw new HttpError(403, 'Удалить задачу может пользователь из поля «Контроль», руководитель проекта или администратор');
    }
    db.tx(() => {
      archiveTasks(db, [task], nowISO());
      db.run('DELETE FROM tasks WHERE id=?', task.id);
      logChange(db, 'task', task.id, 'delete', ctx.user.id, ctx.deviceId, nowISO());
      audit(db, ctx.user.id, 'task_delete', 'task', task.id, `${task.key} ${task.title}`);
    });
    return { ok: true };
  });

  add('GET', '/api/tasks/:id/history', (ctx) => {
    const task = getTask(db, ctx.params.id);
    requireTaskAccess(db, ctx.user, task);
    return { history: db.all('SELECT * FROM task_history WHERE task_id=? ORDER BY created_at DESC, id DESC', task.id) };
  });

  add('POST', '/api/tasks/:id/comments', (ctx) => {
    const task = getTask(db, ctx.params.id);
    requireTaskAccess(db, ctx.user, task, { write: true });
    const images = readImages(ctx.body.images), body = requireString(ctx.body.body, 'Комментарий', { min: images.length ? 0 : 1, max: 10000 });
    const ts = nowISO();
    return db.tx(() => {
      const { id } = db.run('INSERT INTO comments (task_id,user_id,body,created_at,updated_at) VALUES (?,?,?,?,?)', task.id, ctx.user.id, body, ts, ts);
      for (const i of images) {
        const a = db.run('INSERT INTO attachments (project_id,task_id,comment_id,user_id,name,mime,size,created_at) VALUES (?,?,?,?,?,?,?,?)', task.project_id, task.id, id, ctx.user.id, i.name, i.mime, i.size, ts);
        db.run('INSERT INTO attachment_data (attachment_id,data) VALUES (?,?)', a.id, i.data);
      }
      // Уведомление получает только тот, кому задача доступна.
      const seen = mentionedIds(db, body).filter(uid => canAccessTask(db, db.get('SELECT id,role FROM users WHERE id=?', uid), task));
      notifyOn(db, 'mention', { task_id: task.id }, seen, ctx.user.id, ts);
      db.run('UPDATE tasks SET updated_at=? WHERE id=?', ts, task.id);
      recordHistory(db, task.id, ctx.user.id, { comment: { oldValue: null, newValue: body.slice(0, 200) || 'изображение' } }, ts);
      logChange(db, 'task', task.id, 'upsert', ctx.user.id, ctx.deviceId, ts);
      audit(db, ctx.user.id, 'comment_create', 'comment', id, task.key, ts);
      return { id };
    });
  }, { maxBytes: MAX_IMAGES_BODY });

  add('DELETE', '/api/comments/:id', (ctx) => {
    const c = db.get('SELECT * FROM comments WHERE id=?', parseId(ctx.params.id));
    if (!c) throw new HttpError(404, 'Комментарий не найден');
    const task = getTask(db, c.task_id);
    requireTaskAccess(db, ctx.user, task, { write: true });
    if (c.user_id !== ctx.user.id && !isAdmin(ctx.user)) throw new HttpError(403, 'Можно удалить только свой комментарий');
    db.run('DELETE FROM comments WHERE id=?', c.id);
    const ts = nowISO();
    recordHistory(db, task.id, ctx.user.id, { comment_deleted: { oldValue: null, newValue: null } }, ts);
    audit(db, ctx.user.id, 'comment_delete', 'comment', c.id, task.key, ts);
    return { ok: true };
  });

  // ---------- boards ----------
  add('POST', '/api/boards', (ctx) => {
    const pid = parseId(ctx.body.project_id);
    getProject(db, pid);
    requireProjectManage(db, ctx.user, pid);
    const name = requireString(ctx.body.name, 'Название доски', { max: 100 });
    const swimlane = ['none', 'assignee', 'priority'].includes(ctx.body.swimlane) ? ctx.body.swimlane : 'none';
    const filters = ctx.body.filters && typeof ctx.body.filters === 'object' ? ctx.body.filters : {};
    const cardFields = Array.isArray(ctx.body.card_fields) ? ctx.body.card_fields.map(String).slice(0, 30) : [];
    const ts = nowISO();
    const r = db.run('INSERT INTO boards (project_id,name,swimlane,filters,card_fields,created_at,updated_at) VALUES (?,?,?,?,?,?,?)',
      pid, name, swimlane, JSON.stringify(filters), JSON.stringify(cardFields), ts, ts);
    audit(db, ctx.user.id, 'board_create', 'board', r.id, name);
    return { id: r.id };
  });

  add('PATCH', '/api/boards/:id', (ctx) => {
    const b = getBoard(db, ctx.params.id);
    requireProjectManage(db, ctx.user, b.project_id);
    const ts = nowISO();
    db.run('UPDATE boards SET name=?,swimlane=?,filters=?,card_fields=?,updated_at=? WHERE id=?',
      ctx.body.name !== undefined ? requireString(ctx.body.name, 'Название доски', { max: 100 }) : b.name,
      ctx.body.swimlane !== undefined ? (['none', 'assignee', 'priority'].includes(ctx.body.swimlane) ? ctx.body.swimlane : b.swimlane) : b.swimlane,
      ctx.body.filters !== undefined ? JSON.stringify(ctx.body.filters && typeof ctx.body.filters === 'object' ? ctx.body.filters : {}) : b.filters,
      ctx.body.card_fields !== undefined ? JSON.stringify(Array.isArray(ctx.body.card_fields) ? ctx.body.card_fields.map(String).slice(0, 30) : []) : b.card_fields,
      ts, b.id);
    audit(db, ctx.user.id, 'board_update', 'board', b.id, b.name, ts);
    return { ok: true };
  });

  add('DELETE', '/api/boards/:id', (ctx) => {
    const b = getBoard(db, ctx.params.id);
    requireProjectManage(db, ctx.user, b.project_id);
    const count = db.get('SELECT COUNT(*) AS n FROM boards WHERE project_id=?', b.project_id).n;
    if (count <= 1) throw new HttpError(409, 'В проекте должна остаться хотя бы одна доска');
    db.run('DELETE FROM boards WHERE id=?', b.id);
    audit(db, ctx.user.id, 'board_delete', 'board', b.id, b.name);
    return { ok: true };
  });

  add('POST', '/api/sprints', (ctx) => {
    const pid = parseId(ctx.body.project_id);
    getProject(db, pid);
    requireProjectManage(db, ctx.user, pid);
    const name = requireString(ctx.body.name, 'Название спринта', { max: 100 });
    const ts = nowISO();
    const r = db.run('INSERT INTO sprints (project_id,name,goal,start_date,end_date,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)',
      pid, name, cleanString(ctx.body.goal, 1000), optionalDate(ctx.body.start_date, 'Начало'), optionalDate(ctx.body.end_date, 'Окончание'),
      ['planned', 'active', 'done'].includes(ctx.body.status) ? ctx.body.status : 'planned', ts, ts);
    audit(db, ctx.user.id, 'sprint_create', 'sprint', r.id, name, ts);
    return { id: r.id };
  });
  add('DELETE', '/api/sprints/:id', (ctx) => {
    const s = db.get('SELECT * FROM sprints WHERE id=?', parseId(ctx.params.id));
    if (!s) throw new HttpError(404, 'Спринт не найден');
    requireProjectManage(db, ctx.user, s.project_id);
    db.run('DELETE FROM sprints WHERE id=?', s.id);
    audit(db, ctx.user.id, 'sprint_delete', 'sprint', s.id, s.name);
    return { ok: true };
  });

  // ---------- dashboards / reports ----------
  add('POST', '/api/dashboards', (ctx) => {
    const name = requireString(ctx.body.name, 'Название панели', { max: 100 });
    const widgets = Array.isArray(ctx.body.widgets) ? ctx.body.widgets.slice(0, 40) : [];
    const shared = ctx.body.shared ? 1 : 0;
    if (shared && !isAdmin(ctx.user)) throw new HttpError(403, 'Общие панели может создавать только администратор');
    const ts = nowISO();
    const r = db.run('INSERT INTO dashboards (owner_id,name,shared,widgets,created_at,updated_at) VALUES (?,?,?,?,?,?)',
      ctx.user.id, name, shared, JSON.stringify(widgets), ts, ts);
    audit(db, ctx.user.id, 'dashboard_create', 'dashboard', r.id, name);
    return { id: r.id };
  });

  add('PATCH', '/api/dashboards/:id', (ctx) => {
    const d = getDashboard(db, ctx.params.id);
    if (d.owner_id !== ctx.user.id && !isAdmin(ctx.user)) throw new HttpError(403, 'Можно изменять только свои панели');
    const b = ctx.body;
    const shared = b.shared !== undefined ? (b.shared ? 1 : 0) : d.shared;
    if (shared && !d.shared && !isAdmin(ctx.user)) throw new HttpError(403, 'Общую панель может опубликовать только администратор');
    const widgets = b.widgets !== undefined ? (Array.isArray(b.widgets) ? b.widgets.slice(0, 40) : d.widgets) : d.widgets;
    db.run('UPDATE dashboards SET name=?,shared=?,widgets=?,updated_at=? WHERE id=?',
      b.name !== undefined ? requireString(b.name, 'Название панели', { max: 100 }) : d.name,
      shared, typeof widgets === 'string' ? widgets : JSON.stringify(widgets), nowISO(), d.id);
    audit(db, ctx.user.id, 'dashboard_update', 'dashboard', d.id, d.name);
    return { ok: true };
  });

  add('DELETE', '/api/dashboards/:id', (ctx) => {
    const d = getDashboard(db, ctx.params.id);
    if (d.owner_id !== ctx.user.id && !isAdmin(ctx.user)) throw new HttpError(403, 'Можно удалять только свои панели');
    db.run('DELETE FROM dashboards WHERE id=?', d.id);
    audit(db, ctx.user.id, 'dashboard_delete', 'dashboard', d.id, d.name);
    return { ok: true };
  });

  add('POST', '/api/reports', (ctx) => {
    const name = requireString(ctx.body.name, 'Название отчёта', { max: 100 });
    const config = ctx.body.config && typeof ctx.body.config === 'object' ? ctx.body.config : {};
    const shared = ctx.body.shared ? 1 : 0;
    if (shared && !isAdmin(ctx.user)) throw new HttpError(403, 'Общие отчёты может создавать только администратор');
    const ts = nowISO();
    const r = db.run('INSERT INTO reports (owner_id,name,shared,config,created_at,updated_at) VALUES (?,?,?,?,?,?)',
      ctx.user.id, name, shared, JSON.stringify(config), ts, ts);
    audit(db, ctx.user.id, 'report_create', 'report', r.id, name, ts);
    return { id: r.id };
  });

  add('PATCH', '/api/reports/:id', (ctx) => {
    const r = getReport(db, ctx.params.id);
    if (r.owner_id !== ctx.user.id && !isAdmin(ctx.user)) throw new HttpError(403, 'Можно изменять только свои отчёты');
    const b = ctx.body;
    const shared = b.shared !== undefined ? (b.shared ? 1 : 0) : r.shared;
    if (shared && !r.shared && !isAdmin(ctx.user)) throw new HttpError(403, 'Общий отчёт может опубликовать только администратор');
    const config = b.config !== undefined ? JSON.stringify(b.config && typeof b.config === 'object' ? b.config : {}) : r.config;
    db.run('UPDATE reports SET name=?,shared=?,config=?,updated_at=? WHERE id=?',
      b.name !== undefined ? requireString(b.name, 'Название отчёта', { max: 100 }) : r.name, shared, config, nowISO(), r.id);
    audit(db, ctx.user.id, 'report_update', 'report', r.id, r.name);
    return { ok: true };
  });

  add('DELETE', '/api/reports/:id', (ctx) => {
    const r = getReport(db, ctx.params.id);
    if (r.owner_id !== ctx.user.id && !isAdmin(ctx.user)) throw new HttpError(403, 'Можно удалять только свои отчёты');
    db.run('DELETE FROM reports WHERE id=?', r.id);
    audit(db, ctx.user.id, 'report_delete', 'report', r.id, r.name);
    return { ok: true };
  });

  // ---------- notes / events ----------
  const saveNoteVisibility = (id, b) => {
    if (b.visibility !== undefined) db.run('UPDATE notes SET visibility=? WHERE id=?', ['shared', 'all'].includes(b.visibility) ? b.visibility : 'private', id);
    saveViewers(db, 'note_viewers', 'note_id', id, b);
  };
  add('POST', '/api/notes', (ctx) => {
    const title = requireString(ctx.body.title, 'Заголовок заметки', { max: 200 });
    const ts = nowISO();
    const taskId = noteTaskId(db, ctx.user, ctx.body.task_id);
    const r = db.run('INSERT INTO notes (user_id,task_id,title,body,color,pinned,event_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)',
      ctx.user.id, taskId, title, cleanString(ctx.body.body, 30000), sanitizeColor(ctx.body.color, '#fef3c7'), boolInt(ctx.body.pinned), optionalDate(ctx.body.event_at, 'Дата заметки'), ts, ts);
    saveNoteVisibility(r.id, ctx.body);
    logChange(db, 'note', r.id, 'upsert', ctx.user.id, ctx.deviceId, ts);
    audit(db, ctx.user.id, 'note_create', 'note', r.id, '', ts);
    return { id: r.id };
  });
  add('PATCH', '/api/notes/:id', (ctx) => {
    const n = getNote(db, ctx.params.id);
    if (n.user_id !== ctx.user.id && !isAdmin(ctx.user)) throw new HttpError(403, 'Нет доступа к заметке');
    const b = ctx.body;
    const ts = nowISO();
    db.run('UPDATE notes SET title=?,body=?,color=?,pinned=?,event_at=?,task_id=?,updated_at=? WHERE id=?',
      b.title !== undefined ? requireString(b.title, 'Заголовок заметки', { max: 200 }) : n.title,
      b.body !== undefined ? cleanString(b.body, 30000) : n.body,
      b.color !== undefined ? sanitizeColor(b.color, n.color) : n.color,
      b.pinned !== undefined ? boolInt(b.pinned) : n.pinned,
      b.event_at !== undefined ? optionalDate(b.event_at, 'Дата заметки') : n.event_at,
      b.task_id !== undefined ? (Number(b.task_id) === n.task_id ? n.task_id : noteTaskId(db, ctx.user, b.task_id)) : n.task_id, ts, n.id);
    saveNoteVisibility(n.id, b);
    logChange(db, 'note', n.id, 'upsert', ctx.user.id, ctx.deviceId, ts);
    audit(db, ctx.user.id, 'note_update', 'note', n.id, '', ts);
    return { ok: true };
  });
  add('DELETE', '/api/notes/:id', (ctx) => {
    const n = getNote(db, ctx.params.id);
    if (n.user_id !== ctx.user.id && !isAdmin(ctx.user)) throw new HttpError(403, 'Нет доступа к заметке');
    db.run('DELETE FROM notes WHERE id=?', n.id);
    logChange(db, 'note', n.id, 'delete', ctx.user.id, ctx.deviceId, nowISO());
    audit(db, ctx.user.id, 'note_delete', 'note', n.id);
    return { ok: true };
  });

  add('POST', '/api/events', (ctx) => {
    const title = requireString(ctx.body.title, 'Название события', { max: 200 });
    if (!ctx.body.start_at) throw new HttpError(400, 'Укажите дату и время события');
    const ts = nowISO();
    const start = ctx.body.all_day ? optionalDate(ctx.body.start_at, 'Дата события') : optionalDateTime(ctx.body.start_at, 'Начало события');
    const end = ctx.body.end_at ? (ctx.body.all_day ? optionalDate(ctx.body.end_at, 'Окончание события') : optionalDateTime(ctx.body.end_at, 'Окончание события')) : null;
    if (!start) throw new HttpError(400, 'Укажите дату события');
    const r = db.run('INSERT INTO events (user_id,title,description,location,start_at,end_at,all_day,color,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
      ctx.user.id, title, cleanString(ctx.body.description, 3000), cleanString(ctx.body.location, 300), start, end, boolInt(ctx.body.all_day), sanitizeColor(ctx.body.color), ts, ts);
    logChange(db, 'event', r.id, 'upsert', ctx.user.id, ctx.deviceId, ts);
    audit(db, ctx.user.id, 'event_create', 'event', r.id, '', ts);
    return { id: r.id };
  });
  add('PATCH', '/api/events/:id', (ctx) => {
    const e = getEvent(db, ctx.params.id);
    if (e.user_id !== ctx.user.id && !isAdmin(ctx.user)) throw new HttpError(403, 'Нет доступа к событию');
    const b = ctx.body;
    const allDay = b.all_day !== undefined ? boolInt(b.all_day) : e.all_day;
    const start = b.start_at !== undefined ? (allDay ? optionalDate(b.start_at, 'Дата события') : optionalDateTime(b.start_at, 'Начало события')) : e.start_at;
    const end = b.end_at !== undefined ? (b.end_at ? (allDay ? optionalDate(b.end_at, 'Окончание события') : optionalDateTime(b.end_at, 'Окончание события')) : null) : e.end_at;
    if (!start) throw new HttpError(400, 'Укажите дату события');
    const ts = nowISO();
    db.run('UPDATE events SET title=?,description=?,location=?,start_at=?,end_at=?,all_day=?,color=?,updated_at=? WHERE id=?',
      b.title !== undefined ? requireString(b.title, 'Название события', { max: 200 }) : e.title,
      b.description !== undefined ? cleanString(b.description, 3000) : e.description,
      b.location !== undefined ? cleanString(b.location, 300) : e.location, start, end, allDay,
      b.color !== undefined ? sanitizeColor(b.color, e.color) : e.color, ts, e.id);
    logChange(db, 'event', e.id, 'upsert', ctx.user.id, ctx.deviceId, ts);
    audit(db, ctx.user.id, 'event_update', 'event', e.id, '', ts);
    return { ok: true };
  });
  add('DELETE', '/api/events/:id', (ctx) => {
    const e = getEvent(db, ctx.params.id);
    if (e.user_id !== ctx.user.id && !isAdmin(ctx.user)) throw new HttpError(403, 'Нет доступа к событию');
    db.run('DELETE FROM events WHERE id=?', e.id);
    logChange(db, 'event', e.id, 'delete', ctx.user.id, ctx.deviceId, nowISO());
    audit(db, ctx.user.id, 'event_delete', 'event', e.id);
    return { ok: true };
  });

  // USB sync routes are registered separately (see sync.mjs) to keep conflict handling self-contained.

  async function handle(req, res, url) {
    const started = Date.now();
    let userId = null;
    try {
      const method = req.method.toUpperCase();
      let match = null;
      for (const route of routes) {
        if (route.method !== method) continue;
        const m = url.pathname.match(route.regex);
        if (m) { match = { route, m }; break; }
      }
      if (!match) throw new HttpError(404, 'Метод API не найден');
      const { route, m } = match;
      const ctx = { req, res, url, db, dataDir, port, host, body: {}, params: {}, token: null, user: null, deviceId: null };
      route.keys.forEach((key, i) => { ctx.params[key] = m[i + 1]; });
      const authHeader = req.headers.authorization || '';
      ctx.token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
      if (!route.public) {
        ctx.user = authenticate(db, ctx.token);
        if (!ctx.user) throw new HttpError(401, 'Требуется авторизация. Войдите в систему.');
        userId = ctx.user.id;
        if (!route.setup && totpPending(db, ctx.user)) throw new HttpError(403, 'Для вашей роли обязательна двухфакторная защита. Включите её, чтобы продолжить.', { setup: 'totp' });
      }
      ctx.deviceId = cleanString(req.headers['x-device-id'] || '', 100) || null;
      if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(method)) ctx.body = await readBody(req, route.maxBytes, route.raw);
      if (ctx.body === null || typeof ctx.body !== 'object' || Array.isArray(ctx.body)) throw new HttpError(400, 'Ожидается JSON-объект');
      const result = await actorContext.run({ adminId: ctx.user?.impersonated_by || null }, () => route.handler(ctx));
      const ms = Date.now() - started;
      if (ms > SLOW_REQUEST_MS) log.warn('api', 'Медленный запрос', { method, path: url.pathname, user: userId, ms });
      if (result && result.__handled) return;
      jsonResponse(res, 200, result ?? { ok: true });
    } catch (err) {
      if (err instanceof HttpError) {
        jsonResponse(res, err.status, { error: err.message, details: err.details ?? null });
      } else {
        // По коду из сообщения администратор найдёт подробности в журнале сервера.
        const code = crypto.randomBytes(4).toString('hex');
        log.error('api', 'Внутренняя ошибка', { code, method: req.method, path: url.pathname, user: userId, ms: Date.now() - started }, err);
        if (res.headersSent) { res.destroy(); return; }
        jsonResponse(res, 500, { error: `Внутренняя ошибка сервера. Код для администратора: ${code}`, detail: process.env.ORBITA_DEBUG ? String(err?.stack || err) : undefined });
      }
    }
  }

  return { handle, add, routes, log, twoFactor };
}

function resDownload(res, buffer, filename, contentType) {
  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Disposition': `attachment; filename="${filename.replace(/[^a-zA-Z0-9._-]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(filename).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16))}`,
    'X-Content-Type-Options': 'nosniff',
    'Content-Length': buffer.length,
    'Cache-Control': 'no-store',
  });
  res.end(buffer);
}

export { applyCustomDefaults, assigneesOf, checkAssignees, checkRequiredCustom, projectWriters, saveAssignees, sanitizeCustomValue, resDownload, sanitizeColor, parseId, getProject, getTask, getUserRow, loadTask, normalized, MAX_FILE, MAX_SYNC_BODY };
