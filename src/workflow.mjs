// Контроль задач, уведомления, перенос задачи в другой проект и создание проекта по образцу.
import { nowISO, parseJson, HttpError } from './util.mjs';
import { applyCustomDefaults, assigneesOf, checkAssignees, checkRequiredCustom, getProject, getTask, loadTask, parseId, projectWriters, saveAssignees, sanitizeCustomValue } from './api.mjs';
import { isManagerial, projectRole, requireProjectWrite, requireTaskAccess, canViewPersonal } from './auth.mjs';
import { audit, logChange, recordHistory } from './db.mjs';

// ---------- контроль ----------
export function controllersOf(db, taskId) {
  return db.all('SELECT user_id FROM task_controllers WHERE task_id=? ORDER BY position', taskId).map(r => r.user_id);
}
export function saveControllers(db, project, taskId, ids) {
  db.run('DELETE FROM task_controllers WHERE task_id=?', taskId);
  ids.forEach((id, i) => db.run('INSERT INTO task_controllers (task_id,user_id,position) VALUES (?,?,?)', taskId, id, i));
  projectWriters(db, project, ids);
}
/** Контроль по умолчанию — руководитель проекта. */
export function defaultControllers(db, project) {
  const lead = project.lead_id && db.get("SELECT id FROM users WHERE id=? AND active=1 AND role<>'reader'", project.lead_id);
  return lead ? [lead.id] : [];
}
/**
 * Кто управляет полями задачи. Если все указанные отключены, удалены или потеряли доступ,
 * контроль переходит к руководителям проекта: иначе задачу никто не смог бы изменить.
 * Роли запоминаются, поэтому для списка задач правило создаётся один раз.
 */
export function controlRule(db) {
  const users = new Map(), roles = new Map(), owners = new Map();
  // Сотрудник, создавший проект, управляет всеми его задачами, кто бы ни был указан в поле «Контроль».
  const owns = (user, role, pid) => {
    if (role !== 'manager') return false;
    if (!owners.has(pid)) owners.set(pid, db.get('SELECT owner_id FROM projects WHERE id=?', pid)?.owner_id);
    return owners.get(pid) === user.id;
  };
  const writer = (uid, pid) => {
    const key = `${uid}:${pid}`;
    if (!roles.has(key)) {
      if (!users.has(uid)) users.set(uid, db.get('SELECT id,role,active FROM users WHERE id=?', uid));
      const u = users.get(uid);
      roles.set(key, !!u?.active && ['member', 'manager'].includes(projectRole(db, u, pid)));
    }
    return roles.get(key);
  };
  const effective = (task, ids) => ids.filter(id => writer(id, task.project_id));
  return { effective, allows: (user, role, task, ids) => { if (owns(user, role, task.project_id)) return true; const e = effective(task, ids); return e.length ? e.includes(user.id) : role === 'manager'; } };
}
export function canControl(db, user, task) {
  return controlRule(db).allows(user, projectRole(db, user, task.project_id), task, controllersOf(db, task.id));
}

/** Статус, куда попадает задача, которую завершил не контролирующий. Если его нет, создаётся перед завершающим. */
export function reviewStatus(db, projectId, ts) {
  const open = db.all("SELECT * FROM statuses WHERE project_id=? AND category<>'done' ORDER BY position,id", projectId);
  const found = open.find(s => s.review) || open.find(s => s.name.trim().toLowerCase() === 'на проверке');
  if (found) return found;
  const done = db.get("SELECT MIN(position) AS p FROM statuses WHERE project_id=? AND category='done'", projectId).p;
  const before = db.get('SELECT MAX(position) AS p FROM statuses WHERE project_id=? AND position<?', projectId, done).p ?? done - 1;
  const { id } = db.run('INSERT INTO statuses (project_id,name,color,category,position,review,created_at,updated_at) VALUES (?,?,?,?,?,1,?,?)',
    projectId, 'На проверке', '#8b5cf6', 'in_progress', (before + done) / 2, ts, ts);
  return db.get('SELECT * FROM statuses WHERE id=?', id);
}

// ---------- уведомления ----------
/** kind: assigned — назначена, review — на проверку, started — принята в работу, done — завершена. */
export const notify = (db, kind, task, userIds, actorId, ts) => notifyOn(db, kind, { task_id: task.id }, userIds, actorId, ts);
/** Уведомление о задаче, теме обсуждения или обращении. Кроме видов выше: mention, topic_added, topic_closed, topic_due. */
export function notifyOn(db, kind, target, userIds, actorId, ts) {
  const actor = (actorId && db.get('SELECT display_name FROM users WHERE id=?', actorId)?.display_name) || '';
  for (const id of new Set(userIds)) {
    if (id === actorId || !db.get('SELECT 1 AS x FROM users WHERE id=? AND active=1', id)) continue;
    db.run('INSERT INTO notifications (user_id,kind,task_id,topic_id,feedback_id,actor_name,created_at) VALUES (?,?,?,?,?,?,?)', id, kind, target.task_id ?? null, target.topic_id ?? null, target.feedback_id ?? null, actor, ts);
  }
}
export function projectManagers(db, projectId) {
  return db.all('SELECT user_id AS id FROM project_roles WHERE project_id=? AND rank=3 UNION SELECT lead_id FROM projects WHERE id=? AND lead_id IS NOT NULL', projectId, projectId).map(r => r.id);
}
/** Уведомления о смене статуса: руководителям — о начале и завершении, контролирующим — о проверке. */
export function notifyStatus(db, task, from, to, review, actorId, ts) {
  if (review) {
    const ids = controlRule(db).effective(task, controllersOf(db, task.id));
    notify(db, 'review', task, ids.length ? ids : projectManagers(db, task.project_id), actorId, ts);
  } else if (to.category === 'done' && from.category !== 'done') notify(db, 'done', task, projectManagers(db, task.project_id), actorId, ts);
  else if (to.category === 'in_progress' && from.category === 'todo' && !to.review) notify(db, 'started', task, projectManagers(db, task.project_id), actorId, ts);
}

// ---------- проект по образцу ----------
/** Заменяет стандартные статусы, поля и доски нового проекта настройками образца. */
export function applyTemplate(db, templateId, projectId, { members = false } = {}, ts) {
  const copy = (table, columns, extra = '') => {
    db.run(`DELETE FROM ${table} WHERE project_id=?`, projectId);
    db.run(`INSERT INTO ${table} (project_id,${columns},created_at,updated_at) SELECT ?,${columns},?,? FROM ${table} WHERE project_id=? ${extra} ORDER BY id`, projectId, ts, ts, templateId);
  };
  copy('statuses', 'name,color,category,position,wip_limit,review');
  copy('fields', 'key,label,type,options,builtin,system_key,is_required,visible,show_on_card,width,position,default_value,description,unit');
  copy('boards', 'name,swimlane,filters,card_fields');
  if (!members) return;
  db.run('INSERT OR IGNORE INTO project_members (project_id,user_id,role) SELECT ?,user_id,role FROM project_members WHERE project_id=?', projectId, templateId);
  db.run('INSERT OR IGNORE INTO project_groups (project_id,group_id,role) SELECT ?,group_id,role FROM project_groups WHERE project_id=?', projectId, templateId);
  db.run('INSERT OR IGNORE INTO department_members (department_id,user_id) SELECT p.department_id,m.user_id FROM project_members m JOIN projects p ON p.id=m.project_id WHERE p.id=?', projectId);
}

/** Проект, который сотрудник создал сам, не открывает ему список всех сотрудников. */
export function isLeader(db, user) {
  return isManagerial(db, user) || (user.role !== 'reader' && !!db.get(`SELECT 1 AS x FROM projects p LEFT JOIN project_roles r ON r.project_id=p.id AND r.user_id=?
    WHERE (r.rank=3 OR p.lead_id=?) AND p.owner_id IS NOT ?`, user.id, user.id, user.id));
}

export function registerWorkflow({ add }, { db }) {
  add('POST', '/api/notifications/read', (ctx) => {
    // Администратор, вошедший от имени сотрудника, не должен гасить его уведомления.
    if (ctx.user.impersonated_by) return { ok: true, skipped: true };
    const ids = Array.isArray(ctx.body.ids) ? JSON.stringify(ctx.body.ids.map(parseId)) : null;
    db.run(`UPDATE notifications SET read_at=? WHERE user_id=? AND read_at IS NULL ${ids ? 'AND id IN (SELECT value FROM json_each(?))' : ''}`, nowISO(), ctx.user.id, ...(ids ? [ids] : []));
    return { ok: true };
  });

  add('GET', '/api/people', (ctx) => {
    if (!isLeader(db, ctx.user)) throw new HttpError(403, 'Список сотрудников доступен руководителям и администраторам');
    const departments = new Map();
    for (const r of db.all('SELECT m.user_id,d.name FROM department_members m JOIN departments d ON d.id=m.department_id ORDER BY d.name COLLATE NOCASE')) departments.set(r.user_id, [...(departments.get(r.user_id) || []), r.name]);
    return {
      people: db.all('SELECT id,username,display_name,first_name,last_name,middle_name,email,role FROM users WHERE active=1 ORDER BY display_name COLLATE NOCASE').map(u => {
        const open = canViewPersonal(db, ctx.user, u.id);
        // Должность — часть личных данных, поэтому видна при том же условии.
        const position = open ? parseJson(db.get('SELECT data FROM user_personal WHERE user_id=?', u.id)?.data, {}).position || '' : null;
        return { ...u, departments: departments.get(u.id) || [], can_view_personal: open, position };
      }),
    };
  });

  /** Что изменится при переносе: статус, тип и собственные поля подбираются по совпадению в новом проекте. */
  function planMove(task, target) {
    const ts = nowISO();
    const from = db.get('SELECT * FROM statuses WHERE id=?', task.status_id), statuses = db.all('SELECT * FROM statuses WHERE project_id=? ORDER BY position,id', target.id);
    const name = (s) => s.name.trim().toLowerCase();
    const status = statuses.find(s => name(s) === name(from) && s.category === from.category)
      || (from.review && statuses.find(s => s.review && s.category !== 'done'))
      || statuses.find(s => s.category === from.category) || statuses.find(s => (s.category === 'done') === (from.category === 'done')) || statuses[0];
    const old = db.all('SELECT * FROM fields WHERE project_id=? AND builtin=0', task.project_id), next = db.all('SELECT * FROM fields WHERE project_id=? AND builtin=0', target.id);
    const values = parseJson(task.custom_json, {}), custom = {}, lost = [];
    for (const f of old) {
      const v = values[f.key]; if (v == null || v === '' || v === false || (Array.isArray(v) && !v.length)) continue;
      const same = next.find(n => n.type === f.type && n.label.trim().toLowerCase() === f.label.trim().toLowerCase());
      try { if (!same) throw new Error('нет поля'); custom[same.key] = sanitizeCustomValue(same, v); } catch { lost.push({ key: f.key, label: f.label, value: v }); }
    }
    const types = parseJson(db.get("SELECT options FROM fields WHERE project_id=? AND key='type'", target.id)?.options, []);
    return { ts, from, status, custom: applyCustomDefaults(next, custom), fields: next, lost, type: types.some(o => o.value === task.type) ? task.type : types[0]?.value || 'task' };
  }

  add('POST', '/api/tasks/:id/move', (ctx) => {
    const task = getTask(db, ctx.params.id), target = getProject(db, ctx.body.project_id);
    requireTaskAccess(db, ctx.user, task, { write: true });
    if (!canControl(db, ctx.user, task)) throw new HttpError(403, 'Перенести задачу может только пользователь из поля «Контроль»');
    requireProjectWrite(db, ctx.user, target.id);
    if (target.id === task.project_id) throw new HttpError(400, 'Задача уже в этом проекте');
    const plan = planMove(task, target);
    if (ctx.body.preview) return { status: plan.status.name, lost: plan.lost.map(f => f.label) };
    if (ctx.body.updated_at && ctx.body.updated_at !== task.updated_at) throw new HttpError(409, 'Задачу только что изменили. Закройте карточку, откройте её снова и повторите перенос');
    checkRequiredCustom(db, target.id, plan.custom, plan.fields);
    const assignees = assigneesOf(db, task.id), controllers = controllersOf(db, task.id);
    checkAssignees(db, target.id, assignees);
    checkAssignees(db, target.id, controllers, 'control');
    return db.tx(() => {
      const { ts } = plan, number = target.next_task_number, key = `${target.key}-${number}`;
      db.run('UPDATE projects SET next_task_number=?,updated_at=? WHERE id=?', number + 1, ts, target.id);
      const position = db.get('SELECT COALESCE(MAX(position),0) AS p FROM tasks WHERE project_id=? AND status_id=?', target.id, plan.status.id).p + 1024;
      const done = plan.status.category === 'done';
      db.run('UPDATE tasks SET project_id=?,number=?,key=?,status_id=?,type=?,custom_json=?,position=?,completed_at=?,updated_at=? WHERE id=?',
        target.id, number, key, plan.status.id, plan.type, JSON.stringify(plan.custom), position, done ? task.completed_at || ts : null, ts, task.id);
      db.run('UPDATE attachments SET project_id=? WHERE task_id=?', target.id, task.id);
      saveAssignees(db, target, task.id, assignees);
      saveControllers(db, target, task.id, controllers);
      const source = db.get('SELECT name FROM projects WHERE id=?', task.project_id);
      // Значения полей, которых нет в новом проекте, остаются в истории.
      recordHistory(db, task.id, ctx.user.id, {
        moved: { oldValue: `${source.name} (${task.key})`, newValue: `${target.name} (${key})` },
        ...(plan.status.name !== plan.from.name ? { status_id: { oldValue: task.status_id, newValue: plan.status.id } } : {}),
        ...Object.fromEntries(plan.lost.map(f => [`lost.${f.label}`, { oldValue: f.value, newValue: null }])),
      }, ts);
      audit(db, ctx.user.id, 'task_move', 'task', task.id, `${task.key} → ${key}`, ts);
      logChange(db, 'task', task.id, 'upsert', ctx.user.id, ctx.deviceId, ts);
      return { ok: true, key, task: loadTask(db, getTask(db, task.id)) };
    });
  });
}
