#!/usr/bin/env node
// Populates a separate demonstration database. Never use --reset on a production data folder.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../server.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const argDirIdx = process.argv.indexOf('--data-dir');
const dataDir = path.resolve(argDirIdx >= 0 ? process.argv[argDirIdx + 1] : path.join(root, 'data-demo'));
if (process.argv.includes('--reset')) {
  if (!dataDir.startsWith(root + path.sep)) { console.error('--reset разрешён только для папки внутри каталога Орбиты'); process.exit(1); }
  fs.rmSync(dataDir, { recursive: true, force: true });
}
if (fs.existsSync(path.join(dataDir, 'orbita.db')) && fs.statSync(path.join(dataDir, 'orbita.db')).size > 0) {
  console.error('Папка данных уже содержит базу. Запустите с --reset, чтобы пересоздать демо-базу.'); process.exit(1);
}
const srv = await startServer({ port: 0, host: '127.0.0.1', dataDir });
const call = async (token, method, p, body) => {
  const r = await fetch(srv.localUrl + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${method} ${p}: ${data.error || r.status}`);
  return data;
};
const day = offset => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + offset); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const stamp = offset => { const d = new Date(); d.setDate(d.getDate() + offset); return d.toISOString(); };

try {
  const setup = await call(null, 'POST', '/api/setup', { username: 'admin', display_name: 'Алексей Администратор', password: 'admin12345', device: 'seed' });
  let admin = setup.token;
  const userIds = {};
  const accounts = [
    ['admin', 'Алексей Администратор', 'admin', '#5b5bd6', 'admin12345', 'Директор по развитию'],
    ['anna', 'Анна Смирнова', 'manager', '#7c3aed', 'demo12345', 'Руководитель проектов'],
    ['ivan', 'Иван Петров', 'member', '#2563eb', 'demo12345', 'Ведущий разработчик'],
    ['mikhail', 'Михаил Орлов', 'member', '#0d9488', 'demo12345', 'Системный аналитик'],
    ['elena', 'Елена Волкова', 'member', '#db2777', 'demo12345', 'Маркетолог'],
  ];
  userIds.admin = setup.state.me.id;
  for (let i = 1; i < accounts.length; i++) {
    const [username, display_name, role, color, , email] = accounts[i];
    userIds[username] = (await call(admin, 'POST', '/api/users', { username, first_name: display_name.split(' ')[0], last_name: display_name.split(' ').slice(1).join(' '), email: `${username}@orbita.local`, password: 'demo12345', role, color })).id;
  }
  const tokens = {}; tokens.admin = admin;
  for (const username of ['anna', 'ivan', 'mikhail', 'elena']) tokens[username] = (await call(null, 'POST', '/api/auth/login', { username, password: 'demo12345', device: 'seed' })).token;

  let state = await call(admin, 'GET', '/api/state');
  const firstDept = state.departments[0]; const firstProject = state.projects[0];
  await call(admin, 'PATCH', `/api/departments/${firstDept.id}`, { name: 'Отдел разработки', description: 'Проектирование, разработка и сопровождение цифровых продуктов', color: '#5b5bd6' });
  await call(admin, 'PATCH', `/api/projects/${firstProject.id}`, { name: 'Разработка портала', description: 'Единый личный кабинет сотрудника и внутренние сервисы. Релиз первого этапа — в следующем квартале.', color: '#5b5bd6', lead_id: userIds.anna, start_date: day(-18), end_date: day(38) });
  const deptSales = (await call(admin, 'POST', '/api/departments', { name: 'Отдел продаж и клиентов', description: 'Продажи, внедрение и сопровождение клиентов', color: '#0d9488' })).id;
  const deptMkt = (await call(admin, 'POST', '/api/departments', { name: 'Отдел маркетинга', description: 'Продвижение, контент и аналитика', color: '#db2777' })).id;
  for (const uid of Object.values(userIds)) { for (const did of [deptSales, deptMkt]) await call(admin, 'POST', `/api/departments/${did}/members`, { user_id: uid }); }
  await call(admin, 'DELETE', `/api/departments/${deptSales}/members/${userIds.admin}`).catch(() => {});
  const crm = (await call(admin, 'POST', '/api/projects', { department_id: deptSales, key: 'CRM', name: 'Внедрение CRM', description: 'Перевод отдела продаж на единую CRM-систему: миграция данных, обучение и запуск.', lead_id: userIds.anna, color: '#0d9488', start_date: day(-7), end_date: day(48) })).id;
  const mkt = (await call(admin, 'POST', '/api/projects', { department_id: deptMkt, key: 'MKT', name: 'Запуск продукта Q1', description: 'Комплексная кампания запуска: исследование, контент, каналы, презентация и аналитика.', lead_id: userIds.elena, color: '#db2777', start_date: day(-4), end_date: day(30) })).id;
  const projects = [firstProject.id, crm, mkt];
  await call(admin, 'POST', `/api/projects/${firstProject.id}/members`, { user_id: userIds.ivan, role: 'member' });
  await call(admin, 'POST', `/api/projects/${firstProject.id}/members`, { user_id: userIds.mikhail, role: 'manager' });
  await call(admin, 'POST', `/api/projects/${firstProject.id}/members`, { user_id: userIds.elena, role: 'member' });
  for (const [pid, users] of [[crm, ['anna', 'ivan', 'mikhail', 'elena']], [mkt, ['elena', 'anna', 'mikhail']]]) for (const un of users) await call(admin, 'POST', `/api/projects/${pid}/members`, { user_id: userIds[un], role: un === 'anna' && pid === crm ? 'manager' : 'member' }).catch(() => {});

  state = await call(admin, 'GET', '/api/state');
  const statusesOf = pid => state.statuses.filter(s => s.project_id === pid).sort((a, b) => a.position - b.position);
  const todo = pid => statusesOf(pid).find(s => s.category === 'todo'); const work = pid => statusesOf(pid).find(s => s.category === 'in_progress' && s.name === 'В работе'); const review = pid => statusesOf(pid).find(s => s.category === 'in_progress' && s.name === 'На проверке'); const done = pid => statusesOf(pid).find(s => s.category === 'done');
  const custom = {};
  const sel = (value, color) => ({ value, label: value, color });
  custom[firstProject.id] = (await call(admin, 'POST', '/api/fields', { project_id: firstProject.id, label: 'Компонент', type: 'select', options: [sel('Frontend', '#2563eb'), sel('Backend', '#0d9488'), sel('Инфраструктура', '#d97706'), sel('Дизайн', '#db2777')], is_required: false, show_on_card: true })).key;
  custom[crm] = (await call(admin, 'POST', '/api/fields', { project_id: crm, label: 'Клиент', type: 'text', is_required: true, show_on_card: true, description: 'Название подразделения или компании' })).key;
  custom[mkt] = (await call(admin, 'POST', '/api/fields', { project_id: mkt, label: 'Канал продвижения', type: 'select', options: [sel('Email', '#2563eb'), sel('Соцсети', '#db2777'), sel('Партнёры', '#0d9488'), sel('Офлайн', '#d97706')], show_on_card: true })).key;
  // Board customisation
  const b1 = state.boards.find(b => b.project_id === firstProject.id);
  await call(admin, 'PATCH', `/api/boards/${b1.id}`, { name: 'Рабочая доска', swimlane: 'assignee', card_fields: [custom[firstProject.id]], filters: {} });
  await call(admin, 'POST', '/api/boards', { project_id: firstProject.id, name: 'Спринт 24 · приоритеты', swimlane: 'priority', filters: {}, card_fields: [] });

  const tasks = [
    // [project, title, description, assignee, priority, statusFn, startOffset, dueOffset, estimateHours, spentHours, type, tags, customValue, doneOffset]
    [0, 'Спроектировать архитектуру личного кабинета', 'Определить сервисы, контракты API и схему хранения данных. Подготовить схему для обсуждения с командой.\n\nКритерии готовности: диаграмма компонентов, реестр рисков, оценка по этапам.', 'ivan', 'high', work, -12, 3, 24, 14, 'feature', ['архитектура', 'портал'], 'Backend'],
    [0, 'Свёрстать главную страницу портала', 'Адаптивная вёрстка по утверждённому макету: десктоп, планшет, мобильный. Светлая тема.', 'ivan', 'normal', review, -7, -1, 16, 15, 'feature', ['frontend', 'ui'], 'Frontend'],
    [0, 'Настроить роли и права доступа', 'Разграничение прав по подразделениям и проектам. Проверить сценарии рядового сотрудника, руководителя и администратора.', 'mikhail', 'critical', work, -5, 1, 20, 9, 'task', ['безопасность'], 'Backend'],
    [0, 'Подготовить тестовый стенд', 'Развернуть изолированный стенд в локальной сети, наполнить тестовыми данными.', 'mikhail', 'normal', todo, 2, 8, 12, 0, 'task', ['инфраструктура'], 'Инфраструктура'],
    [0, 'Обновить дизайн-систему', 'Собрать актуальные токены цветов и типографики, привести компоненты к единому виду.', 'elena', 'low', todo, 4, 14, 10, 0, 'task', ['дизайн'], 'Дизайн'],
    [0, 'Провести демо для заказчика', 'Показать прототип, собрать обратную связь и зафиксировать следующие шаги.', 'anna', 'high', todo, 9, 10, 4, 0, 'task', ['встреча'], 'Дизайн'],
    [0, 'Настроить резервное копирование', 'Автоматический снимок базы и проверка восстановления на отдельном стенде.', 'mikhail', 'high', done, -15, -8, 8, 7, 'task', ['инфраструктура', 'важно'], 'Инфраструктура', -8],
    [0, 'Согласовать макет личного кабинета', 'Финальные правки после встречи с руководителями подразделений.', 'elena', 'normal', done, -14, -6, 6, 5, 'task', ['дизайн'], 'Дизайн', -5],
    [0, 'Исправить отображение меню на планшетах', 'На ширине 768–1024 px пункты меню переносились на две строки и перекрывали контент.', 'ivan', 'normal', done, -9, -4, 4, 3, 'bug', ['frontend'], 'Frontend', -4],
    [1, 'Перенести базу клиентов из старой системы', 'Очистить дубли, сопоставить поля, загрузить в тестовый контур и сверить контрольные суммы.', 'mikhail', 'critical', work, -6, 2, 30, 21, 'task', ['миграция'], 'Розница «Север»'],
    [1, 'Обучить менеджеров работе в CRM', 'Два практических занятия по 90 минут. Подготовить краткую памятку и запись.', 'anna', 'high', todo, 5, 11, 8, 0, 'task', ['обучение'], 'Оптовая компания «Вектор»'],
    [1, 'Настроить воронку продаж', 'Этапы сделки, обязательные поля, автоматические напоминания и задачи.', 'ivan', 'high', work, -3, 6, 18, 7, 'feature', ['продажи'], 'Розница «Север»'],
    [1, 'Согласовать шаблон коммерческого предложения', 'Юридические формулировки и фирменный стиль. Финальная версия — PDF и DOCX.', 'elena', 'normal', review, -4, 0, 5, 4, 'task', ['документы'], 'Оптовая компания «Вектор»'],
    [1, 'Запустить пилотный отдел', 'Перевести первый отдел на CRM, назначить ответственного и собирать обратную связь ежедневно.', 'anna', 'critical', todo, 12, 25, 16, 0, 'epic', ['запуск'], 'Все клиенты'],
    [1, 'Настроить интеграцию с почтой', 'Входящие письма должны автоматически создавать карточку клиента и сделку.', 'ivan', 'normal', done, -12, -3, 12, 10, 'feature', ['интеграция'], 'Все клиенты', -2],
    [1, 'Собрать требования к отчётам', 'Интервью с руководителями продаж, список метрик и разрезов.', 'mikhail', 'normal', done, -10, -5, 6, 6, 'task', ['аналитика'], 'Все клиенты', -5],
    [2, 'Провести исследование целевой аудитории', 'Онлайн-опрос и 6 глубинных интервью. Сегментировать аудиторию по потребностям.', 'elena', 'high', work, -4, 4, 20, 11, 'task', ['исследование'], 'Соцсети'],
    [2, 'Разработать контент-план на квартал', 'Темы публикаций, форматы, ответственные и календарь выхода материалов.', 'elena', 'normal', todo, 1, 7, 8, 0, 'task', ['контент'], 'Соцсети'],
    [2, 'Подготовить серию писем для клиентов', 'Прогрев перед запуском: три письма с полезными материалами и приглашением на вебинар.', 'elena', 'normal', review, -2, 2, 10, 8, 'task', ['email'], 'Email'],
    [2, 'Согласовать бюджет кампании', 'Защитить смету перед руководством с учётом трёх сценариев.', 'anna', 'critical', todo, 3, 5, 4, 0, 'task', ['бюджет'], 'Партнёры'],
    [2, 'Запустить лендинг продукта', 'Собрать страницу на конструкторе, подключить форму заявки и аналитику.', 'mikhail', 'high', todo, 6, 15, 18, 0, 'feature', ['запуск', 'digital'], 'Офлайн'],
    [2, 'Подготовить пресс-релиз', 'Финальный текст согласовать с руководителем и партнёрами.', 'elena', 'normal', done, -8, -1, 5, 4, 'task', ['pr'], 'Партнёры', -1],
  ];
  const created = [];
  for (const row of tasks) {
    const [pi, title, description, assignee, priority, statusFn, startOff, dueOff, estHours, spentHours, type, tags, customValue, doneOff] = row;
    const pid = projects[pi]; const status = statusFn(pid);
    const fields = state.fields.filter(f => f.project_id === pid && !f.builtin && f.key === custom[pid]);
    const optValues = fields[0] ? fields[0].options.map(o => o.value) : [];
    const customPayload = custom[pid] ? { [custom[pid]]: customValue && (fields[0]?.type !== 'select' || optValues.includes(customValue)) ? customValue : (fields[0]?.type === 'select' ? optValues[0] : '—') } : {};
    const body = { project_id: pid, title, description, status_id: status.id, priority, type, assignee_id: userIds[assignee], start_date: day(startOff), due_date: day(dueOff), estimate_minutes: estHours * 60, spent_minutes: spentHours * 60, tags, custom: customPayload };
    const r = await call(admin, 'POST', '/api/tasks', body);
    created.push({ id: r.id, doneOff, startOff, dueOff });
  }
  // Backdate completion for a realistic automatically calculated duration and actual completion dates.
  for (const c of created) {
    if (c.doneOff !== undefined) {
      const doneAt = stamp(c.doneOff); const assignedAt = stamp(Math.min(c.startOff, c.doneOff - 1));
      srv.db.run('UPDATE tasks SET assigned_at=?, completed_at=?, actual_date=?, updated_at=? WHERE id=?', assignedAt, doneAt, day(c.doneOff), doneAt, c.id);
    } else {
      const t = srv.db.get('SELECT assignee_id FROM tasks WHERE id=?', c.id); if (t.assignee_id) srv.db.run('UPDATE tasks SET assigned_at=? WHERE id=?', stamp(c.startOff), c.id);
    }
  }
  await call(admin, 'POST', `/api/tasks/${created[0].id}/comments`, { body: 'Схему обсудили на планёрке. Добавьте, пожалуйста, раздел про резервное копирование и восстановление.' });
  await call(tokens.ivan, 'POST', `/api/tasks/${created[0].id}/comments`, { body: 'Принято, дополню схему до конца дня и приложу оценку по этапам.' });
  await call(tokens.mikhail, 'POST', `/api/tasks/${created[2].id}/comments`, { body: 'Проверил матрицу ролей: не хватает сценария для внешнего подрядчика. Вынесу в отдельную задачу.' });

  // Dashboards
  await call(admin, 'POST', '/api/dashboards', { name: 'Панель руководителя', shared: true, widgets: [
    { id: 'w-kpi', type: 'kpi', title: 'Ключевые показатели', span: 12, config: {} },
    { id: 'w-work', type: 'workload_chart', title: 'Загрузка команды', span: 7, config: {} },
    { id: 'w-progress', type: 'project_progress', title: 'Прогресс проектов', span: 5, config: {} },
    { id: 'w-deadlines', type: 'deadlines', title: 'Ближайшие сроки', span: 7, config: { limit: 6 } },
    { id: 'w-activity', type: 'activity', title: 'Лента событий', span: 5, config: { limit: 7 } },
  ] });
  await call(tokens.ivan, 'POST', '/api/dashboards', { name: 'Мой рабочий день', widgets: [
    { id: 'w-kpi', type: 'kpi', title: 'Мои показатели', span: 12, config: {} },
    { id: 'w-my', type: 'my_tasks', title: 'Мои задачи', span: 7, config: { limit: 8, project_id: firstProject.id } },
    { id: 'w-status', type: 'status_chart', title: 'Статусы портала', span: 5, config: { project_id: firstProject.id } },
    { id: 'w-time', type: 'time_summary', title: 'Учёт времени', span: 6, config: {} },
    { id: 'w-priority', type: 'priority_chart', title: 'Приоритеты', span: 6, config: {} },
  ] });

  // Reports
  const reportConfigs = [
    ['Загрузка команды по затраченному времени', { project_id: null, group_by: 'assignee', metric: 'spent', chart: 'bar', filters: { assignee_id: null, priority: null, date_from: null, date_to: null } }],
    ['Распределение задач по статусам', { project_id: null, group_by: 'status', metric: 'count', chart: 'doughnut', filters: { assignee_id: null, priority: null, date_from: null, date_to: null } }],
    ['Статусы проекта «Портал»', { project_id: firstProject.id, group_by: 'status', metric: 'count', chart: 'table', filters: { assignee_id: null, priority: null, date_from: null, date_to: null } }],
    ['Задачи по приоритетам', { project_id: null, group_by: 'priority', metric: 'count', chart: 'doughnut', filters: { assignee_id: null, priority: null, date_from: null, date_to: null } }],
  ];
  for (const [name, config] of reportConfigs) await call(admin, 'POST', '/api/reports', { name, config, shared: true });

  // Notes
  await call(tokens.anna, 'POST', '/api/notes', { title: 'Итоги планёрки 21 декабря', body: 'Договорились завершить архитектуру личного кабинета до конца недели.\nИван подготовит оценку по этапам, Михаил — матрицу ролей.\nСледующая демонстрация заказчику — через две недели.', color: '#fff7d6', pinned: true, event_at: day(0) });
  await call(tokens.anna, 'POST', '/api/notes', { title: 'Вопросы к поставщику CRM', body: '1. Стоимость миграции данных.\n2. Обучение для двух филиалов.\n3. Доступность API для отчётности.\n\nЗапросить коммерческое предложение до пятницы.', color: '#dbeafe', pinned: false, event_at: day(4) });
  await call(tokens.ivan, 'POST', '/api/notes', { title: 'Идея: тёмная тема портала', body: 'Подготовить токены цветов для тёмной темы и обсудить с Еленой после релиза первой версии.', color: '#ede9fe', pinned: false, event_at: day(9) });
  await call(tokens.elena, 'POST', '/api/notes', { title: 'Тезисы для лендинга', body: 'Главная ценность — экономия времени руководителя.\nТри опорных преимущества: прозрачность, контроль сроков, единое окно.\nДобавить отзыв пилотного клиента.', color: '#fce7f3', pinned: false, event_at: day(3) });

  // Events (local office times)
  const future = (off, h, m = 0) => { const d = new Date(); d.setDate(d.getDate() + off); d.setHours(h, m, 0, 0); return d.toISOString(); };
  await call(tokens.anna, 'POST', '/api/events', { title: 'Планёрка команды разработки', description: 'Статусы задач, блокеры, план на неделю.', start_at: future(1, 10), end_at: future(1, 10, 30), location: 'Переговорная «Орбита»', all_day: false, color: '#0d9488' });
  await call(tokens.anna, 'POST', '/api/events', { title: 'Демонстрация прототипа заказчику', description: 'Показать личный кабинет и согласовать следующие шаги.', start_at: future(9, 14), end_at: future(9, 15), location: 'Большая переговорная', all_day: false, color: '#5b5bd6' });
  await call(tokens.ivan, 'POST', '/api/events', { title: 'Созвон по API с командой CRM', description: 'Обсудить контракты интеграции.', start_at: future(3, 16), end_at: future(3, 17), location: 'Онлайн (локальный сервер)', all_day: false, color: '#2563eb' });
  await call(tokens.elena, 'POST', '/api/events', { title: 'Съёмка контента для запуска', description: 'Подготовить площадку и реквизит.', start_at: day(6), end_at: null, location: 'Студия', all_day: true, color: '#db2777' });
  for (const [did, title, todo] of [[firstProject.id, 'Проверка гипотез пользователей', 'Провести 5 интервью'], [crm, 'Обучение менеджеров', 'Назначить дату'], [mkt, 'Бриф на лендинг', 'Собрать требования']]) {
    await call(admin, 'POST', '/api/sprints', { project_id: did, name: title, goal: todo, start_date: day(-7), end_date: day(7), status: 'active' }).catch(() => {});
  }
  const finalState = await call(admin, 'GET', '/api/state');
  const creds = ['Орбита — демонстрационное рабочее пространство', '', 'Администратор (режим бога): admin / admin12345', 'Руководитель проекта: anna / demo12345', 'Разработчик: ivan / demo12345', 'Аналитик: mikhail / demo12345', 'Маркетолог: elena / demo12345', '', `Пользователей: ${finalState.users.length}`, `Проектов: ${finalState.projects.length}`, `Задач: ${finalState.tasks.length}`, '', 'Смените пароли перед реальным использованием.'].join('\r\n');
  fs.writeFileSync(path.join(dataDir, 'DEMO_CREDENTIALS.txt'), creds, 'utf8');
  console.log(`Демо-данные созданы: ${dataDir}`);
  console.log(`Задач: ${finalState.tasks.length}, проектов: ${finalState.projects.length}, пользователей: ${finalState.users.length}`);
  console.log('Администратор: admin / admin12345, остальные пользователи: demo12345 (anna, ivan, mikhail, elena)');
} catch (e) {
  console.error('Ошибка наполнения демо-данных:', e.stack || e);
  process.exitCode = 1;
} finally {
  await srv.close();
}
