// Табель учёта рабочего времени: записи о посещении по дням, настройки и список тех, кто его ведёт.
import { nowISO, cleanString, requireString, optionalDate, idList, boolInt, parseJson, HttpError } from './util.mjs';
import { parseId, sanitizeColor } from './api.mjs';
import { isAdmin, requireAdmin } from './auth.mjs';
import { audit, getMeta, setMeta } from './db.mjs';

const EDIT_MS = 24 * 3600 * 1000, MAX_DAYS = 366;
const DEFAULTS = { work_days: [1, 2, 3, 4, 5], hours: 8 };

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

  add('GET', '/api/timesheet', (ctx) => {
    access(ctx);
    const month = String(ctx.url.searchParams.get('month') || '');
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new HttpError(400, 'Укажите месяц');
    const entries = db.all('SELECT * FROM timesheet_entries WHERE date>=? AND date<=? ORDER BY date', month + '-01', month + '-31');
    const filled = JSON.stringify([...new Set(entries.map(e => e.user_id))]);
    const departments = new Map();
    for (const m of db.all('SELECT department_id,user_id FROM department_members')) departments.set(m.user_id, [...(departments.get(m.user_id) || []), m.department_id]);
    return {
      month, settings: settings(), statuses: db.all('SELECT * FROM timesheet_statuses ORDER BY position,id').map(s => ({ ...s, counts: !!s.counts, archived: !!s.archived })),
      departments: db.all('SELECT id,name FROM departments ORDER BY name COLLATE NOCASE'),
      // Отключённые сотрудники остаются в тех месяцах, где у них есть записи.
      users: db.all('SELECT id,display_name,color,avatar,active FROM users WHERE active=1 OR id IN (SELECT value FROM json_each(?)) ORDER BY display_name COLLATE NOCASE', filled).map(u => ({ ...u, active: !!u.active, department_ids: departments.get(u.id) || [] })),
      entries: entries.map(e => ({ ...e, locked: locked(ctx.user, e) })),
      ...(isAdmin(ctx.user) ? { editor_ids: db.all('SELECT user_id FROM timesheet_editors').map(e => e.user_id) } : {}),
    };
  });

  add('POST', '/api/timesheet/entries', (ctx) => {
    access(ctx);
    const b = ctx.body, conf = settings(), s = status(b.status_id), ids = idList(b.user_ids);
    if (!ids.length) throw new HttpError(400, 'Выберите сотрудника');
    for (const id of ids) if (!db.get('SELECT 1 AS x FROM users WHERE id=? AND active=1', id)) throw new HttpError(400, 'Сотрудник не найден или отключён');
    const from = optionalDate(b.from, 'Дата'), to = optionalDate(b.to, 'Дата окончания') || from;
    if (!from) throw new HttpError(400, 'Укажите дату');
    if (to < from) throw new HttpError(400, 'Дата окончания раньше даты начала');
    const all = []; for (let d = new Date(from + 'T00:00:00Z'); d.toISOString().slice(0, 10) <= to; d.setUTCDate(d.getUTCDate() + 1)) { all.push(d.toISOString().slice(0, 10)); if (all.length > MAX_DAYS) throw new HttpError(400, 'Период не может быть длиннее года'); }
    // Один день записывают и в выходной; в диапазоне выходные пропускаются.
    const days = from === to || boolInt(b.weekends) ? all : all.filter(d => conf.work_days.includes(new Date(d + 'T00:00:00Z').getUTCDay() || 7));
    if (!days.length) throw new HttpError(400, 'В выбранном периоде нет рабочих дней');
    const min = minutes(b.hours, s.counts ? conf.hours * 60 : 0), comment = cleanString(b.comment, 2000), replace = !!boolInt(b.replace), ts = nowISO(), me = ctx.user.display_name;
    return db.tx(() => {
      const out = { created: 0, replaced: 0, skipped: 0 };
      for (const uid of ids) {
        for (const date of days) {
          const old = db.get('SELECT * FROM timesheet_entries WHERE user_id=? AND date=?', uid, date);
          if (old && (!replace || locked(ctx.user, old))) { out.skipped++; continue; }
          if (old) { db.run('UPDATE timesheet_entries SET status_id=?,minutes=?,comment=?,updated_name=?,updated_at=? WHERE id=?', s.id, min, comment, me, ts, old.id); out.replaced++; }
          else { db.run('INSERT INTO timesheet_entries (user_id,date,status_id,minutes,comment,created_name,created_at,updated_name,updated_at) VALUES (?,?,?,?,?,?,?,?,?)', uid, date, s.id, min, comment, me, ts, me, ts); out.created++; }
        }
        audit(db, ctx.user.id, 'timesheet_add', 'timesheet', uid, `${who(uid)}: ${from}${to !== from ? ' — ' + to : ''}, ${s.name}`, ts);
      }
      return { ...out, minutes: min * (out.created + out.replaced) };
    });
  });

  add('PATCH', '/api/timesheet/entries/:id', (ctx) => {
    access(ctx);
    const e = getEntry(ctx.params.id), b = ctx.body, ts = nowISO();
    if (locked(ctx.user, e)) throw new HttpError(403, 'Прошло больше 24 часов: изменить запись может только администратор');
    const s = b.status_id !== undefined && Number(b.status_id) !== e.status_id ? status(b.status_id) : { id: e.status_id };
    db.run('UPDATE timesheet_entries SET status_id=?,minutes=?,comment=?,updated_name=?,updated_at=? WHERE id=?', s.id, minutes(b.hours, e.minutes), b.comment !== undefined ? cleanString(b.comment, 2000) : e.comment, ctx.user.display_name, ts, e.id);
    audit(db, ctx.user.id, 'timesheet_update', 'timesheet', e.user_id, `${who(e.user_id)}: ${e.date}`, ts);
    return { ok: true };
  });

  add('DELETE', '/api/timesheet/entries/:id', (ctx) => {
    requireAdmin(ctx.user);
    const e = getEntry(ctx.params.id);
    db.run('DELETE FROM timesheet_entries WHERE id=?', e.id);
    audit(db, ctx.user.id, 'timesheet_delete', 'timesheet', e.user_id, `${who(e.user_id)}: ${e.date}, ${db.get('SELECT name FROM timesheet_statuses WHERE id=?', e.status_id).name}`);
    return { ok: true };
  });

  add('PUT', '/api/timesheet/settings', (ctx) => {
    requireAdmin(ctx.user);
    const b = ctx.body, days = idList(b.work_days).filter(d => d <= 7).sort(), hours = Number(b.hours);
    if (!days.length) throw new HttpError(400, 'Отметьте хотя бы один рабочий день');
    if (!Number.isFinite(hours) || hours <= 0 || hours > 24) throw new HttpError(400, 'Рабочих часов в дне — от 0 до 24');
    const list = (Array.isArray(b.statuses) ? b.statuses : []).map(s => ({ id: Number(s.id) || null, name: requireString(s.name, 'Название статуса', { max: 60 }), short: requireString(s.short, 'Краткое название', { max: 4 }), color: sanitizeColor(s.color), counts: boolInt(s.counts) }));
    if (!list.length) throw new HttpError(400, 'Нужен хотя бы один статус посещения');
    for (const [key, label] of [['name', 'название'], ['short', 'краткое название']]) if (new Set(list.map(s => s[key].toLowerCase())).size < list.length) throw new HttpError(400, `У статусов повторяется ${label}`);
    db.tx(() => {
      setMeta(db, 'timesheet', JSON.stringify({ work_days: days, hours }));
      const keep = list.map(s => s.id).filter(Boolean);
      for (const s of db.all('SELECT id FROM timesheet_statuses')) {
        if (keep.includes(s.id)) continue;
        // Статус, который уже есть в табеле, скрывается из выбора, но остаётся в старых записях.
        if (db.get('SELECT 1 AS x FROM timesheet_entries WHERE status_id=?', s.id)) db.run('UPDATE timesheet_statuses SET archived=1 WHERE id=?', s.id);
        else db.run('DELETE FROM timesheet_statuses WHERE id=?', s.id);
      }
      list.forEach((s, i) => {
        if (s.id && db.get('SELECT 1 AS x FROM timesheet_statuses WHERE id=?', s.id)) db.run('UPDATE timesheet_statuses SET name=?,short=?,color=?,counts=?,position=?,archived=0 WHERE id=?', s.name, s.short, s.color, s.counts, i, s.id);
        else db.run('INSERT INTO timesheet_statuses (name,short,color,counts,position) VALUES (?,?,?,?,?)', s.name, s.short, s.color, s.counts, i);
      });
      if (b.editor_ids !== undefined) {
        db.run('DELETE FROM timesheet_editors');
        for (const id of idList(b.editor_ids)) if (db.get("SELECT 1 AS x FROM users WHERE id=? AND active=1 AND role<>'admin'", id)) db.run('INSERT INTO timesheet_editors (user_id) VALUES (?)', id);
      }
      audit(db, ctx.user.id, 'timesheet_settings', 'timesheet', '', `Рабочие дни: ${days.join(', ')}; часов: ${hours}`);
    });
    return { ok: true };
  });
}
