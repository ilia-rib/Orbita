import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { startServer } from '../server.mjs';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Чистый сервер с администратором admin/admin12345 и первым проектом. */
export async function makeApp(t, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbita-test-'));
  const srv = await startServer({ port: 0, host: '127.0.0.1', dataDir: dir, ...options });
  t.after(async () => { srv.server.closeAllConnections(); await srv.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const raw = async (token, method, p, body) => {
    const res = await fetch(srv.localUrl + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, data: await res.json() };
  };
  const setup = await raw(null, 'POST', '/api/setup', { username: 'admin', display_name: 'Админ', password: 'admin12345' });
  const admin = setup.data.token;
  const ok = async (method, p, body, token = admin) => { const r = await raw(token, method, p, body); if (r.status !== 200) throw new Error(`${method} ${p}: ${r.status} ${r.data.error}`); return r.data; };
  const login = async (username, password) => (await ok('POST', '/api/auth/login', { username, password }, null)).token;
  const { projects, statuses } = setup.data.state;
  return { srv, dir, raw, ok, login, admin, project: projects[0], statuses };
}

/** Автономный движок Android с собственным localStorage — один «телефон». */
export function makePhone() {
  const m = new Map();
  const context = {
    console, setTimeout, clearTimeout, URL, URLSearchParams, Blob, crypto: globalThis.crypto,
    localStorage: { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: k => m.delete(k) },
    document: { addEventListener() {}, getElementById() { return null; }, querySelector() { return null; } },
  };
  context.window = context;
  vm.createContext(context);
  for (const f of ['icons', 'core', 'offline']) vm.runInContext(fs.readFileSync(path.join(root, `public/js/${f}.js`), 'utf8'), context, { filename: f });
  const OB = context.Orbita;
  return {
    OB, offline: OB.offline, storage: m,
    load(pkg, opts) { const r = OB.offline.importSnapshot(pkg, opts); OB.state = OB.offline.getState(); return r; },
    req: (method, p, body) => OB.offline.request(method, p, body),
    export() { const pkg = OB.offline.exportChanges(); OB.offline.markExported(pkg); return JSON.parse(JSON.stringify(pkg)); },
    get state() { return OB.offline.getState(); },
  };
}

/** Возвращает базу к виду 1.7.0. */
export function dropV9(d) {
  d.exec('DELETE FROM timesheet_statuses WHERE vacation=1 AND id NOT IN (SELECT status_id FROM timesheet_entries); ALTER TABLE timesheet_statuses DROP COLUMN vacation; ALTER TABLE timesheet_editors DROP COLUMN can_edit;');
}

/** Возвращает базу к виду 1.6.0. */
export function dropV8(d) {
  dropV9(d);
  d.exec('PRAGMA foreign_keys=OFF; DROP TABLE timesheet_log; DROP TABLE recovery_codes; ALTER TABLE timesheet_statuses DROP COLUMN total; ALTER TABLE tasks DROP COLUMN show_gantt;');
  for (const c of ['totp_enabled', 'totp_secret', 'totp_last_step', 'prefs']) d.exec(`ALTER TABLE users DROP COLUMN ${c}`);
}

/** Возвращает базу к виду 1.5.0. */
export function dropV7(d) {
  dropV8(d);
  d.exec(`PRAGMA foreign_keys=OFF; DROP INDEX idx_attachments_comment; ALTER TABLE attachments DROP COLUMN comment_id; ALTER TABLE projects DROP COLUMN owner_id;
    DELETE FROM notifications WHERE task_id IS NULL; ALTER TABLE notifications DROP COLUMN topic_id; ALTER TABLE notifications DROP COLUMN feedback_id;`);
  for (const x of ['topic_votes', 'topic_reactions', 'topic_images', 'topic_posts', 'topic_members', 'topics', 'timesheet_entries', 'timesheet_statuses', 'timesheet_editors']) d.exec(`DROP TABLE ${x}`);
}

/** Возвращает базу к виду 1.4.0. */
export function dropV6(d) {
  dropV7(d);
  d.exec('PRAGMA foreign_keys=OFF; DROP TABLE task_controllers; DROP TABLE notifications; ALTER TABLE statuses DROP COLUMN review; ALTER TABLE sessions DROP COLUMN desk;');
}

/** Возвращает базу к виду 1.3.0. */
export function dropV5(d) {
  dropV6(d);
  d.exec('PRAGMA foreign_keys=OFF; DROP TABLE task_links; DROP INDEX idx_tasks_parent; ALTER TABLE users DROP COLUMN first_name; ALTER TABLE users DROP COLUMN last_name;');
}

/** Возвращает базу к виду 1.2.0: убирает всё, что добавили четвёртая и пятая миграции. */
export function dropV4(d) {
  dropV5(d);
  d.exec('PRAGMA foreign_keys=OFF; DROP VIEW project_roles;');
  for (const x of ['feedback_comments', 'feedback', 'attachment_data', 'attachments', 'personal_access', 'user_personal', 'note_viewers', 'task_viewers', 'task_assignees', 'project_groups', 'group_members', 'user_groups']) d.exec(`DROP TABLE ${x}`);
  for (const [table, column] of [['users', 'middle_name'], ['users', 'avatar'], ['users', 'personal_viewer'], ['projects', 'avatar'], ['tasks', 'visibility'], ['notes', 'visibility']]) d.exec(`ALTER TABLE ${table} DROP COLUMN ${column}`);
}
