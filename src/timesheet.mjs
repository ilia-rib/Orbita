// Табель учёта рабочего времени: записи о посещении по дням, настройки и список тех, кто его ведёт.
import { nowISO, cleanString, requireString, optionalDate, idList, boolInt, parseJson, HttpError } from './util.mjs';
import { parseId, sanitizeColor } from './api.mjs';
import { isAdmin, requireAdmin } from './auth.mjs';
import { actingAdmin, audit, getMeta, setMeta } from './db.mjs';

const EDIT_MS = 24 * 3600 * 1000, MAX_DAYS = 366;
const DEFAULTS = { work_days: [1, 2, 3, 4, 5], hours: 8, special: [], periods: [], default_department_id: null, heads: {}, view_all: false };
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

const settingsOf = (db) => ({ ...DEFAULTS, ...parseJson(getMeta(db, 'timesheet'), {}) });
const shiftDay = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);

/** 'edit' — ведёт табель, 'view' — только смотрит, '' — раздел закрыт. */
export function timesheetAccess(db, user) {
  if (isAdmin(user)) return 'edit';
  const row = db.get('SELECT can_edit FROM timesheet_editors WHERE user_id=?', user.id);
  return row ? (row.can_edit ? 'edit' : 'view') : settingsOf(db).view_all ? 'view' : '';
}

/**
 * Отрезки отпуска. days — даты отпуска по порядку. Выходные без записей между ними отпуск не прерывают:
 * табель, заполненный только по рабочим дням, даёт один отрезок. Дни считаются календарные.
 */
export function vacationSegments(days, isFree) {
  const out = [];
  for (const d of days) {
    const last = out.at(-1); let next = last && shiftDay(last.to, 1);
    while (next && next < d && isFree(next)) next = shiftDay(next, 1);
    if (next === d) last.to = d; else out.push({ from: d, to: d });
  }
  return out.map(s => ({ ...s, days: Math.round((Date.parse(s.to) - Date.parse(s.from)) / 86400000) + 1 }));
}

export function registerTimesheet({ add }, { db }) {
  const viewable = (ctx) => { const level = timesheetAccess(db, ctx.user); if (!level) throw new HttpError(403, 'Табель открыт администратору и сотрудникам, которых он выбрал'); return level === 'edit'; };
  const access = (ctx) => { if (!viewable(ctx)) throw new HttpError(403, 'Табель открыт вам только для просмотра'); };
  const settings = () => settingsOf(db);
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
  const listed = (edit) => db.all('SELECT user_id FROM timesheet_editors WHERE can_edit=?', edit).map(e => e.user_id);
  const checkUsers = (value) => { const ids = idList(value); if (!ids.length) throw new HttpError(400, 'Выберите сотрудника'); return ids; };

  add('GET', '/api/timesheet', (ctx) => {
    const canEdit = viewable(ctx), { heads: _heads, view_all: viewAll, ...conf } = settings();
    const q = ctx.url.searchParams, month = String(q.get('month') || '');
    let from = month + '-01', to = month + '-31';
    if (q.get('from')) { from = optionalDate(q.get('from'), 'Начало периода'); to = optionalDate(q.get('to'), 'Конец периода') || from; dayRange(from, to); }
    else if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new HttpError(400, 'Укажите месяц');
    const entries = db.all('SELECT * FROM timesheet_entries WHERE date>=? AND date<=? ORDER BY date', from, to);
    const filled = JSON.stringify([...new Set(entries.map(e => e.user_id))]);
    const departments = new Map();
    for (const m of db.all('SELECT department_id,user_id FROM department_members')) departments.set(m.user_id, [...(departments.get(m.user_id) || []), m.department_id]);
    return {
      month, can_edit: canEdit, settings: conf, statuses: db.all('SELECT * FROM timesheet_statuses ORDER BY position,id').map(s => ({ ...s, counts: !!s.counts, archived: !!s.archived, total: !!s.total, vacation: !!s.vacation })),
      departments: db.all('SELECT id,name FROM departments ORDER BY name COLLATE NOCASE'),
      // Отключённые сотрудники остаются в тех месяцах, где у них есть записи.
      users: db.all('SELECT id,display_name,color,avatar,active FROM users WHERE active=1 OR id IN (SELECT value FROM json_each(?)) ORDER BY display_name COLLATE NOCASE', filled).map(u => ({ ...u, active: !!u.active, department_ids: departments.get(u.id) || [] })),
      entries: entries.map(e => ({ ...e, locked: !canEdit || locked(ctx.user, e) })),
      ...(isAdmin(ctx.user) ? { editor_ids: listed(1), viewer_ids: listed(0), view_all: viewAll } : {}),
    };
  });

  // График отпусков на год: отрезки считаются по записям табеля со статусами, отмеченными как отпуск.
  add('GET', '/api/timesheet/vacations', (ctx) => {
    const canEdit = viewable(ctx), year = String(ctx.url.searchParams.get('year') || ''), conf = settings();
    if (!/^(19|20|21)\d\d$/.test(year)) throw new HttpError(400, 'Укажите год');
    const statuses = db.all('SELECT id,name,short,color FROM timesheet_statuses WHERE vacation=1 ORDER BY position,id'), ids = new Set(statuses.map(s => s.id)), own = new Map();
    for (const e of db.all('SELECT user_id,date,status_id FROM timesheet_entries WHERE date>=? AND date<=? ORDER BY date', `${year}-01-01`, `${year}-12-31`)) {
      if (!own.has(e.user_id)) own.set(e.user_id, { vacation: [], filled: new Set() });
      own.get(e.user_id).filled.add(e.date); if (ids.has(e.status_id)) own.get(e.user_id).vacation.push(e.date);
    }
    const members = db.all('SELECT department_id,user_id FROM department_members');
    const users = db.all(`SELECT u.id,u.display_name,u.first_name,u.last_name,u.middle_name,u.color,u.avatar,u.active,u.role,p.data FROM users u LEFT JOIN user_personal p ON p.user_id=u.id
      ORDER BY COALESCE(NULLIF(u.last_name,''),u.display_name) COLLATE NOCASE, u.first_name COLLATE NOCASE`).filter(u => u.active || own.get(u.id)?.vacation.length);
    const known = new Set(users.map(u => u.id));
    return {
      year: Number(year), can_edit: canEdit, statuses,
      // Кого указал администратор; пока никого — сотрудники отдела с ролью «Руководитель».
      departments: db.all('SELECT id,name FROM departments ORDER BY name COLLATE NOCASE').map(d => ({ ...d, head_ids: (conf.heads[d.id] || members.filter(m => m.department_id === d.id && users.some(u => u.id === m.user_id && u.role === 'manager')).map(m => m.user_id)).filter(id => known.has(id)) })),
      users: users.map((u) => {
        const x = own.get(u.id), segments = x ? vacationSegments(x.vacation, d => !working(conf, d) && !x.filled.has(d)) : [];
        return {
          id: u.id, display_name: u.display_name, full_name: [u.last_name, u.first_name, u.middle_name].filter(Boolean).join(' ') || u.display_name, color: u.color, avatar: u.avatar, active: !!u.active,
          position: parseJson(u.data, {}).position || '', department_ids: members.filter(m => m.user_id === u.id).map(m => m.department_id), segments, total: segments.reduce((n, s) => n + s.days, 0),
        };
      }),
    };
  });

  add('PUT', '/api/timesheet/heads', (ctx) => {
    requireAdmin(ctx.user);
    const dept = db.get('SELECT id,name FROM departments WHERE id=?', parseId(ctx.body.department_id)); if (!dept) throw new HttpError(404, 'Отдел не найден');
    const heads = idList(ctx.body.user_ids).map(id => db.get('SELECT id,display_name FROM users WHERE id=?', id)).filter(Boolean), conf = settings();
    db.tx(() => {
      const next = { ...conf.heads }; if (heads.length) next[dept.id] = heads.map(u => u.id); else delete next[dept.id];
      setMeta(db, 'timesheet', JSON.stringify({ ...conf, heads: next }));
      journal(ctx, 'settings', { details: `руководители отдела «${dept.name}»: ${heads.map(u => u.display_name).join(', ') || 'по роли'}` });
    });
    return { ok: true };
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
    // Отпуск считается в календарных днях, поэтому записывается и на выходные.
    const days = single || s.vacation || boolInt(b.weekends) ? all : all.filter(d => working(conf, d));
    if (!days.length) throw new HttpError(400, 'В выбранном периоде нет рабочих дней');
    const given = minutes(b.hours, null), comment = cleanString(b.comment, 2000), replace = !!boolInt(b.replace), ts = nowISO(), me = ctx.user.display_name;
    // Часы для одного дня записываются как указаны. В диапазоне это часы обычного дня: сокращённые уменьшаются сами.
    const minutesOn = (date) => (s.vacation && !single && !working(conf, date) ? 0 : given === null ? (s.counts ? norm(conf, date) : 0) : single || !s.counts ? given : Math.max(0, given - cut(conf, date)));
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
    const list = (Array.isArray(b.statuses) ? b.statuses : []).map(s => ({ id: Number(s.id) || null, name: requireString(s.name, 'Название статуса', { max: 60 }), short: requireString(s.short, 'Краткое название', { max: 4 }), color: sanitizeColor(s.color), counts: boolInt(s.counts), total: boolInt(s.total), vacation: s.vacation === undefined ? null : boolInt(s.vacation) }));
    if (!list.length) throw new HttpError(400, 'Нужен хотя бы один статус посещения');
    for (const [key, label] of [['name', 'название'], ['short', 'краткое название']]) if (new Set(list.map(s => s[key].toLowerCase())).size < list.length) throw new HttpError(400, `У статусов повторяется ${label}`);
    // Чего в запросе нет, то остаётся прежним.
    const before = settings(), next = { ...before, work_days: days, hours };
    if (b.special !== undefined) next.special = readSpecial(b.special);
    if (b.periods !== undefined) next.periods = readPeriods(b.periods);
    if (b.default_department_id !== undefined) next.default_department_id = db.get('SELECT id FROM departments WHERE id=?', Number(b.default_department_id) || 0)?.id ?? null;
    if (b.view_all !== undefined) next.view_all = !!boolInt(b.view_all);
    const statusText = () => JSON.stringify(db.all('SELECT name,short,color,counts,total,vacation FROM timesheet_statuses WHERE archived=0 ORDER BY position,id')), oldStatuses = statusText();
    const named = (edit) => db.all('SELECT u.display_name FROM timesheet_editors e JOIN users u ON u.id=e.user_id WHERE e.can_edit=? ORDER BY u.display_name', edit).map(x => x.display_name).join(', '), oldEditors = named(1), oldViewers = named(0);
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
        if (s.id && db.get('SELECT 1 AS x FROM timesheet_statuses WHERE id=?', s.id)) db.run('UPDATE timesheet_statuses SET name=?,short=?,color=?,counts=?,total=?,vacation=COALESCE(?,vacation),position=?,archived=0 WHERE id=?', s.name, s.short, s.color, s.counts, s.total, s.vacation, i, s.id);
        else db.run('INSERT INTO timesheet_statuses (name,short,color,counts,total,vacation,position) VALUES (?,?,?,?,?,?,?)', s.name, s.short, s.color, s.counts, s.total, s.vacation ?? 0, i);
      });
      // Кто отмечен в обоих списках, тот ведёт табель.
      for (const [ids, edit] of [[b.viewer_ids, 0], [b.editor_ids, 1]]) {
        if (ids === undefined) continue;
        db.run('DELETE FROM timesheet_editors WHERE can_edit=?', edit);
        for (const id of idList(ids)) if (db.get("SELECT 1 AS x FROM users WHERE id=? AND active=1 AND role<>'admin'", id)) db.run('INSERT INTO timesheet_editors (user_id,can_edit) VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET can_edit=MAX(can_edit,excluded.can_edit)', id, edit);
      }
      const changed = (k) => JSON.stringify(before[k]) !== JSON.stringify(next[k]);
      const parts = [changed('work_days') && `рабочие дни: ${days.map(d => ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'][d - 1]).join(', ')}`, changed('hours') && `часов в дне: ${before.hours} → ${hours}`,
        changed('special') && `особых дней: ${before.special.length} → ${next.special.length}`, changed('periods') && `периоды: ${next.periods.map(p => p.name).join(', ') || 'нет'}`,
        changed('default_department_id') && 'отдел по умолчанию', statusText() !== oldStatuses && 'статусы посещения', named(1) !== oldEditors && `ведут табель: ${named(1) || 'только администраторы'}`,
        (changed('view_all') || named(0) !== oldViewers) && `смотрят табель: ${next.view_all ? 'все сотрудники' : named(0) || 'никто, кроме тех, кто его ведёт'}`].filter(Boolean);
      if (parts.length) journal(ctx, 'settings', { details: parts.join('; ') });
    });
    return { ok: true };
  });
}
