// Табель учёта рабочего времени: записи о посещении по дням, настройки и список тех, кто его ведёт.
import { nowISO, cleanString, requireString, optionalDate, idList, boolInt, parseJson, HttpError } from './util.mjs';
import { parseId, sanitizeColor } from './api.mjs';
import { isAdmin, requireAdmin } from './auth.mjs';
import { actingAdmin, audit, getMeta, setMeta } from './db.mjs';

const EDIT_MS = 24 * 3600 * 1000, MAX_DAYS = 366;
const DEFAULTS = { work_days: [1, 2, 3, 4, 5], hours: 8, special: [], periods: [], default_department_id: null };
const MAX_PERIODS = 4;
const hoursText = (min) => (Math.round(min / 6) / 10).toLocaleString('ru-RU') + ' ч';
const dateText = (d) => d.split('-').reverse().join('.');
const weekday = (d) => new Date(d + 'T00:00:00Z').getUTCDay() || 7;
const special = (conf, date) => conf.special.find(x => x.date === date);
/** На сколько минут сокращён день. */
const cut = (conf, date) => { const x = special(conf, date); return x?.kind === 'short' ? x.minutes : 0; };
const norm = (conf, date) => Math.max(0, conf.hours * 60 - cut(conf, date));
const working = (conf, date) => conf.work_days.includes(weekday(date)) && special(conf, date)?.kind !== 'off';
/** Список дат включительно. */
function dayRange(from, to) {
  if (!from) throw new HttpError(400, 'Укажите дату');
  if (to < from) throw new HttpError(400, 'Дата окончания раньше даты начала');
  const all = [];
  for (let d = new Date(from + 'T00:00:00Z'); d.toISOString().slice(0, 10) <= to; d.setUTCDate(d.getUTCDate() + 1)) { all.push(d.toISOString().slice(0, 10)); if (all.length > MAX_DAYS) throw new HttpError(400, 'Период не может быть длиннее года'); }
  return all;
}

export function canTimesheet(db, user) { return isAdmin(user) || !!db.get('SELECT 1 AS x FROM timesheet_editors WHERE user_id=?', user.id); }

export function registerTimesheet({ add }, { db }) {
  const access = (ctx) => { if (!canTimesheet(db, ctx.user)) throw new HttpError(403, 'Табель ведут администратор и назначенные им сотрудники'); };
  const settings = () => ({ ...DEFAULTS, ...parseJson(getMeta(db, 'timesheet'), {}) });
  // Срок отсчитывается от создания записи, поэтому повторные правки его не продлевают.
  const locked = (user, e) => !isAdmin(user) && Date.now() - new Date(e.created_at).getTime() >= EDIT_MS;
  const status = (id) => {
    const s = db.get('SELECT * FROM timesheet_statuses WHERE id=? AND archived=0', parseId(id));
    if (!s) throw new HttpError(400, 'Выберите статус посещения');
    return s;
  };
  const minutes = (hours, fallback) => {
    if (hours === undefined || hours === null || hours === '') return fallback;
    const n = Number(hours); if (!Number.isFinite(n) || n < 0 || n > 24) throw new HttpError(400, 'Часы — число от 0 до 24');
    return Math.round(n * 60);
  };
  const getEntry = (id) => { const e = db.get('SELECT * FROM timesheet_entries WHERE id=?', parseId(id)); if (!e) throw new HttpError(404, 'Запись не найдена'); return e; };
  const who = (id) => db.get('SELECT display_name FROM users WHERE id=?', id)?.display_name || '';

  const statusRow = (id) => db.get('SELECT * FROM timesheet_statuses WHERE id=?', id) || { short: '?', name: 'Статус удалён' };
  /** Пишет и в журнал табеля, и в общий журнал действий. */
  const journal = (ctx, action, { user = null, from = null, to = from, details }, ts = nowISO()) => {
    const name = user ? who(user) : '';
    db.run('INSERT INTO timesheet_log (created_at,actor_name,admin_name,action,user_id,user_name,date_from,date_to,details) VALUES (?,?,?,?,?,?,?,?,?)', ts, ctx.user.display_name, actingAdmin(db)[1] || '', action, user, name, from, to, details);
    audit(db, ctx.user.id, 'timesheet_' + action, 'timesheet', user || '', `${name ? `${name}: ` : ''}${from ? dateText(from) + (to !== from ? ' — ' + dateText(to) : '') + ', ' : ''}${details}`, ts);
  };
  /** «Я — 4, Б — 1»: сколько дней с каким статусом. */
  const tally = (list) => { const n = new Map(); for (const e of list) { const s = statusRow(e.status_id).short; n.set(s, (n.get(s) || 0) + 1); } return [...n].map(([s, c]) => `${s} — ${c}`).join(', '); };
  const checkUsers = (value) => { const ids = idList(value); if (!ids.length) throw new HttpError(400, 'Выберите сотрудника'); return ids; };

  add('GET', '/api/timesheet', (ctx) => {
    access(ctx);
    const q = ctx.url.searchParams, month = String(q.get('month') || '');
    let from = month + '-01', to = month + '-31';
    if (q.get('from')) { from = optionalDate(q.get('from'), 'Начало периода'); to = optionalDate(q.get('to'), 'Конец периода') || from; dayRange(from, to); }
    else if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new HttpError(400, 'Укажите месяц');
    const entries = db.all('SELECT * FROM timesheet_entries WHERE date>=? AND date<=? ORDER BY date', from, to);
    const filled = JSON.stringify([...new Set(entries.map(e => e.user_id))]);
    const departments = new Map();
    for (const m of db.all('SELECT department_id,user_id FROM department_members')) departments.set(m.user_id, [...(departments.get(m.user_id) || []), m.department_id]);
    return {
      month, settings: settings(), statuses: db.all('SELECT * FROM timesheet_statuses ORDER BY position,id').map(s => ({ ...s, counts: !!s.counts, archived: !!s.archived, total: !!s.total })),
      departments: db.all('SELECT id,name FROM departments ORDER BY name COLLATE NOCASE'),
      // Отключённые сотрудники остаются в тех месяцах, где у них есть записи.
      users: db.all('SELECT id,display_name,color,avatar,active FROM users WHERE active=1 OR id IN (SELECT value FROM json_each(?)) ORDER BY display_name COLLATE NOCASE', filled).map(u => ({ ...u, active: !!u.active, department_ids: departments.get(u.id) || [] })),
      entries: entries.map(e => ({ ...e, locked: locked(ctx.user, e) })),
      ...(isAdmin(ctx.user) ? { editor_ids: db.all('SELECT user_id FROM timesheet_editors').map(e => e.user_id) } : {}),
    };
  });

  // Журнал правок: за показанный период или целиком, страницами от новых к старым.
  add('GET', '/api/timesheet/log', (ctx) => {
    access(ctx);
    const q = ctx.url.searchParams, from = optionalDate(q.get('from'), 'Начало периода'), to = optionalDate(q.get('to'), 'Конец периода') || from, limit = Math.min(200, Math.max(1, Number(q.get('limit')) || 50));
    const rows = db.all(`SELECT * FROM timesheet_log WHERE id<? ${from ? 'AND date_from<=? AND date_to>=?' : ''} ORDER BY id DESC LIMIT ?`, Number(q.get('before')) || Number.MAX_SAFE_INTEGER, ...(from ? [to, from] : []), limit + 1);
    return { entries: rows.slice(0, limit), hasMore: rows.length > limit };
  });

  add('POST', '/api/timesheet/entries', (ctx) => {
    access(ctx);
    const b = ctx.body, conf = settings(), s = status(b.status_id), ids = checkUsers(b.user_ids);
    for (const id of ids) if (!db.get('SELECT 1 AS x FROM users WHERE id=? AND active=1', id)) throw new HttpError(400, 'Сотрудник не найден или отключён');
    const from = optionalDate(b.from, 'Дата'), to = optionalDate(b.to, 'Дата окончания') || from, all = dayRange(from, to), single = from === to;
    // Один день записывают и в выходной; в диапазоне выходные пропускаются.
    const days = single || boolInt(b.weekends) ? all : all.filter(d => working(conf, d));
    if (!days.length) throw new HttpError(400, 'В выбранном периоде нет рабочих дней');
    const given = minutes(b.hours, null), comment = cleanString(b.comment, 2000), replace = !!boolInt(b.replace), ts = nowISO(), me = ctx.user.display_name;
    // Часы для одного дня записываются как указаны. В диапазоне это часы обычного дня: сокращённые уменьшаются сами.
    const minutesOn = (date) => (given === null ? (s.counts ? norm(conf, date) : 0) : single || !s.counts ? given : Math.max(0, given - cut(conf, date)));
    return db.tx(() => {
      const out = { created: 0, replaced: 0, skipped: 0, minutes: 0 };
      for (const uid of ids) {
        const old = [], n = { created: 0, skipped: 0, minutes: 0 };
        for (const date of days) {
          const was = db.get('SELECT * FROM timesheet_entries WHERE user_id=? AND date=?', uid, date), min = minutesOn(date);
          if (was && (!replace || locked(ctx.user, was))) { n.skipped++; continue; }
          if (was) { db.run('UPDATE timesheet_entries SET status_id=?,minutes=?,comment=?,updated_name=?,updated_at=? WHERE id=?', s.id, min, comment, me, ts, was.id); old.push(was); }
          else { db.run('INSERT INTO timesheet_entries (user_id,date,status_id,minutes,comment,created_name,created_at,updated_name,updated_at) VALUES (?,?,?,?,?,?,?,?,?)', uid, date, s.id, min, comment, me, ts, me, ts); n.created++; }
          n.minutes += min;
        }
        out.created += n.created; out.replaced += old.length; out.skipped += n.skipped; out.minutes += n.minutes;
        if (n.created + old.length) journal(ctx, 'add', { user: uid, from, to, details: [`${s.short} (${s.name}), дней: ${n.created + old.length}, ${hoursText(n.minutes)}`, old.length && `заменено: ${tally(old)}`, n.skipped && `пропущено заполненных: ${n.skipped}`, comment && `комментарий: ${comment}`].filter(Boolean).join('; ') }, ts);
      }
      return out;
    });
  });

  add('PATCH', '/api/timesheet/entries/:id', (ctx) => {
    access(ctx);
    const e = getEntry(ctx.params.id), b = ctx.body, ts = nowISO();
    if (locked(ctx.user, e)) throw new HttpError(403, 'Прошло больше 24 часов: изменить запись может только администратор');
    const s = b.status_id !== undefined && Number(b.status_id) !== e.status_id ? status(b.status_id) : statusRow(e.status_id), min = minutes(b.hours, e.minutes), comment = b.comment !== undefined ? cleanString(b.comment, 2000) : e.comment;
    const changes = [s.id !== e.status_id && `${statusRow(e.status_id).short} → ${s.short}`, min !== e.minutes && `${hoursText(e.minutes)} → ${hoursText(min)}`, comment !== e.comment && `комментарий: «${e.comment}» → «${comment}»`].filter(Boolean);
    if (!changes.length) return { ok: true };
    db.tx(() => {
      db.run('UPDATE timesheet_entries SET status_id=?,minutes=?,comment=?,updated_name=?,updated_at=? WHERE id=?', s.id, min, comment, ctx.user.display_name, ts, e.id);
      journal(ctx, 'update', { user: e.user_id, from: e.date, details: changes.join('; ') }, ts);
    });
    return { ok: true };
  });

  add('DELETE', '/api/timesheet/entries/:id', (ctx) => {
    requireAdmin(ctx.user);
    const e = getEntry(ctx.params.id);
    db.tx(() => { db.run('DELETE FROM timesheet_entries WHERE id=?', e.id); journal(ctx, 'delete', { user: e.user_id, from: e.date, details: `${statusRow(e.status_id).short}, ${hoursText(e.minutes)}${e.comment ? `; комментарий: ${e.comment}` : ''}` }); });
    return { ok: true };
  });

  // Удаление за период. С preview: true только считает, что будет удалено.
  add('POST', '/api/timesheet/entries/delete', (ctx) => {
    requireAdmin(ctx.user);
    const b = ctx.body, ids = checkUsers(b.user_ids), from = optionalDate(b.from, 'Дата'), to = optionalDate(b.to, 'Дата окончания') || from; dayRange(from, to);
    const found = db.all('SELECT * FROM timesheet_entries WHERE user_id IN (SELECT value FROM json_each(?)) AND date>=? AND date<=? AND (? IS NULL OR status_id=?) ORDER BY date', JSON.stringify(ids), from, to, b.status_id ? parseId(b.status_id) : null, b.status_id ? parseId(b.status_id) : null);
    const people = [...new Set(found.map(e => e.user_id))], result = { count: found.length, people: people.length, minutes: found.reduce((n, e) => n + e.minutes, 0) };
    if (boolInt(b.preview)) return result;
    db.tx(() => {
      for (const e of found) db.run('DELETE FROM timesheet_entries WHERE id=?', e.id);
      for (const uid of people) { const own = found.filter(e => e.user_id === uid); journal(ctx, 'delete', { user: uid, from, to, details: `дней: ${own.length} (${tally(own)}), ${hoursText(own.reduce((n, e) => n + e.minutes, 0))}` }); }
    });
    return result;
  });

  function readSpecial(value) {
    const list = (Array.isArray(value) ? value : []).map((x) => {
      const date = optionalDate(x.date, 'Особый день'); if (!date) throw new HttpError(400, 'Укажите дату особого дня');
      const short = x.kind === 'short', min = short ? Math.round(Number(x.minutes)) : 0;
      if (short && !(min > 0 && min < 1440)) throw new HttpError(400, `${dateText(date)}: укажите, на сколько сокращён день`);
      return { date, kind: short ? 'short' : 'off', minutes: min, note: cleanString(x.note, 100) };
    }).sort((a, b) => a.date.localeCompare(b.date));
    if (list.length > 1000) throw new HttpError(400, 'Слишком много особых дней');
    const twice = list.find((x, i) => i && x.date === list[i - 1].date); if (twice) throw new HttpError(400, `Дата ${dateText(twice.date)} указана дважды`);
    return list;
  }
  function readPeriods(value) {
    const list = (Array.isArray(value) ? value : []).map((p) => {
      const name = requireString(p.name, 'Название периода', { max: 30 });
      if (p.kind === 'abs') {
        const from = optionalDate(p.from, `${name}: начало`), to = optionalDate(p.to, `${name}: конец`); if (!from || !to) throw new HttpError(400, `Период «${name}»: укажите обе даты`);
        dayRange(from, to); return { name, kind: 'abs', from, to };
      }
      const from = Number(p.from_day), to = p.to_day ? Number(p.to_day) : null, ok = (n) => Number.isInteger(n) && n >= 1 && n <= 31;
      if (!ok(from) || (to !== null && (!ok(to) || to < from))) throw new HttpError(400, `Период «${name}»: числа месяца — от 1 до 31, первое не больше второго`);
      return { name, kind: 'rel', from_day: from, to_day: to };
    });
    if (list.length > MAX_PERIODS) throw new HttpError(400, `Периодов может быть не больше ${MAX_PERIODS}`);
    if (new Set(list.map(p => p.name.toLowerCase())).size < list.length) throw new HttpError(400, 'Названия периодов повторяются');
    return list;
  }
  /** Если день стал сокращённым или перестал им быть, пересчитывает записи с прежней нормой. Часы, указанные вручную, не меняются. */
  function recalculate(ctx, before, after) {
    const ts = nowISO();
    for (const date of new Set([...before.special, ...after.special].map(x => x.date))) {
      const was = norm(before, date), now = Math.max(0, before.hours * 60 - cut(after, date)); if (was === now) continue;
      const { changes } = db.run('UPDATE timesheet_entries SET minutes=?,updated_name=?,updated_at=? WHERE date=? AND minutes=? AND status_id IN (SELECT id FROM timesheet_statuses WHERE counts=1)', now, ctx.user.display_name, ts, date, was);
      if (changes) journal(ctx, 'update', { from: date, details: `норма дня: ${hoursText(was)} → ${hoursText(now)}, пересчитано записей: ${changes}` }, ts);
    }
  }

  add('PUT', '/api/timesheet/settings', (ctx) => {
    requireAdmin(ctx.user);
    const b = ctx.body, days = idList(b.work_days).filter(d => d <= 7).sort(), hours = Number(b.hours);
    if (!days.length) throw new HttpError(400, 'Отметьте хотя бы один рабочий день');
    if (!Number.isFinite(hours) || hours <= 0 || hours > 24) throw new HttpError(400, 'Рабочих часов в дне — от 0 до 24');
    const list = (Array.isArray(b.statuses) ? b.statuses : []).map(s => ({ id: Number(s.id) || null, name: requireString(s.name, 'Название статуса', { max: 60 }), short: requireString(s.short, 'Краткое название', { max: 4 }), color: sanitizeColor(s.color), counts: boolInt(s.counts), total: boolInt(s.total) }));
    if (!list.length) throw new HttpError(400, 'Нужен хотя бы один статус посещения');
    for (const [key, label] of [['name', 'название'], ['short', 'краткое название']]) if (new Set(list.map(s => s[key].toLowerCase())).size < list.length) throw new HttpError(400, `У статусов повторяется ${label}`);
    // Чего в запросе нет, то остаётся прежним.
    const before = settings(), next = { ...before, work_days: days, hours };
    if (b.special !== undefined) next.special = readSpecial(b.special);
    if (b.periods !== undefined) next.periods = readPeriods(b.periods);
    if (b.default_department_id !== undefined) next.default_department_id = db.get('SELECT id FROM departments WHERE id=?', Number(b.default_department_id) || 0)?.id ?? null;
    const statusText = () => JSON.stringify(db.all('SELECT name,short,color,counts,total FROM timesheet_statuses WHERE archived=0 ORDER BY position,id')), oldStatuses = statusText();
    const editors = () => db.all('SELECT u.display_name FROM timesheet_editors e JOIN users u ON u.id=e.user_id ORDER BY u.display_name').map(x => x.display_name).join(', '), oldEditors = editors();
    db.tx(() => {
      recalculate(ctx, before, next);
      setMeta(db, 'timesheet', JSON.stringify(next));
      const keep = list.map(s => s.id).filter(Boolean);
      for (const s of db.all('SELECT id FROM timesheet_statuses')) {
        if (keep.includes(s.id)) continue;
        // Статус, который уже есть в табеле, скрывается из выбора, но остаётся в старых записях.
        if (db.get('SELECT 1 AS x FROM timesheet_entries WHERE status_id=?', s.id)) db.run('UPDATE timesheet_statuses SET archived=1 WHERE id=?', s.id);
        else db.run('DELETE FROM timesheet_statuses WHERE id=?', s.id);
      }
      list.forEach((s, i) => {
        if (s.id && db.get('SELECT 1 AS x FROM timesheet_statuses WHERE id=?', s.id)) db.run('UPDATE timesheet_statuses SET name=?,short=?,color=?,counts=?,total=?,position=?,archived=0 WHERE id=?', s.name, s.short, s.color, s.counts, s.total, i, s.id);
        else db.run('INSERT INTO timesheet_statuses (name,short,color,counts,total,position) VALUES (?,?,?,?,?,?)', s.name, s.short, s.color, s.counts, s.total, i);
      });
      if (b.editor_ids !== undefined) {
        db.run('DELETE FROM timesheet_editors');
        for (const id of idList(b.editor_ids)) if (db.get("SELECT 1 AS x FROM users WHERE id=? AND active=1 AND role<>'admin'", id)) db.run('INSERT INTO timesheet_editors (user_id) VALUES (?)', id);
      }
      const changed = (k) => JSON.stringify(before[k]) !== JSON.stringify(next[k]);
      const parts = [changed('work_days') && `рабочие дни: ${days.map(d => ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'][d - 1]).join(', ')}`, changed('hours') && `часов в дне: ${before.hours} → ${hours}`,
        changed('special') && `особых дней: ${before.special.length} → ${next.special.length}`, changed('periods') && `периоды: ${next.periods.map(p => p.name).join(', ') || 'нет'}`,
        changed('default_department_id') && 'отдел по умолчанию', statusText() !== oldStatuses && 'статусы посещения', editors() !== oldEditors && `ведут табель: ${editors() || 'только администраторы'}`].filter(Boolean);
      if (parts.length) journal(ctx, 'settings', { details: parts.join('; ') });
    });
    return { ok: true };
  });
}
