import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { HttpError, nowISO, cleanString } from './util.mjs';

const scrypt = promisify(crypto.scrypt);

export function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return { salt, hash };
}

// Асинхронно: scrypt занимает десятки миллисекунд и не должен останавливать остальные запросы.
export async function verifyPassword(password, salt, expectedHash) {
  try {
    const actual = await scrypt(String(password), salt, 64);
    const expected = Buffer.from(expectedHash, 'hex');
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch { return false; }
}

export function validatePassword(password) {
  if (typeof password !== 'string' || password.length < 8) {
    throw new HttpError(400, 'Пароль должен содержать не менее 8 символов');
  }
  if (password.length > 200) throw new HttpError(400, 'Пароль слишком длинный');
  return password;
}

export function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id, username: u.username, display_name: u.display_name, email: u.email || '',
    first_name: u.first_name || '', last_name: u.last_name || '', middle_name: u.middle_name || '', role: u.role, color: u.color || '#6366f1', avatar: u.avatar || '', active: !!u.active,
    created_at: u.created_at, updated_at: u.updated_at,
  };
}

/** desk — отпечаток сеанса Windows, из которого вошёл администратор (см. desktop.mjs). */
export function createSession(db, userId, device = '', impersonatedBy = null, desk = null) {
  const token = crypto.randomBytes(32).toString('base64url');
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const now = new Date();
  const expires = new Date(now.getTime() + 30 * 24 * 3600 * 1000);
  db.run(`INSERT INTO sessions (user_id,token_hash,device,impersonated_by,desk,created_at,expires_at,last_seen_at)
          VALUES (?,?,?,?,?,?,?,?)`, userId, tokenHash, cleanString(device, 200), impersonatedBy, desk, now.toISOString(), expires.toISOString(), now.toISOString());
  return { token, expires_at: expires.toISOString() };
}

export function revokeSession(db, token) {
  if (!token) return;
  const h = crypto.createHash('sha256').update(token).digest('hex');
  db.run('DELETE FROM sessions WHERE token_hash=?', h);
}

/** Завершает входы администраторов (и открытые ими входы «от имени»), сеанс Windows которых сменился. */
export function revokeStaleDesks(db, same) {
  const rows = db.all(`SELECT s.id,s.desk,s.user_id,s.impersonated_by FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.desk IS NOT NULL AND (u.role='admin' OR s.impersonated_by IS NOT NULL)`).filter(s => !same(s.desk));
  for (const s of rows) db.run('DELETE FROM sessions WHERE id=?', s.id);
  return rows;
}

/** Завершает сеансы пользователя и сеансы, которые он открыл от имени других. */
export function revokeUserSessions(db, userId) {
  db.run('DELETE FROM sessions WHERE user_id=? OR impersonated_by=?', userId, userId);
}

export function authenticate(db, token) {
  if (!token) return null;
  const h = crypto.createHash('sha256').update(token).digest('hex');
  const row = db.get(`SELECT s.id AS session_id, s.expires_at, s.impersonated_by, s.last_seen_at, s.desk, u.*
                      FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash=?`, h);
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now() || !row.active) return null;
  // Сеанс «от имени» действует, только пока его создатель остаётся активным администратором.
  if (row.impersonated_by && !db.get("SELECT id FROM users WHERE id=? AND role='admin' AND active=1", row.impersonated_by)) return null;
  if (Date.now() - new Date(row.last_seen_at).getTime() > 5 * 60 * 1000) {
    try { db.run('UPDATE sessions SET last_seen_at=? WHERE id=?', nowISO(), row.session_id); } catch { /* ignore */ }
  }
  const { session_id, expires_at, impersonated_by, last_seen_at, password_hash, password_salt, totp_secret, totp_last_step, ...user } = row;
  user.active = !!user.active;
  user.impersonated_by = impersonated_by || null;
  user.session_id = session_id;
  return user;
}

export function isAdmin(user) { return user && user.role === 'admin'; }

const RANK_ROLES = [null, 'reader', 'member', 'manager'];

/**
 * Роль в проекте: самая сильная из личной роли и ролей групп; null — доступа нет.
 * Пользователь с общей ролью «Читатель» остаётся читателем в любом проекте.
 */
export function projectRole(db, user, projectId) {
  const p = user && db.get('SELECT id, lead_id FROM projects WHERE id=?', projectId);
  if (!p) return null;
  if (isAdmin(user)) return 'manager';
  const rank = p.lead_id === user.id ? 3 : db.get('SELECT rank FROM project_roles WHERE project_id=? AND user_id=?', p.id, user.id)?.rank || 0;
  return RANK_ROLES[user.role === 'reader' ? Math.min(rank, 1) : rank];
}

export function canAccessProject(db, user, projectId) { return projectRole(db, user, projectId) !== null; }
export function canManageProject(db, user, projectId) { return projectRole(db, user, projectId) === 'manager'; }

/** Создавать проекты могут все, кроме читателей. */
export const canCreateProjects = (user) => user.role !== 'reader';

/** Администратор, руководитель или участник группы с ролью руководителя. */
export function isManagerial(db, user) {
  if (['admin', 'manager'].includes(user.role)) return true;
  return user.role !== 'reader' && !!db.get("SELECT 1 AS x FROM group_members gm JOIN user_groups g ON g.id=gm.group_id WHERE gm.user_id=? AND g.role='manager'", user.id);
}

export function requireAdmin(user) {
  if (!isAdmin(user)) throw new HttpError(403, 'Требуются права администратора');
}

export function requireProjectAccess(db, user, projectId) {
  if (!canAccessProject(db, user, projectId)) throw new HttpError(403, 'Нет доступа к проекту');
}

export function requireProjectManage(db, user, projectId) {
  if (!canManageProject(db, user, projectId)) throw new HttpError(403, 'Недостаточно прав для управления проектом');
}

const VIEWER_OF = {
  task: 'SELECT 1 AS x FROM task_viewers v WHERE v.task_id=? AND (v.user_id=? OR v.group_id IN (SELECT group_id FROM group_members WHERE user_id=?))',
  note: 'SELECT 1 AS x FROM note_viewers v WHERE v.note_id=? AND (v.user_id=? OR v.group_id IN (SELECT group_id FROM group_members WHERE user_id=?))',
};

/** Задачу с ограниченной видимостью видят руководители проекта, автор, исполнители, контролирующие и те, кто указан в списке. */
export function canAccessTask(db, user, task) {
  const role = task ? projectRole(db, user, task.project_id) : null;
  if (!role) return false;
  if (task.visibility !== 'restricted' || role === 'manager' || task.reporter_id === user.id) return true;
  return !!db.get('SELECT 1 AS x FROM task_assignees WHERE task_id=? AND user_id=? UNION SELECT 1 FROM task_controllers WHERE task_id=? AND user_id=?', task.id, user.id, task.id, user.id) || !!db.get(VIEWER_OF.task, task.id, user.id, user.id);
}

function requireWriteRole(role) {
  if (role === 'reader') throw new HttpError(403, 'У вас роль «Читатель»: можно только просматривать');
}

export function requireProjectWrite(db, user, projectId) {
  requireProjectAccess(db, user, projectId);
  requireWriteRole(projectRole(db, user, projectId));
}

export function requireTaskAccess(db, user, task, { write = false } = {}) {
  if (!canAccessTask(db, user, task)) throw new HttpError(403, 'Нет доступа к задаче');
  if (write) requireWriteRole(projectRole(db, user, task.project_id));
}

/** Личные данные видят владелец, администратор и те, кому администратор выдал разрешение. */
export function canViewPersonal(db, user, ownerId) {
  if (user.id === ownerId || isAdmin(user)) return true;
  return !!db.get('SELECT 1 AS x FROM users WHERE id=? AND personal_viewer=1', user.id)
    || !!db.get('SELECT 1 AS x FROM personal_access WHERE owner_id=? AND viewer_id=?', ownerId, user.id);
}
