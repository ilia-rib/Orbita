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
    role: u.role, color: u.color || '#6366f1', active: !!u.active,
    created_at: u.created_at, updated_at: u.updated_at,
  };
}

export function createSession(db, userId, device = '', impersonatedBy = null) {
  const token = crypto.randomBytes(32).toString('base64url');
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const now = new Date();
  const expires = new Date(now.getTime() + 30 * 24 * 3600 * 1000);
  db.run(`INSERT INTO sessions (user_id,token_hash,device,impersonated_by,created_at,expires_at,last_seen_at)
          VALUES (?,?,?,?,?,?,?)`, userId, tokenHash, cleanString(device, 200), impersonatedBy, now.toISOString(), expires.toISOString(), now.toISOString());
  return { token, expires_at: expires.toISOString() };
}

export function revokeSession(db, token) {
  if (!token) return;
  const h = crypto.createHash('sha256').update(token).digest('hex');
  db.run('DELETE FROM sessions WHERE token_hash=?', h);
}

/** Завершает сеансы пользователя и сеансы, которые он открыл от имени других. */
export function revokeUserSessions(db, userId) {
  db.run('DELETE FROM sessions WHERE user_id=? OR impersonated_by=?', userId, userId);
}

export function authenticate(db, token) {
  if (!token) return null;
  const h = crypto.createHash('sha256').update(token).digest('hex');
  const row = db.get(`SELECT s.id AS session_id, s.expires_at, s.impersonated_by, s.last_seen_at, u.*
                      FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash=?`, h);
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now() || !row.active) return null;
  // Сеанс «от имени» действует, только пока его создатель остаётся активным администратором.
  if (row.impersonated_by && !db.get("SELECT id FROM users WHERE id=? AND role='admin' AND active=1", row.impersonated_by)) return null;
  if (Date.now() - new Date(row.last_seen_at).getTime() > 5 * 60 * 1000) {
    try { db.run('UPDATE sessions SET last_seen_at=? WHERE id=?', nowISO(), row.session_id); } catch { /* ignore */ }
  }
  const { session_id, expires_at, impersonated_by, last_seen_at, password_hash, password_salt, ...user } = row;
  user.active = !!user.active;
  user.impersonated_by = impersonated_by || null;
  user.session_id = session_id;
  return user;
}

export function isAdmin(user) { return user && user.role === 'admin'; }

export function canAccessProject(db, user, projectId) {
  if (!user) return false;
  if (isAdmin(user)) return !!db.get('SELECT id FROM projects WHERE id=?', projectId);
  return !!db.get('SELECT p.id FROM projects p JOIN project_members pm ON pm.project_id=p.id WHERE p.id=? AND pm.user_id=?', projectId, user.id);
}

export function canManageProject(db, user, projectId) {
  if (!user) return false;
  if (isAdmin(user)) return !!db.get('SELECT id FROM projects WHERE id=?', projectId);
  const project = db.get('SELECT id, lead_id FROM projects WHERE id=?', projectId);
  if (!project) return false;
  if (project.lead_id === user.id) return true;
  const m = db.get('SELECT role FROM project_members WHERE project_id=? AND user_id=?', projectId, user.id);
  return !!m && m.role === 'manager';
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

export function canAccessTask(db, user, task) {
  if (!task) return false;
  return canAccessProject(db, user, task.project_id);
}
