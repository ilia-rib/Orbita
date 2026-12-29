// Обсуждения: темы с целью и сроком, комментарии с картинками, реакциями и опросами, архив.
import { nowISO, todayISO, cleanString, requireString, optionalDate, idList, boolInt, parseJson, HttpError } from './util.mjs';
import { parseId, resDownload } from './api.mjs';
import { isAdmin } from './auth.mjs';
import { notifyOn } from './workflow.mjs';
import { mentionedIds, readImages, MAX_IMAGES_BODY } from './mentions.mjs';
import { audit } from './db.mjs';

export const REACTIONS = ['👍', '👎', '❤️', '🔥', '🎉', '👏', '😄', '🤔', '😢', '👀', '✅', '❌'];

/** Дата через месяц; 31-е число превращается в последний день следующего месяца. */
export function monthLater(date) {
  const [y, m, d] = date.split('-').map(Number), last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(d, last))).toISOString().slice(0, 10);
}

const grouped = (rows, key) => { const m = new Map(); for (const r of rows) { if (m.has(r[key])) m.get(r[key]).push(r); else m.set(r[key], [r]); } return (id) => m.get(id) || []; };

/** Темы и комментарии, доступные пользователю. Содержимое картинок загружается отдельно. */
export function topicsState(db, user) {
  const topics = db.all(`SELECT id,author_id,author_name,title,goal,body,due_date,due_kept,closed_at,closed_name,final_comment,created_at,updated_at FROM topics
    ${isAdmin(user) ? '' : 'WHERE author_id=? OR id IN (SELECT topic_id FROM topic_members WHERE user_id=?)'} ORDER BY created_at DESC, id DESC`, ...(isAdmin(user) ? [] : [user.id, user.id]));
  const ids = JSON.stringify(topics.map(t => t.id)), OF = 'IN (SELECT value FROM json_each(?))', OF_POSTS = `IN (SELECT id FROM topic_posts WHERE topic_id ${OF})`;
  const members = grouped(db.all(`SELECT topic_id,user_id FROM topic_members WHERE topic_id ${OF}`, ids), 'topic_id');
  const closed = new Set(topics.filter(t => t.closed_at).map(t => t.id));
  const images = grouped(db.all(`SELECT id,post_id,name,size FROM topic_images WHERE post_id ${OF_POSTS} ORDER BY id`, ids), 'post_id');
  const reactions = grouped(db.all(`SELECT post_id,user_id,emoji FROM topic_reactions WHERE post_id ${OF_POSTS} ORDER BY rowid`, ids), 'post_id');
  const votes = grouped(db.all(`SELECT post_id,user_id,choice FROM topic_votes WHERE post_id ${OF_POSTS}`, ids), 'post_id');
  const poll = (p) => {
    const q = parseJson(p.poll, null); if (!q) return null;
    const list = votes(p.id), mine = list.filter(v => v.user_id === user.id).map(v => v.choice);
    // Как в Telegram: до голосования видно только число проголосовавших.
    const open = mine.length > 0 || q.closed || closed.has(p.topic_id);
    return {
      ...q, total: new Set(list.map(v => v.user_id)).size, mine,
      counts: open ? q.options.map((_, i) => list.filter(v => v.choice === i).length) : null,
      voters: open && !q.anonymous ? q.options.map((_, i) => list.filter(v => v.choice === i).map(v => v.user_id)) : null,
    };
  };
  return {
    topics: topics.map(t => ({ ...t, member_ids: members(t.id).map(m => m.user_id) })),
    topic_posts: db.all(`SELECT * FROM topic_posts WHERE topic_id ${OF} ORDER BY id`, ids).map(p => {
      const by = new Map(); for (const r of reactions(p.id)) by.set(r.emoji, [...(by.get(r.emoji) || []), r.user_id]);
      return { ...p, poll: poll(p), images: images(p.id).map(({ id, name, size }) => ({ id, name, size })), reactions: [...by].map(([emoji, user_ids]) => ({ emoji, user_ids })) };
    }),
  };
}

/** Напоминает авторам о темах, срок которых подошёл: один раз для каждого срока. */
export function remindTopics(db, today = todayISO()) {
  for (const t of db.all('SELECT * FROM topics WHERE closed_at IS NULL AND due_date<=? AND due_notified IS NOT due_date', today)) {
    const author = t.author_id && db.get('SELECT id FROM users WHERE id=? AND active=1', t.author_id);
    db.tx(() => {
      notifyOn(db, 'topic_due', { topic_id: t.id }, author ? [author.id] : db.all("SELECT id FROM users WHERE role='admin' AND active=1").map(u => u.id), null, nowISO());
      db.run('UPDATE topics SET due_notified=due_date WHERE id=?', t.id);
    });
  }
}

export function registerTopics({ add }, { db }) {
  const canSee = (t, uid) => t.author_id === uid || !!db.get("SELECT 1 AS x FROM users WHERE id=? AND role='admin'", uid) || !!db.get('SELECT 1 AS x FROM topic_members WHERE topic_id=? AND user_id=?', t.id, uid);
  const get = (ctx, { manage = false, open = false } = {}) => {
    const t = db.get('SELECT * FROM topics WHERE id=?', parseId(ctx.params.id));
    if (!t || !canSee(t, ctx.user.id)) throw new HttpError(404, 'Тема не найдена');
    if (manage && !isAdmin(ctx.user) && t.author_id !== ctx.user.id) throw new HttpError(403, 'Это может сделать автор темы или администратор');
    if (open && t.closed_at) throw new HttpError(400, 'Тема в архиве: она доступна только для чтения');
    return t;
  };
  const getPost = (ctx, opts) => {
    const p = db.get('SELECT * FROM topic_posts WHERE id=?', parseId(ctx.params.id));
    if (!p) throw new HttpError(404, 'Комментарий не найден');
    get({ ...ctx, params: { id: p.topic_id } }, opts);
    return p;
  };
  const touch = (id, ts) => db.run('UPDATE topics SET updated_at=? WHERE id=?', ts, id);
  const saveMembers = (t, value, actorId, ts) => {
    const old = new Set(db.all('SELECT user_id FROM topic_members WHERE topic_id=?', t.id).map(m => m.user_id));
    // Отключённого участника можно оставить, но не добавить.
    const ids = idList(value).filter(id => id !== t.author_id && (old.has(id) || db.get('SELECT 1 AS x FROM users WHERE id=? AND active=1', id)));
    db.run('DELETE FROM topic_members WHERE topic_id=?', t.id);
    for (const id of ids) db.run('INSERT INTO topic_members (topic_id,user_id) VALUES (?,?)', t.id, id);
    notifyOn(db, 'topic_added', { topic_id: t.id }, ids.filter(id => !old.has(id)), actorId, ts);
  };

  add('POST', '/api/topics', (ctx) => {
    if (ctx.user.role === 'reader') throw new HttpError(403, 'У вас роль «Читатель»: создавать темы нельзя');
    const b = ctx.body, ts = nowISO(), title = requireString(b.title, 'Тема', { max: 200 }), goal = requireString(b.goal, 'Цель обсуждения', { max: 2000 });
    const due = b.due_date === undefined ? monthLater(todayISO()) : optionalDate(b.due_date, 'Срок обсуждения');
    return db.tx(() => {
      const { id } = db.run('INSERT INTO topics (author_id,author_name,title,goal,body,due_date,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)',
        ctx.user.id, ctx.user.display_name, title, goal, cleanString(b.body, 10000), due, ts, ts);
      saveMembers({ id, author_id: ctx.user.id }, b.member_ids, ctx.user.id, ts);
      audit(db, ctx.user.id, 'topic_create', 'topic', id, title, ts);
      return { id };
    });
  });

  add('PATCH', '/api/topics/:id', (ctx) => {
    const t = get(ctx, { manage: true, open: true }), b = ctx.body, ts = nowISO();
    const title = b.title !== undefined ? requireString(b.title, 'Тема', { max: 200 }) : t.title;
    const goal = b.goal !== undefined ? requireString(b.goal, 'Цель обсуждения', { max: 2000 }) : t.goal;
    const due = b.due_date !== undefined ? optionalDate(b.due_date, 'Срок обсуждения') : t.due_date, moved = due !== t.due_date;
    db.tx(() => {
      db.run('UPDATE topics SET title=?,goal=?,body=?,due_date=?,due_kept=?,due_notified=?,updated_at=? WHERE id=?',
        title, goal, b.body !== undefined ? cleanString(b.body, 10000) : t.body, due, moved ? null : t.due_kept, moved ? null : t.due_notified, ts, t.id);
      if (b.member_ids !== undefined) saveMembers(t, b.member_ids, ctx.user.id, ts);
      audit(db, ctx.user.id, 'topic_update', 'topic', t.id, title + (moved ? ` · срок: ${t.due_date || 'без срока'} → ${due || 'без срока'}` : ''), ts);
    });
    return { ok: true };
  });

  /** Автор решил не закрывать и не продлевать тему: она остаётся просроченной. */
  add('POST', '/api/topics/:id/keep', (ctx) => {
    const t = get(ctx, { manage: true, open: true });
    db.run('UPDATE topics SET due_kept=due_date WHERE id=?', t.id);
    return { ok: true };
  });

  add('POST', '/api/topics/:id/close', (ctx) => {
    const t = get(ctx, { manage: true, open: true }), ts = nowISO(), forced = !!ctx.body.force;
    if (forced && t.due_date) throw new HttpError(400, 'Без итогового комментария в архив отправляют только бессрочные темы');
    const final = forced ? cleanString(ctx.body.final_comment, 5000) : requireString(ctx.body.final_comment, 'Итоговый комментарий', { max: 5000 });
    db.tx(() => {
      db.run('UPDATE topics SET closed_at=?,closed_name=?,final_comment=?,updated_at=? WHERE id=?', ts, ctx.user.display_name, final, ts, t.id);
      notifyOn(db, 'topic_closed', { topic_id: t.id }, [t.author_id, ...db.all('SELECT user_id FROM topic_members WHERE topic_id=?', t.id).map(m => m.user_id)].filter(Boolean), ctx.user.id, ts);
      audit(db, ctx.user.id, 'topic_close', 'topic', t.id, t.title, ts);
    });
    return { ok: true };
  });

  add('POST', '/api/topics/:id/reopen', (ctx) => {
    const t = get(ctx, { manage: true }); if (!t.closed_at) throw new HttpError(400, 'Тема не в архиве');
    db.run("UPDATE topics SET closed_at=NULL,closed_name='',final_comment='',updated_at=? WHERE id=?", nowISO(), t.id);
    audit(db, ctx.user.id, 'topic_reopen', 'topic', t.id, `${t.title}${t.final_comment ? ` · прежний итог: ${t.final_comment.slice(0, 300)}` : ''}`);
    return { ok: true };
  });

  add('DELETE', '/api/topics/:id', (ctx) => {
    const t = get(ctx, { manage: true });
    if (!isAdmin(ctx.user) && (t.due_date || t.closed_at)) throw new HttpError(403, 'Автор может удалить только бессрочную тему, которая ещё не в архиве. Остальные удаляет администратор');
    db.run('DELETE FROM topics WHERE id=?', t.id);
    audit(db, ctx.user.id, 'topic_delete', 'topic', t.id, t.title);
    return { ok: true };
  });

  // ---------- комментарии ----------
  add('POST', '/api/topics/:id/posts', (ctx) => {
    const t = get(ctx, { open: true }), b = ctx.body, ts = nowISO(), images = readImages(b.images);
    let poll = null;
    if (b.poll) {
      const options = [...new Set((Array.isArray(b.poll.options) ? b.poll.options : []).map(o => cleanString(o, 200)).filter(Boolean))];
      if (options.length < 2 || options.length > 12) throw new HttpError(400, 'В опросе должно быть от 2 до 12 разных вариантов ответа');
      poll = { options, multiple: !!boolInt(b.poll.multiple), anonymous: !!boolInt(b.poll.anonymous), closed: false };
    }
    const body = requireString(b.body, poll ? 'Вопрос' : 'Комментарий', { min: images.length && !poll ? 0 : 1, max: 10000 });
    return db.tx(() => {
      const { id } = db.run('INSERT INTO topic_posts (topic_id,user_id,user_name,body,poll,created_at) VALUES (?,?,?,?,?,?)', t.id, ctx.user.id, ctx.user.display_name, body, poll && JSON.stringify(poll), ts);
      for (const i of images) db.run('INSERT INTO topic_images (post_id,name,mime,size,data) VALUES (?,?,?,?,?)', id, i.name, i.mime, i.size, i.data);
      notifyOn(db, 'mention', { topic_id: t.id }, mentionedIds(db, body).filter(uid => canSee(t, uid)), ctx.user.id, ts);
      touch(t.id, ts);
      audit(db, ctx.user.id, 'topic_comment', 'topic', t.id, t.title, ts);
      return { id };
    });
  }, { maxBytes: MAX_IMAGES_BODY });

  add('DELETE', '/api/topic-posts/:id', (ctx) => {
    const p = getPost(ctx, { open: true });
    if (p.user_id !== ctx.user.id && !isAdmin(ctx.user)) throw new HttpError(403, 'Можно удалить только свой комментарий');
    db.run('DELETE FROM topic_posts WHERE id=?', p.id);
    audit(db, ctx.user.id, 'topic_comment_delete', 'topic', p.topic_id, p.body.slice(0, 200));
    return { ok: true };
  });

  add('GET', '/api/topic-images/:id', (ctx) => {
    const i = db.get('SELECT * FROM topic_images WHERE id=?', parseId(ctx.params.id)); if (!i) throw new HttpError(404, 'Изображение не найдено');
    getPost({ ...ctx, params: { id: i.post_id } });
    resDownload(ctx.res, Buffer.from(i.data.buffer, i.data.byteOffset, i.data.byteLength), i.name, 'application/octet-stream');
    return { __handled: true };
  });

  /** Ставит реакцию или снимает уже поставленную. */
  add('POST', '/api/topic-posts/:id/reaction', (ctx) => {
    const p = getPost(ctx, { open: true }), { emoji } = ctx.body;
    if (!REACTIONS.includes(emoji)) throw new HttpError(400, 'Такой реакции нет');
    if (!db.run('DELETE FROM topic_reactions WHERE post_id=? AND user_id=? AND emoji=?', p.id, ctx.user.id, emoji).changes) db.run('INSERT INTO topic_reactions (post_id,user_id,emoji) VALUES (?,?,?)', p.id, ctx.user.id, emoji);
    return { ok: true };
  });

  /** Голос в опросе; пустой список отзывает голос. */
  add('POST', '/api/topic-posts/:id/vote', (ctx) => {
    const p = getPost(ctx, { open: true }), poll = parseJson(p.poll, null);
    if (!poll) throw new HttpError(400, 'Это не опрос');
    if (poll.closed) throw new HttpError(400, 'Опрос завершён');
    const choices = [...new Set((Array.isArray(ctx.body.choices) ? ctx.body.choices : []).map(Number))];
    if (choices.some(c => !Number.isInteger(c) || c < 0 || c >= poll.options.length)) throw new HttpError(400, 'Такого варианта нет');
    if (!poll.multiple && choices.length > 1) throw new HttpError(400, 'В этом опросе можно выбрать только один вариант');
    db.tx(() => {
      db.run('DELETE FROM topic_votes WHERE post_id=? AND user_id=?', p.id, ctx.user.id);
      for (const c of choices) db.run('INSERT INTO topic_votes (post_id,user_id,choice) VALUES (?,?,?)', p.id, ctx.user.id, c);
    });
    return { ok: true };
  });

  add('POST', '/api/topic-posts/:id/close-poll', (ctx) => {
    const p = getPost(ctx, { open: true }), poll = parseJson(p.poll, null);
    if (!poll) throw new HttpError(400, 'Это не опрос');
    if (p.user_id !== ctx.user.id && !isAdmin(ctx.user)) throw new HttpError(403, 'Завершить опрос может его автор или администратор');
    db.run('UPDATE topic_posts SET poll=? WHERE id=?', JSON.stringify({ ...poll, closed: true }), p.id);
    return { ok: true };
  });
}
