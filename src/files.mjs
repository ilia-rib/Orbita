// Файлы задач и проектов. Хранятся в самой базе: копия orbita.db по-прежнему переносит все данные.
import { nowISO, requireString, HttpError } from './util.mjs';
import { MAX_FILE, parseId, getProject, getTask, resDownload } from './api.mjs';
import { canManageProject, requireProjectAccess, requireProjectWrite, requireTaskAccess } from './auth.mjs';
import { audit, recordHistory } from './db.mjs';

export function registerFiles({ add }, { db }) {
  const check = (user, projectId, taskId, write) => {
    if (taskId) requireTaskAccess(db, user, getTask(db, taskId), { write });
    else (write ? requireProjectWrite : requireProjectAccess)(db, user, projectId);
  };
  const getFile = (id) => {
    const a = db.get('SELECT * FROM attachments WHERE id=?', parseId(id));
    if (!a) throw new HttpError(404, 'Файл не найден');
    return a;
  };

  // Тело запроса — содержимое файла, остальное передаётся в адресе.
  add('POST', '/api/attachments', (ctx) => {
    const q = ctx.url.searchParams;
    const task = q.get('task_id') ? getTask(db, q.get('task_id')) : null;
    const projectId = task ? task.project_id : getProject(db, q.get('project_id')).id;
    check(ctx.user, projectId, task?.id, true);
    const name = requireString(String(q.get('name') || '').replace(/[\u0000-\u001f\\/]/g, '_'), 'Имя файла', { max: 255 });
    if (!ctx.body.length) throw new HttpError(400, 'Файл пуст');
    const ts = nowISO();
    return db.tx(() => {
      const { id } = db.run('INSERT INTO attachments (project_id,task_id,user_id,name,mime,size,created_at) VALUES (?,?,?,?,?,?,?)',
        projectId, task?.id ?? null, ctx.user.id, name, String(ctx.req.headers['content-type'] || '').slice(0, 120), ctx.body.length, ts);
      db.run('INSERT INTO attachment_data (attachment_id,data) VALUES (?,?)', id, ctx.body);
      if (task) recordHistory(db, task.id, ctx.user.id, { attachment: { oldValue: null, newValue: name } }, ts);
      audit(db, ctx.user.id, 'attachment_create', task ? 'task' : 'project', task?.id ?? projectId, name, ts);
      return { id };
    });
  }, { raw: true, maxBytes: MAX_FILE });

  add('GET', '/api/attachments/:id', (ctx) => {
    const a = getFile(ctx.params.id);
    check(ctx.user, a.project_id, a.task_id, false);
    const { data } = db.get('SELECT data FROM attachment_data WHERE attachment_id=?', a.id);
    resDownload(ctx.res, Buffer.from(data.buffer, data.byteOffset, data.byteLength), a.name, 'application/octet-stream');
    return { __handled: true };
  });

  add('DELETE', '/api/attachments/:id', (ctx) => {
    const a = getFile(ctx.params.id);
    check(ctx.user, a.project_id, a.task_id, true);
    if (a.user_id !== ctx.user.id && !canManageProject(db, ctx.user, a.project_id)) throw new HttpError(403, 'Удалить файл может тот, кто его загрузил, руководитель проекта или администратор');
    db.run('DELETE FROM attachments WHERE id=?', a.id);
    if (a.task_id) recordHistory(db, a.task_id, ctx.user.id, { attachment_deleted: { oldValue: a.name, newValue: null } }, nowISO());
    audit(db, ctx.user.id, 'attachment_delete', a.task_id ? 'task' : 'project', a.task_id ?? a.project_id, a.name);
    return { ok: true };
  });
}
