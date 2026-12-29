// Связи задач. «Родитель — подзадача» хранится в tasks.parent_id, остальные связи — в task_links.
import { nowISO, HttpError } from './util.mjs';
import { getTask, parseId } from './api.mjs';
import { requireTaskAccess } from './auth.mjs';
import { canControl } from './workflow.mjs';
import { audit, logChange, recordHistory } from './db.mjs';

/** Тип связи с точки зрения самой задачи → тип с точки зрения второй задачи. */
export const LINK_TYPES = { relates: 'relates', depends_on: 'required_for', required_for: 'depends_on', parent_of: 'subtask_of', subtask_of: 'parent_of' };

/** Подзадача и её родитель: оба должны быть доступны, замкнутая цепочка запрещена. */
export function checkParent(db, childId, parentId) {
  if (childId === parentId) throw new HttpError(400, 'Задача не может быть родителем самой себя');
  const loop = db.get(`WITH RECURSIVE up(id) AS (SELECT ? UNION SELECT t.parent_id FROM tasks t JOIN up ON t.id=up.id WHERE t.parent_id IS NOT NULL)
                       SELECT 1 AS x FROM up WHERE id=?`, parentId, childId);
  if (loop) throw new HttpError(400, 'Нельзя выбрать родителем собственную подзадачу');
}

/** Приводит связь к виду, в котором она хранится: { kind, from, to }. */
function stored(type, id, other) {
  if (type === 'relates') return { kind: 'relates', from: Math.min(id, other), to: Math.max(id, other) };
  if (type === 'depends_on' || type === 'required_for') return { kind: 'depends', from: type === 'depends_on' ? id : other, to: type === 'depends_on' ? other : id };
  return { kind: 'parent', from: type === 'subtask_of' ? id : other, to: type === 'subtask_of' ? other : id };
}

export function registerLinks({ add }, { db }) {
  const change = (ctx, remove) => {
    const { type } = ctx.body;
    if (typeof type !== 'string' || !Object.hasOwn(LINK_TYPES, type)) throw new HttpError(400, 'Неизвестный тип связи');
    const task = getTask(db, ctx.params.id), other = getTask(db, parseId(ctx.body.task_id));
    // Нужен доступ к обеим задачам и контроль хотя бы над одной из них.
    for (const t of [task, other]) requireTaskAccess(db, ctx.user, t, { write: true });
    if (!canControl(db, ctx.user, task) && !canControl(db, ctx.user, other)) throw new HttpError(403, 'Связь может изменить только пользователь из поля «Контроль» одной из задач');
    if (task.id === other.id) throw new HttpError(400, 'Нельзя связать задачу с самой собой');
    const { kind, from, to } = stored(type, task.id, other.id), ts = nowISO();
    db.tx(() => {
      if (kind === 'parent') {
        const child = from === task.id ? task : other;
        if (remove) {
          if (child.parent_id !== to) throw new HttpError(404, 'Связь не найдена');
        } else {
          if (child.parent_id === to) throw new HttpError(409, 'Такая связь уже есть');
          if (child.parent_id) throw new HttpError(409, `У задачи ${child.key} уже есть родитель. Сначала удалите прежнюю связь.`);
          checkParent(db, child.id, to);
        }
        db.run('UPDATE tasks SET parent_id=? WHERE id=?', remove ? null : to, child.id);
      } else if (remove) {
        if (!db.run('DELETE FROM task_links WHERE kind=? AND from_id=? AND to_id=?', kind, from, to).changes) throw new HttpError(404, 'Связь не найдена');
      } else {
        if (kind === 'depends' && db.get(`WITH RECURSIVE need(id) AS (SELECT ? UNION SELECT l.to_id FROM task_links l JOIN need ON l.from_id=need.id WHERE l.kind='depends')
                                          SELECT 1 AS x FROM need WHERE id=?`, to, from)) throw new HttpError(400, 'Такая зависимость замыкает цепочку: задачи ждали бы друг друга');
        if (!db.run('INSERT OR IGNORE INTO task_links (kind,from_id,to_id,created_at) VALUES (?,?,?,?)', kind, from, to, ts).changes) throw new HttpError(409, 'Такая связь уже есть');
      }
      for (const [t, ref, kindOfLink] of [[task, other, type], [other, task, LINK_TYPES[type]]]) {
        const value = { type: kindOfLink, task_id: ref.id };
        recordHistory(db, t.id, ctx.user.id, { link: { oldValue: remove ? value : null, newValue: remove ? null : value } }, ts);
        db.run('UPDATE tasks SET updated_at=? WHERE id=?', ts, t.id);
        logChange(db, 'task', t.id, 'upsert', ctx.user.id, ctx.deviceId, ts);
      }
      audit(db, ctx.user.id, remove ? 'task_link_remove' : 'task_link_add', 'task', task.id, `${task.key} — ${other.key} (${type})`, ts);
    });
    return { ok: true };
  };
  add('POST', '/api/tasks/:id/links', (ctx) => change(ctx, false));
  add('POST', '/api/tasks/:id/links/remove', (ctx) => change(ctx, true));
}
