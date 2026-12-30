(function () {
  'use strict';
  const OB = window.Orbita;

  const WIDGET_TYPES = {
    kpi: 'Ключевые показатели', my_tasks: 'Мои задачи', status_chart: 'Диаграмма статусов',
    workload_chart: 'Загрузка исполнителей', priority_chart: 'Приоритеты', activity: 'Лента событий',
    deadlines: 'Ближайшие сроки', time_summary: 'Учёт времени', project_progress: 'Прогресс проектов',
  };
  const DEFAULT_WIDGETS = [
    { id: 'w-kpi', type: 'kpi', title: 'Ключевые показатели', span: 12, config: {} },
    { id: 'w-my', type: 'my_tasks', title: 'Мои задачи', span: 7, config: { limit: 6 } },
    { id: 'w-status', type: 'status_chart', title: 'Задачи по статусам', span: 5, config: {} },
    { id: 'w-workload', type: 'workload_chart', title: 'Загрузка команды', span: 7, config: {} },
    { id: 'w-activity', type: 'activity', title: 'Последние события', span: 5, config: { limit: 8 } },
  ];
  const CARD_COLORS = ['#5b5bd6', '#0d9488', '#2563eb', '#d97706', '#db2777', '#0891b2'];

  function ownDashboards() {
    const me = OB.me();
    return OB.state.dashboards.filter(d => d.owner_id === me.id || (OB.isAdmin() && d.shared));
  }
  /** Предложение включить защиту: только администратору и пока он не отказался в этом браузере. */
  const hintKey = (me) => 'orbita_totp_hint_' + me.id;
  function totpHint(me) { try { return OB.mode !== 'offline' && me.role === 'admin' && !me.totp && !me.impersonated_by && !localStorage.getItem(hintKey(me)); } catch { return false; } }
  function selectedDashboard() {
    const key = 'orbita_dash_' + (OB.me() ? OB.me().id : 0);
    let id = null; try { id = localStorage.getItem(key); } catch { /* ignore */ }
    if (id && id !== 'default') { const d = OB.state.dashboards.find(x => String(x.id) === String(id)); if (d) return d; }
    return null;
  }
  function defaultWidgets() { return JSON.parse(JSON.stringify(DEFAULT_WIDGETS)); }
  function clockGreeting() { const h = new Date().getHours(); return h < 5 ? 'Доброй ночи' : h < 12 ? 'Доброе утро' : h < 18 ? 'Добрый день' : 'Добрый вечер'; }
  function fullDate() { const d = new Date(); return `${d.getDate()} ${OB.MONTHS[d.getMonth()].toLowerCase()} ${d.getFullYear()}`; }

  function filteredTasks(widget) {
    const pid = widget.config && widget.config.project_id ? Number(widget.config.project_id) : null;
    return OB.state.tasks.filter(t => !t.archived && (!pid || t.project_id === pid));
  }

  function compactTaskHTML(t) {
    const p = OB.project(t.project_id); const s = OB.status(t.status_id);
    return `<div class="compact-task" data-task-id="${t.id}">
      <div class="info"><div class="name">${OB.esc(t.title)}</div><div class="meta"><span class="task-key">${OB.esc(t.key)}</span>${s ? `<span class="row gap-4"><i style="width:6px;height:6px;border-radius:50%;background:${OB.esc(s.color)};display:inline-block"></i>${OB.esc(s.name)}</span>` : ''}${t.due_date ? `<span class="${OB.isOverdue(t) ? 'overdue-text' : ''}">${OB.fmtDate(t.due_date, { short: true })}</span>` : ''}</div></div>
      ${OB.assigneesHTML(t)}
    </div>`;
  }

  function renderKpi(w, tasks) {
    const me = OB.me(); const today = OB.today();
    const mineActive = tasks.filter(t => OB.isAssignee(t, me.id) && !OB.isDone(t)).length;
    const overdue = tasks.filter(t => OB.isOverdue(t)).length;
    const doneWeek = tasks.filter(t => OB.isDone(t) && t.completed_at && (Date.now() - new Date(t.completed_at).getTime()) < 7 * 86400000).length;
    const spent30 = tasks.filter(t => t.updated_at && (Date.now() - new Date(t.updated_at).getTime()) < 30 * 86400000).reduce((s, t) => s + (Number(t.spent_minutes) || 0), 0);
    return `<div class="kpi-grid">
      <div class="kpi-card accent-purple"><div class="kpi-label">${OB.icon('user', 14)} В работе у меня</div><div class="kpi-value">${mineActive}</div><div class="kpi-note">активных задач</div></div>
      <div class="kpi-card ${overdue ? 'accent-red' : 'accent-teal'}"><div class="kpi-label">${OB.icon('alert', 14)} Просрочено</div><div class="kpi-value">${overdue}</div><div class="kpi-note">${overdue ? 'требуют внимания' : 'всё по плану'}</div></div>
      <div class="kpi-card accent-teal"><div class="kpi-label">${OB.icon('check', 14)} Выполнено за неделю</div><div class="kpi-value">${doneWeek}</div><div class="kpi-note">за последние 7 дней</div></div>
      <div class="kpi-card accent-amber"><div class="kpi-label">${OB.icon('clock', 14)} Затрачено времени</div><div class="kpi-value">${Math.round(spent30 / 60 * 10) / 10}<span style="font-size:14px;font-weight:600;margin-left:3px">ч</span></div><div class="kpi-note">по задачам за 30 дней</div></div>
    </div>`;
  }

  function renderWidgetBody(w) {
    const tasks = filteredTasks(w);
    switch (w.type) {
      case 'kpi': return renderKpi(w, tasks);
      case 'my_tasks': {
        const me = OB.me(); const limit = Number(w.config.limit) || 6;
        const list = tasks.filter(t => OB.isAssignee(t, me.id) && !OB.isDone(t)).sort((a, b) => (a.due_date || '9999') .localeCompare(b.due_date || '9999') || b.priority.localeCompare(a.priority)).slice(0, limit);
        return list.length ? list.map(compactTaskHTML).join('') : `<div class="empty-state" style="padding:24px 8px"><div class="empty-icon">${OB.icon('smile', 24)}</div><p>На вас нет активных задач. Отличный момент, чтобы запланировать следующую.</p></div>`;
      }
      case 'status_chart': {
        const statuses = OB.mergeStatuses(w.config.project_id ? OB.projectStatuses(w.config.project_id) : OB.state.statuses);
        const groups = statuses.map(s => ({ label: s.name, value: tasks.filter(t => s.ids.has(t.status_id)).length, color: s.color })).filter(g => g.value > 0);
        if (!groups.length) return `<div class="empty-state" style="padding:24px 8px"><p>Пока нет задач для построения диаграммы.</p></div>`;
        return `<div class="donut-wrap">${OB.donut(groups, { total: tasks.length, label: 'задач' })}${OB.donutLegend(groups)}</div>`;
      }
      case 'workload_chart': {
        const active = tasks.filter(t => !OB.isDone(t));
        const rows = OB.activeUsers().map((u, i) => ({ label: u.display_name, color: u.color || CARD_COLORS[i % CARD_COLORS.length], value: active.filter(t => OB.isAssignee(t, u.id)).length, user: u })).filter(r => r.value > 0).sort((a, b) => b.value - a.value).slice(0, 8);
        const unassigned = active.filter(t => !OB.assigneeIds(t).length).length;
        if (unassigned) rows.push({ label: 'Без исполнителя', color: '#94a3b8', value: unassigned });
        if (!rows.length) return `<div class="empty-state" style="padding:24px 8px"><p>Все активные задачи распределены — или их пока нет.</p></div>`;
        const max = Math.max(...rows.map(r => r.value));
        return `<div class="bar-chart">${rows.map(r => `<div class="bar-row"><div class="label">${OB.icon('user', 13)} ${OB.esc(r.label)}</div><div class="track"><div class="fill" style="width:${Math.max(4, Math.round(r.value / max * 100))}%;background:${OB.esc(r.color)}"></div></div><div class="val">${r.value}</div></div>`).join('')}</div>`;
      }
      case 'priority_chart': {
        const active = tasks.filter(t => !OB.isDone(t));
        const rows = Object.entries(OB.PRIORITIES).map(([k, m]) => ({ label: m.label, color: m.color, value: active.filter(t => t.priority === k).length })).filter(r => r.value > 0);
        if (!rows.length) return `<div class="empty-state" style="padding:24px 8px"><p>Нет активных задач.</p></div>`;
        const max = Math.max(...rows.map(r => r.value));
        return `<div class="bar-chart">${rows.map(r => `<div class="bar-row"><div class="label"><span style="width:7px;height:7px;border-radius:50%;background:${r.color};display:inline-block"></span>${r.label}</div><div class="track"><div class="fill" style="width:${Math.max(4, Math.round(r.value / max * 100))}%;background:${r.color}"></div></div><div class="val">${r.value}</div></div>`).join('')}</div>`;
      }
      case 'activity': {
        const ids = new Set(tasks.map(t => t.id)); const limit = Number(w.config.limit) || 8;
        const rows = OB.state.history.filter(h => ids.has(h.task_id)).slice(0, limit);
        if (!rows.length) return `<div class="empty-state" style="padding:24px 8px"><p>Событий пока нет.</p></div>`;
        const labels = { status_id: 'изменил(а) статус', assignee_id: 'изменил(а) исполнителя', assignee_ids: 'изменил(а) исполнителей', attachment: 'добавил(а) файл', attachment_deleted: 'удалил(а) файл', visibility: 'изменил(а) видимость', priority: 'изменил(а) приоритет', title: 'переименовал(а) задачу', description: 'обновил(а) описание', due_date: 'изменил(а) срок', estimate_minutes: 'изменил(а) оценку', spent_minutes: 'обновил(а) затраты', tags: 'изменил(а) теги', created: 'создал(а) задачу', comment: 'оставил(а) комментарий' };
        return rows.map(h => {
          const u = OB.user(h.user_id); const t = OB.task(h.task_id); const act = h.field.startsWith('custom.') ? 'обновил(а) поле' : (labels[h.field] || 'изменил(а) задачу');
          return `<div class="activity-item" ${t ? `data-task-id="${t.id}" style="cursor:pointer"` : ''}><div class="activity-icon">${OB.icon(h.field === 'comment' ? 'message' : h.field === 'created' ? 'sparkles' : 'edit', 13)}</div><div class="txt"><b>${OB.esc(u ? u.display_name : 'Система')}</b> ${act}${t ? ` <span class="task-key">${OB.esc(t.key)}</span>` : ''}<div class="time">${OB.timeAgo(h.created_at)}</div></div></div>`;
        }).join('');
      }
      case 'deadlines': {
        const today = OB.today(); const to = OB.toDateStr(OB.addDays(today, 14));
        const list = tasks.filter(t => !OB.isDone(t) && t.due_date && t.due_date <= to).sort((a, b) => a.due_date.localeCompare(b.due_date)).slice(0, Number(w.config.limit) || 8);
        if (!list.length) return `<div class="empty-state" style="padding:24px 8px"><p>На ближайшие две недели срочных сроков нет.</p></div>`;
        return list.map(compactTaskHTML).join('');
      }
      case 'time_summary': {
        const active = tasks.filter(t => !OB.isDone(t));
        const spent = tasks.reduce((s, t) => s + (Number(t.spent_minutes) || 0), 0);
        const estimate = tasks.reduce((s, t) => s + (Number(t.estimate_minutes) || 0), 0);
        const auto = tasks.reduce((s, t) => s + (Number(t.auto_elapsed_minutes) || 0), 0);
        const max = Math.max(estimate, spent, auto, 1);
        const row = (label, val, color) => `<div class="bar-row"><div class="label">${label}</div><div class="track"><div class="fill" style="width:${Math.round(val / max * 100)}%;background:${color}"></div></div><div class="val">${(val / 60).toFixed(1)}ч</div></div>`;
        return `<div class="bar-chart">${row('Оценка', estimate, '#94a3b8')}${row('Затрачено', spent, '#5b5bd6')}${row('Авто (назначение → готово)', auto, '#0d9488')}</div><div class="muted small mt-12">Активных задач: ${active.length}. Оценка и ручные затраты — в часах.</div>`;
      }
      case 'project_progress': {
        const projects = OB.state.projects.filter(p => !p.archived && (!(w.config.project_id) || p.id === Number(w.config.project_id)));
        if (!projects.length) return `<div class="empty-state" style="padding:24px 8px"><p>Проектов пока нет.</p></div>`;
        return `<div class="stack gap-12">${projects.slice(0, 8).map(p => {
          const pt = OB.state.tasks.filter(t => t.project_id === p.id && !t.archived); const done = pt.filter(OB.isDone).length; const pct = pt.length ? Math.round(done / pt.length * 100) : 0;
          return `<div><div class="row between" style="margin-bottom:5px"><button class="link-btn strong" data-open-project="${p.id}" style="color:var(--ink)">${OB.esc(p.name)}</button><span class="muted small">${done} / ${pt.length} · ${pct}%</span></div><div class="progress"><span style="width:${pct}%;background:${OB.esc(p.color || '#5b5bd6')}"></span></div></div>`;
        }).join('')}</div>`;
      }
      default:
        return `<div class="empty-state"><p>Неизвестный тип виджета: ${OB.esc(w.type)}</p></div>`;
    }
  }

  function render(root) {
    const me = OB.me();
    const dashboards = OB.state.dashboards.filter(d => d.owner_id === me.id || d.shared || OB.isAdmin());
    const selected = selectedDashboard();
    const widgets = selected ? selected.widgets : defaultWidgets();
    const title = selected ? selected.name : 'Обзор';
    const myTasks = OB.state.tasks.filter(t => OB.isAssignee(t, me.id) && !OB.isDone(t) && !t.archived);
    const next = myTasks.filter(t => t.due_date).sort((a, b) => a.due_date.localeCompare(b.due_date))[0];
    const canEdit = !selected || selected.owner_id === me.id || OB.isAdmin();
    root.innerHTML = `
      <div class="dash-hero">
        <div><div class="hello">${clockGreeting()}, ${OB.esc(me.display_name.split(' ')[0])} · ${fullDate()}</div>
          <h1>${myTasks.length ? `В фокусе — ${myTasks.length} ${OB.plural(myTasks.length, 'задача', 'задачи', 'задач')}` : 'Всё под контролем'}</h1>
          <p>${next ? `Ближайший срок: ${OB.esc(next.title)} — ${OB.isOverdue(next) ? 'просрочено ' : ''}${OB.fmtDate(next.due_date, { year: true })}.` : 'На сегодня активных задач с назначенным сроком нет. Хорошего рабочего дня!'} Работаем офлайн, в вашей локальной сети.</p></div>
        <div class="hero-actions"><button class="btn btn-glass" data-action="new-task">${OB.icon('plus', 16)} Новая задача</button><button class="btn btn-primary" data-action="open-gantt">${OB.icon('gantt', 16)} План на месяц</button></div>
      </div>
      ${totpHint(me) ? `<div class="alert alert-warn mb-16" data-totp-hint>${OB.icon('shield', 17)}<div class="grow"><b>Включите двухфакторную защиту.</b> У администратора полный доступ, а сейчас для входа достаточно пароля.</div><div class="row gap-8"><button class="btn btn-sm btn-primary" data-totp-on>Включить</button><button class="btn btn-sm" data-totp-later>Не сейчас</button></div></div>` : ''}
      <div class="dash-toolbar">
        <select class="select input-sm" data-role="dashboard-select" style="width:auto;min-width:230px">
          <option value="default" ${!selected ? 'selected' : ''}>Обзор (по умолчанию)</option>
          ${dashboards.map(d => `<option value="${d.id}" ${selected && d.id === selected.id ? 'selected' : ''}>${d.owner_id === me.id ? 'Моя панель' : 'Общая панель'} · ${OB.esc(d.name)}</option>`).join('')}
        </select>
        ${selected && selected.owner_id !== me.id ? '<span class="badge badge-teal">Общая</span>' : ''}
        ${canEdit ? `<button class="btn btn-sm" data-action="configure-dashboard">${OB.icon('sliders', 14)} Настроить панель</button>` : `<button class="btn btn-sm" data-action="copy-dashboard">${OB.icon('copy', 14)} Создать мою копию</button>`}
        <span class="muted small" style="margin-left:auto">${widgets.length} ${OB.plural(widgets.length, 'виджет', 'виджета', 'виджетов')} · настройка под ваши задачи</span>
      </div>
      <div class="dash-grid" data-role="dash-grid">
        ${widgets.map(w => `<section class="widget span-${[4,5,6,7,8,12].includes(Number(w.span)) ? w.span : 6}" data-widget-id="${OB.esc(w.id)}">
          <div class="widget-head"><div><div class="widget-title">${OB.esc(w.title || WIDGET_TYPES[w.type] || 'Виджет')}</div></div><button class="icon-btn" data-action="configure-dashboard" title="Настроить панель" aria-label="Настроить панель">${OB.icon('sliders', 15)}</button></div>
          <div class="widget-body">${renderWidgetBody(w)}</div>
        </section>`).join('')}
      </div>`;

    root.querySelector('[data-totp-on]')?.addEventListener('click', () => OB.openTotpSetup(() => OB.rerender()));
    root.querySelector('[data-totp-later]')?.addEventListener('click', () => { try { localStorage.setItem(hintKey(me), '1'); } catch { /* ignore */ } OB.rerender(); });
    root.querySelector('[data-role="dashboard-select"]').onchange = (e) => {
      try { localStorage.setItem('orbita_dash_' + me.id, e.target.value); } catch { /* ignore */ }
      render(root);
    };
    root.querySelectorAll('[data-action="new-task"]').forEach(b => b.onclick = () => OB.openTask(null));
    root.querySelector('[data-action="open-gantt"]').onclick = () => { location.hash = '#/gantt'; };
    root.querySelectorAll('[data-action="configure-dashboard"]').forEach(b => b.onclick = () => openBuilder(root));
    root.querySelector('[data-action="copy-dashboard"]')?.addEventListener('click', () => openBuilder(root, { asCopy: true }));
    bindTaskClicks(root);
  }

  function bindTaskClicks(root) {
    root.querySelectorAll('[data-task-id]').forEach(el => el.onclick = (e) => { if (e.target.closest('button, a')) return; OB.openTask(Number(el.dataset.taskId), { onChanged: () => render(root) }); });
    root.querySelectorAll('[data-open-project]').forEach(el => el.onclick = () => { OB.openProject(Number(el.dataset.openProject)); });
  }

  function openBuilder(root, { asCopy = false } = {}) {
    const me = OB.me(); const selected = selectedDashboard();
    const isDefault = !selected;
    const editable = !selected || selected.owner_id === me.id || OB.isAdmin();
    if (!editable) return;
    const working = {
      id: (!isDefault && !asCopy) ? selected.id : null,
      name: !isDefault ? (asCopy ? selected.name + ' (моя копия)' : selected.name) : 'Моя панель',
      shared: (!isDefault && !asCopy) ? !!selected.shared : false,
      widgets: JSON.parse(JSON.stringify((selected && asCopy) ? selected.widgets : (selected ? selected.widgets : defaultWidgets()))),
    };
    const ref = OB.openModal({
      title: isDefault || asCopy ? 'Настройка панели' : 'Настройка панели', sub: 'Добавляйте виджеты, меняйте их размер и фильтр по проекту', size: 'lg',
      body: `<div class="field mb-12"><label>Название панели</label><input class="input" data-role="dash-name" value="${OB.esc(working.name)}" maxlength="100"></div>
        <div class="row between mb-8"><div class="section-title">Виджеты</div><span class="muted small">Порядок меняется стрелками</span></div>
        <div class="builder-side" data-role="widget-list"></div>
        <div class="divider"></div><div class="eyebrow mb-8">Добавить виджет</div><div class="add-widget-grid" data-role="widget-palette"></div>
        ${OB.isAdmin() ? `<label class="checkbox mt-16"><input type="checkbox" data-role="dash-shared" ${working.shared ? 'checked' : ''}><span>Общая панель — видна всем пользователям (только для администратора)</span></label>` : ''}
        <div class="modal-foot" style="padding:16px 0 0;margin-top:16px;border-top:1px solid var(--line)">
          ${working.id ? `<button class="btn btn-danger-soft left" data-role="delete-dash">${OB.icon('trash', 14)} Удалить</button>` : ''}
          <button class="btn" data-close-modal>Отмена</button><button class="btn btn-primary" data-role="save-dash">${OB.icon('save', 15)} Сохранить панель</button>
        </div>`,
      onMount(el, close) {
        const listEl = el.querySelector('[data-role="widget-list"]');
        const palette = el.querySelector('[data-role="widget-palette"]');
        palette.innerHTML = Object.entries(WIDGET_TYPES).map(([k, label]) => `<button type="button" class="add-widget-btn" data-add-widget="${k}">${OB.icon('plus', 13)} ${OB.esc(label)}</button>`).join('');
        function sync() {
          listEl.querySelectorAll('[data-w-index]').forEach(row => {
            const i = Number(row.dataset.wIndex); const w = working.widgets[i]; if (!w) return;
            const ti = row.querySelector('[data-w-title]'); if (ti) w.title = ti.value.trim() || WIDGET_TYPES[w.type];
            const sp = row.querySelector('[data-w-span]'); if (sp) w.span = Number(sp.value);
            const pr = row.querySelector('[data-w-project]'); if (pr) w.config = { ...(w.config || {}), project_id: pr.value ? Number(pr.value) : null };
          });
        }
        function draw() {
          listEl.innerHTML = working.widgets.length ? working.widgets.map((w, i) => `<div class="builder-widget" data-w-index="${i}">
            <div class="head"><span class="badge badge-primary">${i + 1}</span><span class="name">${OB.esc(WIDGET_TYPES[w.type] || w.type)}</span>
              <button type="button" class="icon-btn" data-move-up="${i}" ${i === 0 ? 'disabled' : ''} title="Выше">${OB.icon('chevronUp', 15)}</button>
              <button type="button" class="icon-btn" data-move-down="${i}" ${i === working.widgets.length - 1 ? 'disabled' : ''} title="Ниже">${OB.icon('chevronDown', 15)}</button>
              <button type="button" class="icon-btn" data-remove-widget="${i}" title="Удалить виджет">${OB.icon('x', 15)}</button></div>
            <div class="controls"><input class="input input-sm" data-w-title placeholder="Заголовок" value="${OB.esc(w.title || '')}">
              <select class="select" data-w-span>${OB.optionsHTML([{ value: 4, label: 'Компактный · 1/3' }, { value: 6, label: 'Половина' }, { value: 7, label: 'Широкий · 7/12' }, { value: 8, label: 'Широкий · 2/3' }, { value: 12, label: 'Во всю ширину' }], w.span)}</select>
              <select class="select" data-w-project style="grid-column:1/-1">${OB.projectOptions(w.config && w.config.project_id, 'Все проекты')}</select>
            </div></div>`).join('') : `<div class="alert alert-info">${OB.icon('info', 17)}<div>Панель пуста. Добавьте виджеты из списка ниже.</div></div>`;
        }
        listEl.addEventListener('click', (e) => {
          const up = e.target.closest('[data-move-up]'), down = e.target.closest('[data-move-down]'), rm = e.target.closest('[data-remove-widget]');
          if (!up && !down && !rm) return; sync();
          if (up) { const i = Number(up.dataset.moveUp); [working.widgets[i - 1], working.widgets[i]] = [working.widgets[i], working.widgets[i - 1]]; }
          if (down) { const i = Number(down.dataset.moveDown); [working.widgets[i + 1], working.widgets[i]] = [working.widgets[i], working.widgets[i + 1]]; }
          if (rm) working.widgets.splice(Number(rm.dataset.removeWidget), 1);
          draw();
        });
        palette.addEventListener('click', (e) => {
          const btn = e.target.closest('[data-add-widget]'); if (!btn) return; sync();
          const type = btn.dataset.addWidget; const count = working.widgets.filter(w => w.type === type).length;
          working.widgets.push({ id: OB.uid('w'), type, title: WIDGET_TYPES[type] + (count ? ` ${count + 1}` : ''), span: ['kpi', 'my_tasks', 'activity', 'project_progress'].includes(type) ? 12 : 6, config: { limit: ['my_tasks', 'activity', 'deadlines'].includes(type) ? 6 : undefined } });
          draw();
        });
        el.querySelector('[data-role="save-dash"]').onclick = async () => {
          sync();
          const name = el.querySelector('[data-role="dash-name"]').value.trim() || 'Моя панель';
          if (!working.widgets.length) { OB.toast('Добавьте хотя бы один виджет', 'error'); return; }
          const shared = el.querySelector('[data-role="dash-shared"]')?.checked || false;
          try {
            let id = working.id;
            if (id) await OB.api('PATCH', '/api/dashboards/' + id, { name, widgets: working.widgets, shared });
            else { const r = await OB.api('POST', '/api/dashboards', { name, widgets: working.widgets, shared }); id = r.id; }
            await OB.refresh(); try { localStorage.setItem('orbita_dash_' + me.id, String(id)); } catch { /* ignore */ }
            close(); OB.success('Панель сохранена'); render(root);
          } catch (e) { OB.error(e); }
        };
        el.querySelector('[data-role="delete-dash"]')?.addEventListener('click', async () => {
          const ok = await OB.confirm({ title: 'Удалить панель?', text: `Панель «${working.name}» будет удалена.`, confirmText: 'Удалить' });
          if (!ok) return;
          try { await OB.api('DELETE', '/api/dashboards/' + working.id); await OB.refresh(); try { localStorage.setItem('orbita_dash_' + me.id, 'default'); } catch { /* ignore */ } close(); OB.success('Панель удалена'); render(root); } catch (e) { OB.error(e); }
        });
        draw();
      },
    });
    void ref;
  }

  OB.views.dashboard = { render };
})();
