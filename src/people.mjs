// Собственный профиль, личные данные сотрудников и группы пользователей.
import { nowISO, cleanString, requireString, optionalDate, optionalAvatar, idList, parseJson, resolveNames, HttpError } from './util.mjs';
import { sanitizeColor, parseId, getUserRow } from './api.mjs';
import { canViewPersonal, isAdmin, requireAdmin } from './auth.mjs';
import { audit } from './db.mjs';

const TEXT_FIELDS = {
  birth_place: ['Место рождения', 300], passport: ['Серия и номер паспорта', 80], position: ['Должность', 200],
  passport_issued_by: ['Кем выдан паспорт', 400], registration_address: ['Адрес регистрации', 400], clearance: ['Форма допуска', 200],
};
const DATE_FIELDS = { birth_date: 'Дата рождения', passport_issued_at: 'Дата выдачи паспорта' };

function sanitizePersonal(b) {
  // Страница прежней версии, оставшаяся открытой при обновлении, присылает поля по отдельности.
  if (b.passport === undefined && b.passport_number !== undefined) b = { ...b, passport: [b.passport_series, b.passport_number].filter(Boolean).join(' ') };
  if (b.clearance === undefined && b.clearance_number !== undefined) b = { ...b, clearance: [b.clearance_number, b.clearance_date && `от ${String(b.clearance_date).split('-').reverse().join('.')}`].filter(Boolean).join(' ') };
  const out = {};
  for (const [key, [label, max]] of Object.entries(TEXT_FIELDS)) out[key] = requireString(b[key], label, { min: 0, max });
  for (const [key, label] of Object.entries(DATE_FIELDS)) out[key] = optionalDate(b[key], label);
  out.marital_status = ['married', 'single'].includes(b.marital_status) ? b.marital_status : '';
  const children = Array.isArray(b.children) ? b.children : [];
  if (children.length > 30) throw new HttpError(400, 'Слишком много записей о детях');
  out.children = children.filter(c => c && typeof c === 'object' && (cleanString(c.name, 1) || c.birth_date)).map(c => ({
    name: requireString(c.name, 'Имя ребёнка', { max: 160 }), birth_date: optionalDate(c.birth_date, 'Дата рождения ребёнка'),
  }));
  return out;
}

export function registerPeople({ add }, { db }) {
  const saveNames = (b, u) => {
    const n = resolveNames(b, u);
    db.run('UPDATE users SET display_name=?,first_name=?,last_name=?,middle_name=?,updated_at=? WHERE id=?', n.display_name, n.first_name, n.last_name, n.middle_name, nowISO(), u.id);
  };
  add('PATCH', '/api/me', (ctx) => {
    const u = getUserRow(db, ctx.user.id), b = ctx.body;
    saveNames(b, u);
    db.run('UPDATE users SET color=?,avatar=?,updated_at=? WHERE id=?',
      b.color !== undefined ? sanitizeColor(b.color, u.color) : u.color,
      b.avatar !== undefined ? optionalAvatar(b.avatar) : u.avatar, nowISO(), u.id);
    audit(db, u.id, 'profile_update', 'user', u.id, `Изменено: ${Object.keys(b).join(', ')}`);
    return { ok: true };
  });

  // Личные настройки отображения: действуют на всех устройствах пользователя.
  add('PATCH', '/api/me/prefs', (ctx) => {
    const prefs = { ...parseJson(ctx.user.prefs, {}) };
    if (ctx.body.comments_in_details !== undefined) prefs.comments_in_details = !!ctx.body.comments_in_details;
    db.run('UPDATE users SET prefs=? WHERE id=?', JSON.stringify(prefs), ctx.user.id);
    return { ok: true, prefs };
  });

  // ---------- личные данные ----------
  add('GET', '/api/users/:id/personal', (ctx) => {
    const owner = getUserRow(db, ctx.params.id);
    if (!canViewPersonal(db, ctx.user, owner.id)) throw new HttpError(403, 'Нет доступа к личным данным этого пользователя');
    if (owner.id !== ctx.user.id) audit(db, ctx.user.id, 'personal_view', 'user', owner.id, owner.display_name);
    const row = db.get('SELECT * FROM user_personal WHERE user_id=?', owner.id);
    return {
      data: parseJson(row?.data, {}), updated_at: row?.updated_at || null, can_edit: owner.id === ctx.user.id || isAdmin(ctx.user),
      ...(isAdmin(ctx.user) ? { viewer_ids: db.all('SELECT viewer_id FROM personal_access WHERE owner_id=?', owner.id).map(r => r.viewer_id) } : {}),
    };
  });
  add('PUT', '/api/users/:id/personal', (ctx) => {
    const owner = getUserRow(db, ctx.params.id);
    if (owner.id !== ctx.user.id && !isAdmin(ctx.user)) throw new HttpError(403, 'Изменять личные данные могут их владелец и администратор');
    const data = sanitizePersonal(ctx.body), { first_name, last_name, middle_name } = ctx.body;
    saveNames({ first_name: first_name ?? undefined, last_name: last_name ?? undefined, middle_name: middle_name ?? undefined }, owner);
    db.run('INSERT INTO user_personal (user_id,data,updated_at) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET data=excluded.data,updated_at=excluded.updated_at',
      owner.id, JSON.stringify(data), nowISO());
    // Сами значения в журнал не пишутся.
    audit(db, ctx.user.id, 'personal_update', 'user', owner.id, owner.display_name);
    return { ok: true };
  });
  add('PUT', '/api/users/:id/personal-access', (ctx) => {
    requireAdmin(ctx.user);
    const owner = getUserRow(db, ctx.params.id);
    const viewers = idList(ctx.body.viewer_ids).filter(id => id !== owner.id).map(id => getUserRow(db, id));
    db.tx(() => {
      db.run('DELETE FROM personal_access WHERE owner_id=?', owner.id);
      for (const v of viewers) db.run('INSERT INTO personal_access (owner_id,viewer_id) VALUES (?,?)', owner.id, v.id);
      audit(db, ctx.user.id, 'personal_access', 'user', owner.id, `${owner.display_name}: доступ — ${viewers.map(v => v.display_name).join(', ') || 'никому'}`);
    });
    return { ok: true };
  });

  // ---------- группы ----------
  const groupRole = (v) => (['manager', 'member', 'reader'].includes(v) ? v : 'member');
  const getGroup = (id) => {
    const g = db.get('SELECT * FROM user_groups WHERE id=?', parseId(id));
    if (!g) throw new HttpError(404, 'Группа не найдена');
    return g;
  };
  const saveMembers = (id, ids) => {
    db.run('DELETE FROM group_members WHERE group_id=?', id);
    for (const uid of idList(ids)) db.run('INSERT INTO group_members (group_id,user_id) VALUES (?,?)', id, getUserRow(db, uid).id);
  };
  add('POST', '/api/groups', (ctx) => {
    requireAdmin(ctx.user);
    const b = ctx.body, ts = nowISO(), name = requireString(b.name, 'Название группы', { max: 120 }), role = groupRole(b.role);
    return db.tx(() => {
      const { id } = db.run('INSERT INTO user_groups (name,description,color,role,created_at,updated_at) VALUES (?,?,?,?,?,?)',
        name, cleanString(b.description, 1000), sanitizeColor(b.color), role, ts, ts);
      saveMembers(id, b.member_ids);
      audit(db, ctx.user.id, 'group_create', 'group', id, `${name} (${role})`);
      return { id };
    });
  });
  add('PATCH', '/api/groups/:id', (ctx) => {
    requireAdmin(ctx.user);
    const g = getGroup(ctx.params.id), b = ctx.body;
    const name = b.name !== undefined ? requireString(b.name, 'Название группы', { max: 120 }) : g.name;
    const role = b.role !== undefined ? groupRole(b.role) : g.role;
    db.tx(() => {
      db.run('UPDATE user_groups SET name=?,description=?,color=?,role=?,updated_at=? WHERE id=?', name,
        b.description !== undefined ? cleanString(b.description, 1000) : g.description,
        b.color !== undefined ? sanitizeColor(b.color, g.color) : g.color, role, nowISO(), g.id);
      if (b.member_ids !== undefined) saveMembers(g.id, b.member_ids);
      audit(db, ctx.user.id, 'group_update', 'group', g.id, `${name} (${role})`);
    });
    return { ok: true };
  });
  add('DELETE', '/api/groups/:id', (ctx) => {
    requireAdmin(ctx.user);
    const g = getGroup(ctx.params.id);
    db.run('DELETE FROM user_groups WHERE id=?', g.id);
    audit(db, ctx.user.id, 'group_delete', 'group', g.id, g.name);
    return { ok: true };
  });
}
