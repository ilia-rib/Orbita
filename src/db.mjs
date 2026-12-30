import { AsyncLocalStorage } from 'node:async_hooks';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { parseJson } from './util.mjs';

const norm = (params) => params.map(v => v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v);

export const FIELD_SEEDS = [
  ['title', 'Название', 'text', [], 1, 1, 1, 1, 'full', 10],
  ['description', 'Описание', 'textarea', [], 0, 1, 0, 0, 'full', 20],
  ['status', 'Статус', 'status', [], 1, 1, 1, 1, 'half', 30],
  ['assignee', 'Исполнитель', 'user', [], 0, 1, 1, 1, 'half', 40],
  ['priority', 'Приоритет', 'priority', [], 1, 1, 1, 1, 'half', 50],
  ['type', 'Тип задачи', 'select', [{ value: 'task', label: 'Задача', color: '#64748b' }, { value: 'bug', label: 'Ошибка', color: '#dc2626' }, { value: 'feature', label: 'Функция', color: '#7c3aed' }, { value: 'epic', label: 'Эпик', color: '#d97706' }], 0, 1, 1, 0, 'half', 60],
  ['start_date', 'Планируемое начало', 'date', [], 0, 1, 0, 0, 'half', 70],
  ['due_date', 'Срок выполнения', 'date', [], 0, 1, 1, 1, 'half', 80],
  ['planned_date', 'Планируемая дата завершения', 'date', [], 0, 1, 0, 0, 'half', 90],
  ['actual_date', 'Фактическая дата', 'date', [], 0, 1, 0, 0, 'half', 100],
  ['estimate_minutes', 'Оценка, ч', 'number', [], 0, 1, 0, 0, 'half', 110],
  ['spent_minutes', 'Затрачено, ч', 'number', [], 0, 1, 0, 0, 'half', 120],
  ['auto_elapsed', 'Время в работе (авто)', 'computed', [], 0, 1, 0, 0, 'half', 130],
  ['tags', 'Теги', 'tags', [], 0, 1, 0, 0, 'full', 140],
];

export const DEFAULT_STATUSES = [
  { name: 'К выполнению', color: '#64748b', category: 'todo', wip_limit: null },
  { name: 'В работе', color: '#2563eb', category: 'in_progress', wip_limit: 5 },
  { name: 'На проверке', color: '#8b5cf6', category: 'in_progress', wip_limit: null, review: true },
  { name: 'Готово', color: '#16a34a', category: 'done', wip_limit: null },
];

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL, email TEXT DEFAULT '', role TEXT NOT NULL DEFAULT 'member',
  color TEXT NOT NULL DEFAULT '#6366f1', password_hash TEXT NOT NULL, password_salt TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE, device TEXT DEFAULT '', impersonated_by INTEGER,
  created_at TEXT NOT NULL, expires_at TEXT NOT NULL, last_seen_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS departments (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, description TEXT DEFAULT '', color TEXT DEFAULT '#6366f1',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS department_members (
  department_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY (department_id, user_id)
);
CREATE TABLE IF NOT EXISTS projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT, department_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  key TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL, description TEXT DEFAULT '', color TEXT DEFAULT '#6366f1',
  lead_id INTEGER REFERENCES users(id) ON DELETE SET NULL, start_date TEXT, end_date TEXT,
  archived INTEGER NOT NULL DEFAULT 0, next_task_number INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS project_members (
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, role TEXT NOT NULL DEFAULT 'member',
  PRIMARY KEY (project_id, user_id)
);
CREATE TABLE IF NOT EXISTS statuses (
  id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL, color TEXT DEFAULT '#64748b', category TEXT NOT NULL DEFAULT 'todo',
  position REAL NOT NULL DEFAULT 0, wip_limit INTEGER, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS fields (
  id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  key TEXT NOT NULL, label TEXT NOT NULL, type TEXT NOT NULL, options TEXT NOT NULL DEFAULT '[]',
  builtin INTEGER NOT NULL DEFAULT 0, system_key TEXT, is_required INTEGER NOT NULL DEFAULT 0,
  visible INTEGER NOT NULL DEFAULT 1, show_on_card INTEGER NOT NULL DEFAULT 0, width TEXT NOT NULL DEFAULT 'half',
  position REAL NOT NULL DEFAULT 0, default_value TEXT, description TEXT DEFAULT '', unit TEXT DEFAULT '',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE (project_id, key)
);
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  number INTEGER NOT NULL, key TEXT NOT NULL, title TEXT NOT NULL, description TEXT DEFAULT '',
  status_id INTEGER NOT NULL REFERENCES statuses(id), priority TEXT NOT NULL DEFAULT 'normal',
  assignee_id INTEGER REFERENCES users(id) ON DELETE SET NULL, reporter_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  start_date TEXT, due_date TEXT, planned_date TEXT, actual_date TEXT,
  assigned_at TEXT, completed_at TEXT, estimate_minutes INTEGER NOT NULL DEFAULT 0,
  spent_minutes INTEGER NOT NULL DEFAULT 0, tags TEXT NOT NULL DEFAULT '[]', type TEXT NOT NULL DEFAULT 'task',
  custom_json TEXT NOT NULL DEFAULT '{}', position REAL NOT NULL DEFAULT 0, parent_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
  archived INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE (project_id, number), UNIQUE (key)
);
CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(project_id);
CREATE INDEX IF NOT EXISTS idx_tasks_assignee ON tasks(assignee_id);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status_id);
CREATE TABLE IF NOT EXISTS task_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT, task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, field TEXT NOT NULL, old_value TEXT, new_value TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT, task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, body TEXT NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sprints (
  id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL, goal TEXT DEFAULT '', start_date TEXT, end_date TEXT, status TEXT NOT NULL DEFAULT 'planned',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS boards (
  id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL, swimlane TEXT NOT NULL DEFAULT 'none', filters TEXT NOT NULL DEFAULT '{}',
  card_fields TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS dashboards (
  id INTEGER PRIMARY KEY AUTOINCREMENT, owner_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL, shared INTEGER NOT NULL DEFAULT 0, widgets TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT, owner_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL, shared INTEGER NOT NULL DEFAULT 0, config TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  task_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL, title TEXT NOT NULL, body TEXT DEFAULT '',
  color TEXT NOT NULL DEFAULT '#fef3c7', pinned INTEGER NOT NULL DEFAULT 0, event_at TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notes_user ON notes(user_id);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL, description TEXT DEFAULT '', location TEXT DEFAULT '', start_at TEXT NOT NULL,
  end_at TEXT, all_day INTEGER NOT NULL DEFAULT 0, color TEXT NOT NULL DEFAULT '#6366f1',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_user ON events(user_id);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL, entity TEXT DEFAULT '', entity_id TEXT DEFAULT '', details TEXT DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS change_log (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, entity TEXT NOT NULL, entity_id INTEGER NOT NULL, op TEXT NOT NULL,
  user_id INTEGER, device_id TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS usb_cursors (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, device_id TEXT NOT NULL,
  cursor INTEGER NOT NULL DEFAULT 0, last_sync_at TEXT, PRIMARY KEY (user_id, device_id)
);
CREATE TABLE IF NOT EXISTS usb_external_ids (
  user_id INTEGER NOT NULL, device_id TEXT NOT NULL, client_id TEXT NOT NULL,
  entity TEXT NOT NULL, server_id INTEGER NOT NULL, created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, device_id, client_id, entity)
);
`;

// Версия схемы хранится в PRAGMA user_version. Выпущенные миграции не меняйте — добавляйте новые в конец.
const MIGRATIONS = [
  SCHEMA,
  `CREATE INDEX IF NOT EXISTS idx_history_task ON task_history(task_id);
   CREATE INDEX IF NOT EXISTS idx_history_created ON task_history(created_at);
   CREATE INDEX IF NOT EXISTS idx_comments_task ON comments(task_id);
   CREATE INDEX IF NOT EXISTS idx_sessions_impersonated ON sessions(impersonated_by);`,
  // Имена хранятся в самой записи: журнал должен читаться и после удаления пользователя.
  `ALTER TABLE audit_log ADD COLUMN user_name TEXT;
   ALTER TABLE audit_log ADD COLUMN acting_admin_id INTEGER;
   ALTER TABLE audit_log ADD COLUMN acting_admin_name TEXT;
   ALTER TABLE task_history ADD COLUMN acting_admin_id INTEGER;
   ALTER TABLE task_history ADD COLUMN acting_admin_name TEXT;
   UPDATE audit_log SET user_name=(SELECT display_name FROM users u WHERE u.id=audit_log.user_id);
   CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at);
   CREATE TABLE deleted_tasks (
     task_id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, key TEXT NOT NULL, title TEXT NOT NULL,
     data TEXT NOT NULL, deleted_at TEXT NOT NULL
   );
   CREATE INDEX idx_deleted_tasks_project ON deleted_tasks(project_id);`,
  // 1.3.0: группы, видимость, несколько исполнителей, личные данные, файлы, обратная связь.
  // tasks.assignee_id остаётся первым исполнителем: на него рассчитаны прежние телефоны и пакеты USB.
  `ALTER TABLE users ADD COLUMN middle_name TEXT NOT NULL DEFAULT '';
   ALTER TABLE users ADD COLUMN avatar TEXT NOT NULL DEFAULT '';
   ALTER TABLE users ADD COLUMN personal_viewer INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE projects ADD COLUMN avatar TEXT NOT NULL DEFAULT '';
   ALTER TABLE tasks ADD COLUMN visibility TEXT NOT NULL DEFAULT 'project';
   ALTER TABLE notes ADD COLUMN visibility TEXT NOT NULL DEFAULT 'private';
   CREATE TABLE user_groups (
     id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
     color TEXT NOT NULL DEFAULT '#6366f1', role TEXT NOT NULL DEFAULT 'member', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
   );
   CREATE TABLE group_members (
     group_id INTEGER NOT NULL REFERENCES user_groups(id) ON DELETE CASCADE,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY (group_id, user_id)
   );
   CREATE INDEX idx_group_members_user ON group_members(user_id);
   CREATE TABLE project_groups (
     project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
     group_id INTEGER NOT NULL REFERENCES user_groups(id) ON DELETE CASCADE, role TEXT, PRIMARY KEY (project_id, group_id)
   );
   CREATE VIEW project_roles AS SELECT project_id, user_id, MAX(CASE role WHEN 'manager' THEN 3 WHEN 'reader' THEN 1 ELSE 2 END) AS rank FROM (
     SELECT project_id, user_id, role FROM project_members
     UNION ALL SELECT pg.project_id, gm.user_id, COALESCE(pg.role, g.role) FROM project_groups pg
       JOIN user_groups g ON g.id=pg.group_id JOIN group_members gm ON gm.group_id=pg.group_id
   ) GROUP BY project_id, user_id;
   CREATE TABLE task_assignees (
     task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, position INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (task_id, user_id)
   );
   CREATE INDEX idx_task_assignees_user ON task_assignees(user_id);
   INSERT INTO task_assignees (task_id,user_id,position) SELECT id,assignee_id,0 FROM tasks WHERE assignee_id IS NOT NULL;
   CREATE TABLE task_viewers (
     task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
     user_id INTEGER REFERENCES users(id) ON DELETE CASCADE, group_id INTEGER REFERENCES user_groups(id) ON DELETE CASCADE
   );
   CREATE INDEX idx_task_viewers ON task_viewers(task_id);
   CREATE TABLE note_viewers (
     note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
     user_id INTEGER REFERENCES users(id) ON DELETE CASCADE, group_id INTEGER REFERENCES user_groups(id) ON DELETE CASCADE
   );
   CREATE INDEX idx_note_viewers ON note_viewers(note_id);
   CREATE TABLE user_personal (
     user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, data TEXT NOT NULL, updated_at TEXT NOT NULL
   );
   CREATE TABLE personal_access (
     owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     viewer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY (owner_id, viewer_id)
   );
   CREATE TABLE attachments (
     id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
     task_id INTEGER REFERENCES tasks(id) ON DELETE CASCADE, user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
     name TEXT NOT NULL, mime TEXT NOT NULL DEFAULT '', size INTEGER NOT NULL, created_at TEXT NOT NULL
   );
   CREATE INDEX idx_attachments_project ON attachments(project_id);
   CREATE INDEX idx_attachments_task ON attachments(task_id);
   CREATE TABLE attachment_data (attachment_id INTEGER PRIMARY KEY REFERENCES attachments(id) ON DELETE CASCADE, data BLOB NOT NULL);
   CREATE TABLE feedback (
     id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, user_name TEXT NOT NULL,
     kind TEXT NOT NULL, priority TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '',
     status TEXT NOT NULL DEFAULT 'open', created_at TEXT NOT NULL, updated_at TEXT NOT NULL, completed_at TEXT
   );
   CREATE TABLE feedback_comments (
     id INTEGER PRIMARY KEY AUTOINCREMENT, feedback_id INTEGER NOT NULL REFERENCES feedback(id) ON DELETE CASCADE,
     user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, user_name TEXT NOT NULL, body TEXT NOT NULL, created_at TEXT NOT NULL
   );
   CREATE INDEX idx_feedback_comments ON feedback_comments(feedback_id);`,
  // 1.4.0: имя и фамилия, связи задач. depends: задача from_id ждёт задачу to_id.
  // Прежнее отображаемое имя по полям не раскладываем: порядок имени и фамилии в нём неизвестен.
  `ALTER TABLE users ADD COLUMN first_name TEXT NOT NULL DEFAULT '';
   ALTER TABLE users ADD COLUMN last_name TEXT NOT NULL DEFAULT '';
   CREATE TABLE task_links (
     kind TEXT NOT NULL CHECK (kind IN ('relates','depends')),
     from_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
     to_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE, created_at TEXT NOT NULL, PRIMARY KEY (kind, from_id, to_id)
   );
   CREATE INDEX idx_task_links_to ON task_links(to_id);
   CREATE INDEX idx_tasks_parent ON tasks(parent_id);`,
  // 1.5.0: контроль задач, статус проверки, уведомления, привязка входа администратора к сеансу Windows, новые поля личных данных.
  // Администраторы входят заново: у прежних входов сеанс Windows неизвестен.
  `CREATE TABLE task_controllers (
     task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, position INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (task_id, user_id)
   );
   CREATE INDEX idx_task_controllers_user ON task_controllers(user_id);
   INSERT INTO task_controllers (task_id,user_id,position) SELECT t.id,p.lead_id,0 FROM tasks t JOIN projects p ON p.id=t.project_id WHERE p.lead_id IS NOT NULL;
   ALTER TABLE statuses ADD COLUMN review INTEGER NOT NULL DEFAULT 0;
   UPDATE statuses SET review=1 WHERE id IN (SELECT MIN(id) FROM statuses WHERE category<>'done' AND name LIKE '%роверк%' GROUP BY project_id);
   CREATE TABLE notifications (
     id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind TEXT NOT NULL,
     task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE, actor_name TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, read_at TEXT
   );
   CREATE INDEX idx_notifications_user ON notifications(user_id, id);
   CREATE INDEX idx_notifications_task ON notifications(task_id);
   ALTER TABLE sessions ADD COLUMN desk TEXT;
   DELETE FROM sessions WHERE impersonated_by IS NOT NULL OR user_id IN (SELECT id FROM users WHERE role='admin');
   UPDATE user_personal SET data=json_remove(json_set(data,
     '$.passport', trim(COALESCE(json_extract(data,'$.passport_series'),'') || ' ' || COALESCE(json_extract(data,'$.passport_number'),'')),
     '$.clearance', trim(COALESCE(json_extract(data,'$.clearance_number'),'') || COALESCE(' от ' || strftime('%d.%m.%Y', NULLIF(json_extract(data,'$.clearance_date'),'')),''))),
     '$.passport_series','$.passport_number','$.clearance_number','$.clearance_date') WHERE json_valid(data);`,
  // 1.6.0: обсуждения, табель, картинки в комментариях, уведомления не только о задачах, проекты сотрудников.
  `CREATE TABLE topics (
     id INTEGER PRIMARY KEY AUTOINCREMENT, author_id INTEGER REFERENCES users(id) ON DELETE SET NULL, author_name TEXT NOT NULL DEFAULT '',
     title TEXT NOT NULL, goal TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', due_date TEXT, due_kept TEXT, due_notified TEXT,
     closed_at TEXT, closed_name TEXT NOT NULL DEFAULT '', final_comment TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
   );
   CREATE TABLE topic_members (
     topic_id INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY (topic_id, user_id)
   );
   CREATE INDEX idx_topic_members_user ON topic_members(user_id);
   CREATE TABLE topic_posts (
     id INTEGER PRIMARY KEY AUTOINCREMENT, topic_id INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE, user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
     user_name TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '', poll TEXT, created_at TEXT NOT NULL
   );
   CREATE INDEX idx_topic_posts_topic ON topic_posts(topic_id, id);
   CREATE TABLE topic_images (
     id INTEGER PRIMARY KEY AUTOINCREMENT, post_id INTEGER NOT NULL REFERENCES topic_posts(id) ON DELETE CASCADE,
     name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, data BLOB NOT NULL
   );
   CREATE INDEX idx_topic_images_post ON topic_images(post_id);
   CREATE TABLE topic_reactions (
     post_id INTEGER NOT NULL REFERENCES topic_posts(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, emoji TEXT NOT NULL, PRIMARY KEY (post_id, user_id, emoji)
   );
   CREATE TABLE topic_votes (
     post_id INTEGER NOT NULL REFERENCES topic_posts(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, choice INTEGER NOT NULL, PRIMARY KEY (post_id, user_id, choice)
   );
   CREATE TABLE timesheet_editors (user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE);
   CREATE TABLE timesheet_statuses (
     id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, short TEXT NOT NULL, color TEXT NOT NULL, counts INTEGER NOT NULL DEFAULT 1, position INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0
   );
   INSERT INTO timesheet_statuses (name,short,color,counts,position) VALUES
     ('Явка','Я','#16a34a',1,0),('Прогул','П','#dc2626',0,1),('Болен','Б','#d97706',0,2),('Командировка','К','#2563eb',1,3),('Дистанционная работа','Д','#7c3aed',1,4);
   CREATE TABLE timesheet_entries (
     id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, date TEXT NOT NULL,
     status_id INTEGER NOT NULL REFERENCES timesheet_statuses(id), minutes INTEGER NOT NULL DEFAULT 0, comment TEXT NOT NULL DEFAULT '',
     created_name TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_name TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL, UNIQUE (user_id, date)
   );
   CREATE INDEX idx_timesheet_date ON timesheet_entries(date);
   ALTER TABLE attachments ADD COLUMN comment_id INTEGER REFERENCES comments(id) ON DELETE CASCADE;
   CREATE INDEX idx_attachments_comment ON attachments(comment_id);
   ALTER TABLE projects ADD COLUMN owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL;
   CREATE TABLE notifications_new (
     id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind TEXT NOT NULL,
     task_id INTEGER REFERENCES tasks(id) ON DELETE CASCADE, topic_id INTEGER REFERENCES topics(id) ON DELETE CASCADE, feedback_id INTEGER REFERENCES feedback(id) ON DELETE CASCADE,
     actor_name TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, read_at TEXT
   );
   INSERT INTO notifications_new (id,user_id,kind,task_id,actor_name,created_at,read_at) SELECT id,user_id,kind,task_id,actor_name,created_at,read_at FROM notifications;
   DROP TABLE notifications;
   ALTER TABLE notifications_new RENAME TO notifications;
   CREATE INDEX idx_notifications_user ON notifications(user_id, id);
   CREATE INDEX idx_notifications_task ON notifications(task_id);`,
  // 1.7.0: двухфакторная защита, личные настройки, отметка о показе на диаграмме Ганта, журнал и итоги табеля.
  `ALTER TABLE users ADD COLUMN totp_enabled INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE users ADD COLUMN totp_secret BLOB;
   ALTER TABLE users ADD COLUMN totp_last_step INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE users ADD COLUMN prefs TEXT NOT NULL DEFAULT '{}';
   CREATE TABLE recovery_codes (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, hash TEXT NOT NULL, PRIMARY KEY (user_id, hash));
   ALTER TABLE tasks ADD COLUMN show_gantt INTEGER NOT NULL DEFAULT 1;
   ALTER TABLE timesheet_statuses ADD COLUMN total INTEGER NOT NULL DEFAULT 0;
   CREATE TABLE timesheet_log (
     id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL, actor_name TEXT NOT NULL DEFAULT '', admin_name TEXT NOT NULL DEFAULT '', action TEXT NOT NULL,
     user_id INTEGER, user_name TEXT NOT NULL DEFAULT '', date_from TEXT, date_to TEXT, details TEXT NOT NULL DEFAULT ''
   );
   CREATE INDEX idx_timesheet_log_dates ON timesheet_log(date_from, date_to);
   INSERT INTO timesheet_log (created_at,actor_name,admin_name,action,details)
     SELECT created_at, COALESCE(user_name,''), COALESCE(acting_admin_name,''), replace(action,'timesheet_',''), COALESCE(details,'') FROM audit_log WHERE entity='timesheet' ORDER BY id;`,
  // 1.8.0: отпуска в табеле и просмотр табеля без права правки.
  `ALTER TABLE timesheet_editors ADD COLUMN can_edit INTEGER NOT NULL DEFAULT 1;
   ALTER TABLE timesheet_statuses ADD COLUMN vacation INTEGER NOT NULL DEFAULT 0;
   UPDATE timesheet_statuses SET vacation=1 WHERE archived=0 AND name LIKE '%тпуск%'
     AND name NOT LIKE '%без %' AND name NOT LIKE '%свой%' AND name NOT LIKE '%уход%' AND name NOT LIKE '%екрет%' AND name NOT LIKE '%чебн%';
   INSERT INTO timesheet_statuses (name,short,color,counts,position,vacation)
     SELECT 'Отпуск', CASE WHEN EXISTS (SELECT 1 FROM timesheet_statuses WHERE short IN ('О','о') AND archived=0) THEN 'Отп' ELSE 'О' END, '#0891b2', 0, (SELECT COALESCE(MAX(position),0)+1 FROM timesheet_statuses), 1
     WHERE NOT EXISTS (SELECT 1 FROM timesheet_statuses WHERE vacation=1);`,
];
export const SCHEMA_VERSION = MIGRATIONS.length;

export class DB {
  constructor(file) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    this.file = file;
    this.d = new DatabaseSync(file);
    this.bootId = crypto.randomBytes(6).toString('hex');
    try {
      this.d.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
      this.migrate();
      // Встроенный LIKE не различает регистр только для латиницы.
      this.d.function('lower_u', { deterministic: true }, (s) => String(s ?? '').toLowerCase());
      this.run('INSERT OR IGNORE INTO meta (key,value) VALUES (?,?)', 'instance_id', crypto.randomUUID());
    } catch (e) { this.close(); throw e; }
  }
  migrate() {
    const current = this.get('PRAGMA user_version').user_version;
    if (current > SCHEMA_VERSION) throw new Error(`База создана более новой версией «Орбиты» (схема ${current}, поддерживается ${SCHEMA_VERSION}). Обновите приложение.`);
    if (current === SCHEMA_VERSION) return;
    if (this.get("SELECT 1 AS x FROM sqlite_master WHERE type='table' AND name='users'")) {
      const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*$/, '');
      const backup = `${this.file}.schema${current}-${stamp}.bak`;
      this.run('VACUUM INTO ?', backup);
      this.migratedFrom = { schema: current, backup };
    }
    for (let v = current; v < SCHEMA_VERSION; v++) {
      this.tx(() => { this.d.exec(MIGRATIONS[v]); this.d.exec(`PRAGMA user_version = ${v + 1}`); });
    }
  }
  /** Меняется при любой записи в базу через этот процесс; клиент сравнивает его при опросе. */
  dataVersion() { return `${this.bootId}-${this.get('SELECT total_changes() AS n').n}`; }
  exec(sql) { return this.d.exec(sql); }
  get(sql, ...params) { return this.d.prepare(sql).get(...norm(params)); }
  all(sql, ...params) { return this.d.prepare(sql).all(...norm(params)); }
  run(sql, ...params) {
    const r = this.d.prepare(sql).run(...norm(params));
    return { changes: Number(r.changes), id: Number(r.lastInsertRowid) };
  }
  tx(fn) {
    this.d.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.d.exec('COMMIT');
      return result;
    } catch (e) {
      try { this.d.exec('ROLLBACK'); } catch { /* ignore */ }
      throw e;
    }
  }
  close() { try { this.d.close(); } catch { /* ignore */ } }
}

export function seedDefaultFields(db, projectId, ts) {
  for (const [key, label, type, options, req, visible, card, builtin, width, pos] of FIELD_SEEDS) {
    let unit = '';
    if (key === 'estimate_minutes' || key === 'spent_minutes') unit = 'hours';
    db.run(`INSERT INTO fields (project_id,key,label,type,options,builtin,system_key,is_required,visible,show_on_card,width,position,unit,created_at,updated_at)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      projectId, key, label, type, JSON.stringify(options), 1, key,
      requiredBuiltin(key) ? 1 : 0, visible, card, width, pos, unit, ts, ts);
  }
}

function requiredBuiltin(key) { return ['title', 'status', 'priority'].includes(key); }

export function createProjectScaffold(db, { departmentId, key, name, description = '', color = '#6366f1', leadId = null, startDate = null, endDate = null, creatorId = null }, ts) {
  const p = db.run(`INSERT INTO projects (department_id,key,name,description,color,lead_id,start_date,end_date,created_at,updated_at)
                    VALUES (?,?,?,?,?,?,?,?,?,?)`, departmentId, key, name, description, color, leadId, startDate, endDate, ts, ts);
  const projectId = p.id;
  let pos = 0;
  for (const s of DEFAULT_STATUSES) {
    db.run(`INSERT INTO statuses (project_id,name,color,category,position,wip_limit,review,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)`,
      projectId, s.name, s.color, s.category, pos, s.wip_limit, s.review ? 1 : 0, ts, ts);
    pos += 1;
  }
  seedDefaultFields(db, projectId, ts);
  db.run(`INSERT INTO boards (project_id,name,swimlane,filters,card_fields,created_at,updated_at) VALUES (?,?,?,?,?,?,?)`,
    projectId, 'Основная доска', 'none', '{}', '[]', ts, ts);
  if (creatorId) db.run('INSERT OR IGNORE INTO project_members (project_id,user_id,role) VALUES (?,?,?)', projectId, creatorId, 'manager');
  if (leadId) db.run('INSERT OR IGNORE INTO project_members (project_id,user_id,role) VALUES (?,?,?)', projectId, leadId, 'manager');
  return projectId;
}

/** Администратор, который выполняет текущий запрос от имени другого пользователя: { adminId }. */
export const actorContext = new AsyncLocalStorage();
export function actingAdmin(db) {
  const id = actorContext.getStore()?.adminId;
  return id ? [id, db.get('SELECT display_name FROM users WHERE id=?', id)?.display_name || `#${id}`] : [null, null];
}

export function audit(db, userId, action, entity = '', entityId = '', details = '', ts = new Date().toISOString()) {
  const userName = userId ? db.get('SELECT display_name FROM users WHERE id=?', userId)?.display_name : null;
  db.run('INSERT INTO audit_log (user_id,user_name,acting_admin_id,acting_admin_name,action,entity,entity_id,details,created_at) VALUES (?,?,?,?,?,?,?,?,?)',
    userId, userName ?? null, ...actingAdmin(db), action, entity, String(entityId ?? ''), typeof details === 'string' ? details : JSON.stringify(details), ts);
}

export function recordHistory(db, taskId, userId, changes, ts) {
  const text = (v) => (v == null ? null : typeof v === 'string' ? v : JSON.stringify(v));
  const acting = actingAdmin(db);
  for (const [field, { oldValue, newValue }] of Object.entries(changes)) {
    db.run('INSERT INTO task_history (task_id,user_id,acting_admin_id,acting_admin_name,field,old_value,new_value,created_at) VALUES (?,?,?,?,?,?,?,?)',
      taskId, userId, ...acting, field, text(oldValue), text(newValue), ts);
  }
}

/** Сохраняет историю задач перед удалением: сама она исчезает вместе с задачей. Названия статусов и имена записываются текстом. */
export function archiveTasks(db, tasks, ts) {
  const users = new Map(db.all('SELECT id,display_name FROM users').map(u => [String(u.id), u.display_name]));
  const statuses = new Map(db.all('SELECT id,name FROM statuses').map(s => [String(s.id), s.name]));
  const names = (v) => parseJson(v, []).map(id => users.get(String(id)) ?? `#${id}`).join(', ');
  const linkNames = { relates: 'связана с', depends_on: 'зависит от', required_for: 'обязательна для', parent_of: 'родитель для', subtask_of: 'подзадача для' };
  const taskKey = (id) => db.get('SELECT key FROM tasks WHERE id=?', id)?.key ?? `#${id}`;
  const link = (v) => { const x = parseJson(v, {}); return `${linkNames[x.type] ?? x.type} ${taskKey(x.task_id)}`; };
  const readable = (field, v) => (v == null ? null : field === 'link' ? link(v) : field === 'parent_id' ? taskKey(v) : field === 'assignee_ids' ? names(v) : field === 'status_id' ? statuses.get(v) ?? v : field === 'assignee_id' ? users.get(v) ?? v : v);
  for (const t of tasks) {
    const history = db.all('SELECT * FROM task_history WHERE task_id=? ORDER BY created_at DESC, id DESC', t.id).map(h => ({
      field: h.field, old_value: readable(h.field, h.old_value), new_value: readable(h.field, h.new_value), created_at: h.created_at,
      user_name: users.get(String(h.user_id)) ?? null, acting_admin_name: h.acting_admin_name,
    }));
    db.run('INSERT OR REPLACE INTO deleted_tasks (task_id,project_id,key,title,data,deleted_at) VALUES (?,?,?,?,?,?)',
      t.id, t.project_id, t.key, t.title, JSON.stringify({ history }), ts);
  }
}

/** Удаляет записи журнала старше заданного администратором срока. 0 — хранить всё. */
export function pruneAudit(db, now = Date.now()) {
  const days = Number(getMeta(db, 'audit_retention_days', '0'));
  if (!(days > 0)) return 0;
  const cutoff = new Date(now - days * 86400000).toISOString();
  return db.tx(() => {
    db.run('DELETE FROM deleted_tasks WHERE deleted_at<?', cutoff);
    return db.run('DELETE FROM audit_log WHERE created_at<?', cutoff).changes;
  });
}

export function logChange(db, entity, entityId, op, userId, deviceId = null, ts = new Date().toISOString()) {
  db.run('INSERT INTO change_log (entity,entity_id,op,user_id,device_id,created_at) VALUES (?,?,?,?,?,?)',
    entity, entityId, op, userId, deviceId, ts);
}

export function getMeta(db, key, fallback = null) {
  const row = db.get('SELECT value FROM meta WHERE key=?', key);
  return row ? row.value : fallback;
}

export function setMeta(db, key, value) {
  db.run('INSERT INTO meta (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, String(value));
}
