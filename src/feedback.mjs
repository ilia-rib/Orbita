// Обратная связь: сотрудники описывают ошибки и пожелания, администратор разбирает список.
import { nowISO, cleanString, requireString, idList, HttpError } from './util.mjs';
import { parseId } from './api.mjs';
import { isAdmin, requireAdmin } from './auth.mjs';
import { notifyOn } from './workflow.mjs';
import { mentionedIds } from './mentions.mjs';
import { audit } from './db.mjs';

export function registerFeedback({ add }, { db }) {
  const kind = (v) => { if (!['bug', 'feature'].includes(v)) throw new HttpError(400, 'Укажите, что это: ошибка или доработка'); return v; };
  const priority = (v) => { if (!['must', 'should', 'could'].includes(v)) throw new HttpError(400, 'Укажите важность обращения'); return v; };
  const get = (id) => {
    const f = db.get('SELECT * FROM feedback WHERE id=?', parseId(id));
    if (!f) throw new HttpError(404, 'Обращение не найдено');
    return f;
  };

  add('POST', '/api/feedback', (ctx) => {
    const b = ctx.body, ts = nowISO(), title = requireString(b.title, 'Суть обращения', { max: 200 });
    const { id } = db.run('INSERT INTO feedback (user_id,user_name,kind,priority,title,body,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)',
      ctx.user.id, ctx.user.display_name, kind(b.kind), priority(b.priority), title, cleanString(b.body, 10000), ts, ts);
    audit(db, ctx.user.id, 'feedback_create', 'feedback', id, title, ts);
    return { id };
  });

  add('PATCH', '/api/feedback/:id', (ctx) => {
    const f = get(ctx.params.id), b = ctx.body;
    if (!isAdmin(ctx.user) && (f.user_id !== ctx.user.id || f.status === 'done')) throw new HttpError(403, 'Изменить обращение может администратор, а автор — пока оно не завершено');
    const title = b.title !== undefined ? requireString(b.title, 'Суть обращения', { max: 200 }) : f.title;
    db.run('UPDATE feedback SET kind=?,priority=?,title=?,body=?,updated_at=? WHERE id=?',
      b.kind !== undefined ? kind(b.kind) : f.kind, b.priority !== undefined ? priority(b.priority) : f.priority, title,
      b.body !== undefined ? cleanString(b.body, 10000) : f.body, nowISO(), f.id);
    audit(db, ctx.user.id, 'feedback_update', 'feedback', f.id, title);
    return { ok: true };
  });

  // Отметка о реализации сразу для нескольких обращений; done=false возвращает их из архива.
  add('POST', '/api/feedback/status', (ctx) => {
    requireAdmin(ctx.user);
    const ts = nowISO(), done = !!ctx.body.done;
    return db.tx(() => {
      let changed = 0;
      for (const id of idList(ctx.body.ids)) {
        const f = db.get('SELECT * FROM feedback WHERE id=?', id);
        if (!f || (f.status === 'done') === done) continue;
        db.run('UPDATE feedback SET status=?,completed_at=?,updated_at=? WHERE id=?', done ? 'done' : 'open', done ? ts : null, ts, id);
        audit(db, ctx.user.id, done ? 'feedback_done' : 'feedback_reopen', 'feedback', id, f.title, ts);
        changed++;
      }
      return { changed };
    });
  });

  add('DELETE', '/api/feedback/:id', (ctx) => {
    requireAdmin(ctx.user);
    const f = get(ctx.params.id);
    db.run('DELETE FROM feedback WHERE id=?', f.id);
    audit(db, ctx.user.id, 'feedback_delete', 'feedback', f.id, f.title);
    return { ok: true };
  });

  add('POST', '/api/feedback/:id/comments', (ctx) => {
    const f = get(ctx.params.id), ts = nowISO(), body = requireString(ctx.body.body, 'Комментарий', { max: 5000 });
    const { id } = db.run('INSERT INTO feedback_comments (feedback_id,user_id,user_name,body,created_at) VALUES (?,?,?,?,?)',
      f.id, ctx.user.id, ctx.user.display_name, body, ts);
    notifyOn(db, 'mention', { feedback_id: f.id }, mentionedIds(db, body), ctx.user.id, ts);
    audit(db, ctx.user.id, 'feedback_comment', 'feedback', f.id, f.title, ts);
    return { id };
  });
  add('DELETE', '/api/feedback-comments/:id', (ctx) => {
    const c = db.get('SELECT * FROM feedback_comments WHERE id=?', parseId(ctx.params.id));
    if (!c) throw new HttpError(404, 'Комментарий не найден');
    if (c.user_id !== ctx.user.id && !isAdmin(ctx.user)) throw new HttpError(403, 'Можно удалить только свой комментарий');
    db.run('DELETE FROM feedback_comments WHERE id=?', c.id);
    return { ok: true };
  });
}
